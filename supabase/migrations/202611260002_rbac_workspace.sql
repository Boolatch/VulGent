begin;

-- Membership is writable only through trusted database functions.
create function public.guard_company_membership() returns trigger
language plpgsql set search_path = '' as $$
begin
    if current_user in ('anon', 'authenticated') then
        if tg_op = 'DELETE' then
            raise exception using errcode = '42501', message = 'Profile deletion is restricted.';
        elsif tg_op = 'INSERT' then
            if new.company_id is not null or new.role is not null then
                raise exception using errcode = '42501', message = 'Membership changes require an authorized action.';
            end if;
        elsif (new.company_id, new.role, new.auth_user_id, new.email)
            is distinct from (old.company_id, old.role, old.auth_user_id, old.email) then
            raise exception using errcode = '42501', message = 'Protected profile fields cannot be changed directly.';
        end if;
    end if;
    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$$;
create trigger protect_company_membership before insert or update or delete on public.users
for each row execute function public.guard_company_membership();

create function public.workspace_create_company(company_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
    actor public.users%rowtype;
    new_company_id uuid;
begin
    select * into actor from public.users where auth_user_id = auth.uid() for update;
    if actor.id is null or actor.company_id is not null then
        raise exception using errcode = '42501', message = 'An unaffiliated account is required.';
    end if;
    insert into public.companies (name, owner_id)
    values (pg_catalog.btrim(company_name), actor.id) returning id into new_company_id;
    update public.users set company_id = new_company_id, role = 'Owner' where id = actor.id;
    return new_company_id;
end;
$$;

create function public.workspace_profile() returns table (company_id uuid, role text)
language sql stable security definer set search_path = '' as $$
    select u.company_id, u.role from public.users u where u.auth_user_id = auth.uid();
$$;

create function public.workspace_contacts()
returns table (id uuid, email text, role text)
language sql stable security definer set search_path = '' as $$
    select u.id, u.email, u.role from public.users actor
    join public.users u on u.company_id = actor.company_id
    where actor.auth_user_id = auth.uid() and (
        (actor.role = 'Owner')
        or (actor.role in ('Admin', 'Employee') and u.role in ('Employee', 'Customer', 'Vendor')
            and (actor.role = 'Admin' or u.role in ('Customer', 'Vendor')))
        or (actor.role = 'Customer' and u.role = 'Vendor')
        or (actor.role = 'Vendor' and u.role = 'Customer')
    )
    order by u.email;
$$;

create function public.workspace_employee_contact(action text, member_email text, assigned_role text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
    actor public.users%rowtype;
    target public.users%rowtype;
    target_id uuid;
begin
    if not exists (select 1 from public.users where auth_user_id = auth.uid()
        and company_id is not null and role = 'Employee') then
        raise exception using errcode = '42501', message = 'Employee access is required.';
    end if;
    select id into strict target_id from public.users where auth_user_id is not null
        and pg_catalog.lower(email) = pg_catalog.lower(pg_catalog.btrim(member_email));
    perform id from public.users where auth_user_id = auth.uid() or id = target_id order by id for update;
    select * into actor from public.users where auth_user_id = auth.uid();
    select * into target from public.users where id = target_id;
    if actor.company_id is null or actor.role is distinct from 'Employee' or target.id is null then
        raise exception using errcode = '42501', message = 'Employee access is required.';
    end if;
    if action = 'add' and target.company_id is null and assigned_role in ('Customer', 'Vendor') then
        update public.users set company_id = actor.company_id, role = assigned_role where id = target.id;
    elsif action = 'remove' and target.company_id = actor.company_id and target.role in ('Customer', 'Vendor') then
        update public.users set company_id = null, role = null where id = target.id;
    else
        raise exception using errcode = '42501', message = 'You can manage only Customers and Vendors.';
    end if;
exception
    when no_data_found or too_many_rows then
        raise exception using errcode = '22023', message = 'No unique registered account matches that email.';
end;
$$;

create table public.workspace_records (
    id uuid primary key default gen_random_uuid(),
    company_id uuid references public.companies(id),
    author_id uuid not null references public.users(id),
    author_role text,
    counterparty_id uuid references public.users(id),
    kind text not null check (kind in ('transaction','bank_statement','receipt','chart_of_accounts','policy','legal','memo')),
    title text not null check (length(btrim(title)) between 1 and 200),
    amount numeric(18,2),
    filename text,
    content_base64 text,
    memo text,
    created_at timestamptz not null default now()
);

alter table public.workspace_records enable row level security;
revoke all on public.workspace_records from anon, authenticated;

create function public.workspace_read_records()
returns setof jsonb
language sql stable security definer set search_path = '' as $$
    select pg_catalog.to_jsonb(r) || pg_catalog.jsonb_build_object(
        'can_edit', r.kind = 'transaction' and (
            r.author_id = actor.id or coalesce(actor.role in ('Owner','Admin') and actor.company_id is not null, false)
        )
    ) from public.workspace_records r
    join public.users actor on actor.auth_user_id = auth.uid()
      and r.company_id is not distinct from actor.company_id
    where (actor.company_id is null and r.author_id = actor.id)
       or (actor.company_id is not null and (
           (actor.role in ('Owner','Admin','Employee')
               and (r.kind not in ('policy','legal','memo') or r.counterparty_id is null
                    or r.author_role in ('Owner','Admin','Employee')))
           or (actor.role in ('Customer','Vendor') and r.kind in ('transaction','policy','legal','memo')
               and (r.author_id = actor.id or r.counterparty_id = actor.id))
       ))
    order by r.created_at desc;
$$;

create function public.workspace_write_record(
    action text, record_id uuid default null, record_kind text default null,
    record_title text default null, counterparty uuid default null,
    transaction_amount numeric default null, upload_name text default null,
    upload_base64 text default null, memo_text text default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
    actor public.users%rowtype;
    peer public.users%rowtype;
    entry public.workspace_records%rowtype;
    result_id uuid;
begin
    select * into actor from public.users where auth_user_id = auth.uid() for share;
    if actor.id is null then
        raise exception using errcode = '42501', message = 'Sign in to use the workspace.';
    end if;

    if action in ('edit','delete') then
        select * into entry from public.workspace_records where id = record_id for update;
        if entry.id is null or entry.kind <> 'transaction'
            or entry.company_id is distinct from actor.company_id
            or actor.company_id is null or actor.role is null
            or (entry.author_id <> actor.id and
                (actor.company_id is null or coalesce(actor.role, '') not in ('Owner','Admin'))) then
            raise exception using errcode = '42501', message = 'You cannot change that transaction.';
        end if;
        if action = 'delete' then
            delete from public.workspace_records where id = record_id;
        else
            if transaction_amount is null then
                raise exception using errcode = '22023', message = 'A transaction amount is required.';
            end if;
            update public.workspace_records set title = record_title, amount = transaction_amount where id = record_id;
        end if;
        return record_id;
    end if;

    if action is distinct from 'add' or record_kind is null then
        raise exception using errcode = '22023', message = 'Invalid record action.';
    end if;
    if counterparty is not null then
        select * into peer from public.users where id = counterparty;
        if record_kind not in ('transaction','policy','legal','memo')
            or peer.id is null or peer.id = actor.id or actor.company_id is null
            or peer.company_id is distinct from actor.company_id
            or (actor.role = 'Customer' and peer.role is distinct from 'Vendor')
            or (actor.role = 'Vendor' and peer.role is distinct from 'Customer')
            or coalesce(peer.role, '') not in ('Customer','Vendor') then
            raise exception using errcode = '42501', message = 'Choose an eligible company counterparty.';
        end if;
    end if;

    if actor.company_id is null then
        if record_kind not in ('bank_statement','receipt','chart_of_accounts') then
            raise exception using errcode = '42501', message = 'Personal accounts can upload accounting files.';
        end if;
    elsif actor.role is null
       or (actor.role = 'Employee' and record_kind not in ('bank_statement','receipt'))
       or (actor.role in ('Customer','Vendor') and record_kind not in ('transaction','policy','legal','memo')) then
        raise exception using errcode = '42501', message = 'Your role cannot create that record.';
    elsif actor.role in ('Owner','Admin') and record_kind in ('policy','legal','memo') and peer.id is null then
        raise exception using errcode = '22023', message = 'Choose a Customer or Vendor for company correspondence.';
    end if;

    if (record_kind = 'transaction' and transaction_amount is null)
        or (record_kind = 'memo' and nullif(pg_catalog.btrim(memo_text), '') is null)
        or (record_kind not in ('transaction','memo') and
            (nullif(upload_name, '') is null or length(upload_name) > 255
            or length(coalesce(upload_base64,'')) not between 1 and 6990508)) then
        raise exception using errcode = '22023', message = 'The record requires an amount, memo, or file.';
    end if;

    insert into public.workspace_records(company_id, author_id, author_role, counterparty_id, kind, title,
        amount, filename, content_base64, memo)
    values (actor.company_id, actor.id, actor.role, peer.id, record_kind, record_title,
        case when record_kind = 'transaction' then transaction_amount end,
        case when record_kind not in ('transaction','memo') then upload_name end,
        case when record_kind not in ('transaction','memo') then pg_catalog.encode(pg_catalog.decode(upload_base64, 'base64'), 'base64') end,
        case when record_kind = 'memo' then pg_catalog.left(memo_text, 10000) end)
    returning id into result_id;

    -- A receipt can log one transaction as part of the same upload.
    if record_kind = 'receipt' and transaction_amount is not null
        and actor.company_id is not null and actor.role in ('Owner','Admin','Employee') then
        insert into public.workspace_records(company_id, author_id, author_role, kind, title, amount)
        values (actor.company_id, actor.id, actor.role, 'transaction', record_title, transaction_amount);
    end if;
    return result_id;
end;
$$;

revoke all on function public.workspace_create_company(text), public.workspace_profile(),
    public.workspace_contacts(), public.workspace_employee_contact(text,text,text), public.workspace_read_records(),
    public.workspace_write_record(text,uuid,text,text,uuid,numeric,text,text,text) from public, anon;
grant execute on function public.workspace_create_company(text), public.workspace_profile(),
    public.workspace_contacts(), public.workspace_employee_contact(text,text,text), public.workspace_read_records(),
    public.workspace_write_record(text,uuid,text,text,uuid,numeric,text,text,text) to authenticated;
commit;
