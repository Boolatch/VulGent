begin;

-- Legacy imports don't establish ownership. A database administrator can assign
-- selected vendor rows and document chunks to a company after checking provenance.
create schema if not exists vulgent_private;
create table vulgent_private.agent_company_shares (
    company_id uuid not null references public.companies(id) on delete cascade,
    collection text not null check (collection in ('vendors','document_chunks','company_document_chunks','vendor_document_chunks')),
    row_id text not null,
    primary key (company_id, collection, row_id)
);
revoke all on vulgent_private.agent_company_shares from public, anon, authenticated;

create function public.workspace_agent_shared_ids(collection_name text)
returns table (row_id text)
language sql stable security definer set search_path = '' as $$
    select s.row_id from vulgent_private.agent_company_shares s
    join public.users actor on actor.company_id = s.company_id
    where actor.auth_user_id = auth.uid() and actor.role in ('Owner','Admin','Employee')
      and s.collection = collection_name;
$$;

-- These reads use the request JWT. Existing grants and RLS on legacy tables
-- continue to apply in addition to the restrictions in each branch.
create function public.workspace_agent_chunks(query_vector real[], requested_collection text default 'all', match_limit integer default 4)
returns table (collection_name text, id text, content text, document_type text, distance double precision)
language plpgsql stable security invoker set search_path = '' as $$
declare
    corpus text;
    vector_schema name;
    terms text[] := '{}';
    corpora constant text[] := array['document_chunks','company_document_chunks','vendor_document_chunks'];
begin
    if match_limit is null or match_limit not between 1 and 10 or cardinality(query_vector) is null
       or cardinality(query_vector) not between 1 and 16000 or array_ndims(query_vector) <> 1
       or requested_collection is null or (requested_collection <> 'all' and requested_collection <> all(corpora)) then
        raise exception using errcode='22023', message='Invalid document search.';
    end if;
    if not exists (select 1 from public.workspace_profile() p where p.company_id is not null
                   and p.role in ('Owner','Admin','Employee')) then
        raise exception using errcode='42501', message='Company staff access is required.';
    end if;
    select n.nspname into strict vector_schema from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid=e.extnamespace where e.extname='vector';

    foreach corpus in array corpora loop
        if requested_collection not in ('all',corpus) then continue; end if;
        if exists (select 1 from unnest(array['id','content','document_type','embedding']) as cols(col)
                   where not has_column_privilege(format('public.%I',corpus),col,'SELECT')) then
            continue;
        end if;
        -- Fixed relation names, the installed pgvector schema and bound query parameters.
        terms := array_append(terms, format($query$
          select %1$L::text as collection_name, d.id::text as id, d.content::text as content,
                 d.document_type::text as document_type,
                 case when %2$I.vector_dims(d.embedding)=cardinality($1)
                      then d.embedding operator(%2$I.<=>) $1::%2$I.vector end as distance
          from public.%1$I d join public.workspace_agent_shared_ids(%1$L) s on s.row_id=d.id::text
        $query$,corpus,vector_schema));
    end loop;
    if cardinality(terms)=0 then return; end if;
    return query execute 'select * from ('||array_to_string(terms,' union all ')||') as ranked
      where distance < ''Infinity''::double precision order by distance,collection_name,id limit $2'
      using query_vector,match_limit;
end;
$$;

create function public.workspace_agent_lookup(dataset text, search_text text default '', page_number integer default 0)
returns table (source_id text, fields jsonb)
language plpgsql stable security invoker set search_path = '' as $$
declare
    actor record;
    projection text;
