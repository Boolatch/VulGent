begin;

create or replace function public.manage_company_member(
    action text,
    member_email text,
    assigned_role text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    actor public.users%rowtype;
    target public.users%rowtype;
    target_id uuid;
begin
    if auth.uid() is null then
        raise exception using errcode = '42501', message = 'Sign in to manage members.';
    end if;

    if not exists (
        select 1 from public.users
        where auth_user_id = auth.uid()
          and company_id is not null and role in ('Owner', 'Admin')
    ) then
        raise exception using errcode = '42501', message = 'Company management access is required.';
    end if;

    select id into strict target_id
    from public.users
    where auth_user_id is not null
      and pg_catalog.lower(email) = pg_catalog.lower(pg_catalog.btrim(member_email));

    -- Lock in a consistent order and read both memberships after taking the locks.
    perform id from public.users
    where auth_user_id = auth.uid() or id = target_id
    order by id
    for update;

    select * into actor from public.users where auth_user_id = auth.uid();
    select * into strict target from public.users where id = target_id;

    if actor.company_id is null or actor.role is null or actor.role not in ('Owner', 'Admin') then
        raise exception using errcode = '42501', message = 'Company management access is required.';
    end if;

    if action = 'add' then
        if assigned_role is null or assigned_role not in ('Admin', 'Employee', 'Customer', 'Vendor')
            or (assigned_role = 'Admin' and actor.role <> 'Owner') then
            raise exception using errcode = '42501', message = 'You cannot assign that role.';
        end if;
        if target.company_id is not null then
            raise exception using errcode = '23505', message = 'That account already belongs to a company.';
        end if;
        update public.users set company_id = actor.company_id, role = assigned_role
        where id = target.id;
    elsif action = 'remove' then
        if target.company_id is distinct from actor.company_id or target.role is null
            or target.role = 'Owner' or (target.role = 'Admin' and actor.role <> 'Owner') then
            raise exception using errcode = '42501', message = 'You cannot remove that member.';
        end if;
        update public.users set company_id = null, role = null where id = target.id;
    elsif action = 'change_role' then
        if actor.role <> 'Owner' or target.company_id is distinct from actor.company_id
            or ((target.role = 'Employee' and assigned_role = 'Admin')
                or (target.role = 'Admin' and assigned_role = 'Employee')) is not true then
            raise exception using errcode = '42501', message = 'Only the owner can change a role between Employee and Admin.';
        end if;
        update public.users set role = assigned_role where id = target.id;
    else
        raise exception using errcode = '22023', message = 'Unknown membership action.';
    end if;
exception
    when no_data_found or too_many_rows then
        raise exception using errcode = '22023', message = 'No unique registered account matches that email.';
end;
$$;

revoke all on function public.manage_company_member(text, text, text) from public, anon;
grant execute on function public.manage_company_member(text, text, text) to authenticated;

commit;
