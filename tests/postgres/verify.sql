insert into public.companies(id,name) values ('10000000-0000-0000-0000-000000000001','A'),('10000000-0000-0000-0000-000000000002','B');
insert into public.users (id,auth_user_id,company_id,email,role) select ('20000000-0000-0000-0000-00000000000'||i)::uuid,('30000000-0000-0000-0000-00000000000'||i)::uuid,('10000000-0000-0000-0000-00000000000'||company)::uuid, role||i||'@test.invalid',role from (values(1,1,'Employee'),(2,1,'Owner'),(3,1,'Customer'),(4,2,'Vendor'),(5,1,'Vendor'),(6,1,'Admin')) as rows(i,company,role);
insert into public.workspace_records(id,company_id,author_id,author_role,counterparty_id,kind,title,filename,content_base64) values
('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000003','Customer','20000000-0000-0000-0000-000000000005','policy','Direct policy','private.txt','WA=='),
('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','Owner','20000000-0000-0000-0000-000000000003','policy','Staff policy','shared.txt','WQ==');
insert into public.user_auth(auth_user_id, username, email) select auth_user_id,role,email from public.users;
insert into public.customer_bank_details(customer_id,bank_name,account_type,account_number_last_four,status,is_primary,account_number_encrypted) select id,role,'checking','1234','active',true,'never-output' from public.users;
insert into public.bank_statements(customer_id,bank_name) select id,role from public.users;
insert into public.vendors(id,name) select md5(i::text)::uuid,'Vendor '||i from generate_series(1,15) i;
insert into public.document_chunks values (1,'Authorized','policy','[1,0]'),(2,'Other','policy','[1,0]'),(3,'RLS-hidden','policy','[1,0]');
insert into vulgent_private.agent_company_shares select '10000000-0000-0000-0000-000000000001','vendors',md5(i::text)::uuid::text from generate_series(1,14) i;
insert into vulgent_private.agent_company_shares values ('10000000-0000-0000-0000-000000000001','document_chunks','1'),('10000000-0000-0000-0000-000000000002','document_chunks','2'),('10000000-0000-0000-0000-000000000001','document_chunks','3');
alter table public.document_chunks enable row level security;
create policy limit_test on public.document_chunks for select to authenticated using (id<>3);
insert into public.receipts(customer_id,merchant_name,total_amount) select id,role,35.75 from public.users;
insert into public.company_document_chunks values (md5('doc')::uuid,'Company policy','policy','[1,1]'),(md5('hidden')::uuid,'Unshared','policy','[1,0]');
insert into public.vendor_document_chunks values (md5('doc')::uuid,'Vendor policy','policy','[0,1]'),(md5('bad')::uuid,'Wrong dimensions','policy','[1,2,3]');
insert into vulgent_private.agent_company_shares values ('10000000-0000-0000-0000-000000000001','company_document_chunks',md5('doc')::uuid::text),('10000000-0000-0000-0000-000000000001','vendor_document_chunks',md5('doc')::uuid::text),('10000000-0000-0000-0000-000000000001','vendor_document_chunks',md5('bad')::uuid::text);
set role authenticated;
set app.test_uid='30000000-0000-0000-0000-000000000001';
do $$
begin
assert (select array_agg(content order by distance)=array['Authorized','Company policy','Vendor policy'] from public.workspace_agent_chunks(array[1,0]::real[])),'rank three authorized corpora';
assert (select count(*)=1 and min(content)='Vendor policy' from public.workspace_agent_chunks(array[1,0]::real[], 'vendor_document_chunks')),'one corpus, compatible dimensions';
assert (select count(*)=1 and min(fields->>'merchant_name')='Employee' from public.workspace_agent_lookup('receipts')),'own receipts';
assert (select count(*)=3 from public.workspace_agent_lookup('users')),'employee contacts + self';
assert (select count(*)=1 and min(fields->>'name')='A' from public.workspace_agent_lookup('companies')),'own company';
assert (select count(*)=1 and min(fields->>'username')='Employee' from public.workspace_agent_lookup('user_auth')),'own profile';
assert (select count(*)=1 and min(fields->>'bank_name')='Employee' and bool_and(not fields ? 'account_number_encrypted') from public.workspace_agent_lookup('customer_bank_details')),'masked own accounts';
assert (select count(*)=1 and min(fields->>'bank_name')='Employee' from public.workspace_agent_lookup('bank_statements')),'own statements';
assert (select count(*)=11 from public.workspace_agent_lookup('vendors')),'page plus lookahead';
assert (select count(*)=4 from public.workspace_agent_lookup('vendors','',1)),'second page';
assert (select count(*)=0 from public.workspace_agent_lookup('vendors','Vendor 15')),'unassigned vendor';
assert (select count(*)=1 and bool_and(not fields ? 'content_base64') from public.workspace_agent_lookup('workspace_records')),'record scope';
assert (select count(*)=0 from public.workspace_agent_file('40000000-0000-0000-0000-000000000001')),'private file';
assert (select count(*)=1 from public.workspace_agent_file('40000000-0000-0000-0000-000000000002')),'shared file';
end; $$;
set app.test_uid='30000000-0000-0000-0000-000000000003';
do $$ begin
begin perform * from public.workspace_agent_lookup('companies'); raise exception 'customer allowed'; exception when insufficient_privilege then null; end;
begin perform * from public.workspace_agent_chunks(array[1,0]::real[]); raise exception 'customer search allowed'; exception when insufficient_privilege then null; end;
assert (select count(*)=0 from public.workspace_agent_file('40000000-0000-0000-0000-000000000001'));
end; $$;
select 'DATABASE_CHECKS_PASSED'::text as result;