begin
    select * into actor from public.workspace_profile();
    if actor.company_id is null or (actor.role in ('Owner','Admin','Employee')) is not true then
        raise exception using errcode='42501', message='Company staff access is required.';
    end if;
    if page_number is null or page_number not between 0 and 10000 or search_text is null or length(search_text)>200 then
        raise exception using errcode='22023', message='Invalid search or page.';
    end if;

    -- All projections are fixed. Company, search term
    -- and pagination are bound parameters. Each projection names model-visible fields.
    case dataset
      when 'users' then
        projection := $q$
          select c.id::text as key, jsonb_build_object('email',c.email,'role',c.role,
                 'first_name',u.f_name,'last_name',u.l_name,'is_me',coalesce(u.auth_user_id=auth.uid(),false),
                 'phone_number',case when u.auth_user_id=auth.uid() then u.phone_number end) as data
          from public.workspace_contacts() c left join public.users u on u.id=c.id
          union all
          select u.id::text, jsonb_build_object('email',u.email,'role',u.role,'first_name',u.f_name,'last_name',u.l_name,
                 'is_me',true,'phone_number',u.phone_number)
          from public.users u where u.auth_user_id=auth.uid() and u.company_id=$1
            and not exists (select 1 from public.workspace_contacts() c where c.id=u.id)
        $q$;
      when 'companies' then
        projection := $q$ select c.id::text as key, jsonb_build_object('name',c.name,
          'description',c.description,'email',c.email,'industry',c.industry,'website',c.website,
          'legal_name',c.legal_name,'phone_number',c.phone_number,'address',c.address) as data
          from public.companies c where c.id=$1 $q$;
      when 'user_auth' then
        projection := $q$ select a.id::text as key, jsonb_build_object('username',a.username,'email',a.email) as data
          from public.user_auth a where a.auth_user_id=auth.uid() $q$;
      when 'vendors' then
        projection := $q$ select v.id::text as key, jsonb_build_object('name',v.name,'contact_name',v.contact_name,
          'email',v.email,'phone',v.phone,'address',v.address,'description',v.description) as data from public.vendors v
          join public.workspace_agent_shared_ids('vendors') s on s.row_id=v.id::text $q$;
      when 'customer_bank_details' then
        projection := $q$ select b.id::text as key, jsonb_build_object('bank_name',b.bank_name,'account_type',b.account_type,
          'last_four',right(b.account_number_last_four,4),'status',b.status,'is_primary',b.is_primary) as data
          from public.customer_bank_details b join public.users u on u.id=b.customer_id
          where u.auth_user_id=auth.uid() and u.company_id=$1 $q$;
      when 'bank_statements' then
        projection := $q$ select b.id::text as key, jsonb_build_object('bank_name',b.bank_name,'period_start',b.statement_period_start,
          'period_end',b.statement_period_end,'opening_balance',b.opening_balance,'closing_balance',b.closing_balance,
          'total_deposits',b.total_deposits,'total_withdrawals',b.total_withdrawals,'currency',b.currency) as data
          from public.bank_statements b join public.users u on u.id=b.customer_id
          where u.auth_user_id=auth.uid() and u.company_id=$1 $q$;
      when 'workspace_records' then
        projection := $q$ select r->>'id' as key, jsonb_build_object('kind',r->>'kind','title',r->>'title','memo',r->>'memo',
          'amount',r->>'amount','filename',r->>'filename','created_at',r->>'created_at',
          'author_id',r->>'author_id','counterparty_id',r->>'counterparty_id') as data
          from public.workspace_read_records() as t(r) $q$;
      when 'receipts' then
        projection := $q$ select r.id::text as key, jsonb_build_object('merchant_name',r.merchant_name,
          'purchase_date',r.purchase_date,'total_amount',r.total_amount,'tax_amount',r.tax_amount,
          'tip_amount',r.tip_amount,'currency',r.currency,'payment_method',r.payment_method,
          'category',r.category,'is_reimbursable',r.is_reimbursable,'status',r.status) as data
          from public.receipts r join public.users u on u.id=r.customer_id
          where u.auth_user_id=auth.uid() and u.company_id=$1 $q$;
      else raise exception using errcode='22023', message='Unknown data source.';
    end case;
    return query execute
      'select key, jsonb_strip_nulls(data) from (' || projection || ') as visible
       where strpos(lower(key || '' '' || data::text),lower($2))>0
       order by key limit 11 offset $3'
      using actor.company_id, search_text, page_number*10;
end;
$$;

create function public.workspace_agent_file(record_id uuid)
returns table (filename text, content_base64 text, memo text)
language sql stable security invoker set search_path = '' as $$
    select r->>'filename', r->>'content_base64', r->>'memo' from public.workspace_read_records() as t(r)
    where exists (select 1 from public.workspace_profile() p
                  where p.company_id is not null and p.role in ('Owner','Admin','Employee'))
      and r->>'id'=record_id::text and (r->>'content_base64' is not null or r->>'memo' is not null);
$$;

revoke all on function public.workspace_agent_shared_ids(text), public.workspace_agent_chunks(real[],text,integer),
    public.workspace_agent_lookup(text,text,integer), public.workspace_agent_file(uuid) from public, anon;
grant execute on function public.workspace_agent_shared_ids(text), public.workspace_agent_chunks(real[],text,integer),
    public.workspace_agent_lookup(text,text,integer), public.workspace_agent_file(uuid) to authenticated;
commit;
