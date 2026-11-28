begin;

create function public.workspace_delete_account(confirmation text, successor_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    actor public.users%rowtype;
    successor public.users%rowtype;
    identity_id uuid := auth.uid();
begin
    if identity_id is null then
        raise exception using errcode = '42501', message = 'Sign in to delete your account.';
    end if;
    if confirmation is distinct from 'DELETE' then
        raise exception using errcode = '22023', message = 'Type DELETE to confirm account deletion.';
    end if;

    perform id from public.users
    where auth_user_id = identity_id or id = successor_id
    order by id for update;
    select * into actor from public.users where auth_user_id = identity_id;
    if actor.id is null then
        raise exception using errcode = '42501', message = 'No account matches your sign-in.';
    end if;

    if actor.company_id is not null and actor.role = 'Owner' then
        if successor_id is not null then
            select * into successor from public.users where id = successor_id;
            if successor.id is null or successor.auth_user_id is null
                or successor.company_id is distinct from actor.company_id
                or successor.role is distinct from 'Admin' then
                raise exception using errcode = '22023', message = 'Choose an Admin from your company to take ownership.';
            end if;
            update public.companies set owner_id = successor.id, updated_at = pg_catalog.now()
            where id = actor.company_id and owner_id = actor.id;
            if not found then
                raise exception using errcode = '42501', message = 'Company ownership could not be verified.';
            end if;
            update public.users set role = 'Owner' where id = successor.id;
        elsif exists (
            select 1 from public.users where company_id = actor.company_id and id <> actor.id
        ) then
            raise exception using errcode = '22023', message = 'Choose an Admin to take ownership. If needed, promote an Employee first.';
        end if;
    elsif successor_id is not null then
        raise exception using errcode = '22023', message = 'Only Owners can transfer ownership.';
    end if;

    -- Retain the row as an anonymous record reference for receipts and transaction history.
    update public.users set
        auth_user_id = null, company_id = null, role = null,
        email = actor.id::text || '@deleted.invalid',
        f_name = 'Deleted', l_name = 'Account', phone_number = null,
        home_address = null, birth_date = date '1900-01-01'
    where id = actor.id;

    delete from public.user_auth where auth_user_id = identity_id;
    delete from auth.users where id = identity_id;
    if not found then
        raise exception using errcode = '42501', message = 'The sign-in identity could not be deleted.';
    end if;
end;
$$;

revoke all on function public.workspace_delete_account(text, uuid) from public, anon;
grant execute on function public.workspace_delete_account(text, uuid) to authenticated;

commit;
