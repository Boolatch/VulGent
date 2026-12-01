-- Use psql against a disposable, empty PostgreSQL cluster with pgvector installed.
\set ON_ERROR_STOP on
do $$ begin
  if to_regnamespace('auth') is not null or to_regclass('public.users') is not null
     or exists (select 1 from pg_roles where rolname in ('anon','authenticated')) then
    raise exception 'Use an empty, disposable PostgreSQL cluster for this fixture.';
  end if;
end; $$;
\ir schema.sql
\ir ../../supabase/migrations/202611260001_company_membership.sql
\ir ../../supabase/migrations/202611260002_rbac_workspace.sql
\ir ../../supabase/migrations/202611260003_workspace_account_deletion.sql
\ir ../../supabase/migrations/202611300001_agent_reads.sql
\ir verify.sql
