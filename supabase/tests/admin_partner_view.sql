-- "View as this partner" is recorded (20261209260000). Prefix df.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into public.workshops(id,name) values ('df200000-0000-4000-8000-000000000001','DF partner');
insert into public.farms(id,name,plan,status) values ('df000000-0000-4000-8000-000000000001','DF farm','professional','active');
insert into auth.users(id,email) values
 ('df100000-0000-4000-8000-000000000001','df.admin@example.test'),
 ('df100000-0000-4000-8000-000000000002','df.owner@example.test');
insert into public.users(id,farm_id,role,name) values
 ('df100000-0000-4000-8000-000000000001',null,'rr_admin','DF Admin'),
 ('df100000-0000-4000-8000-000000000002','df000000-0000-4000-8000-000000000001','owner','DF Owner');

select set_config('request.jwt.claims','{"sub":"df100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
select public.log_admin_partner_view('df200000-0000-4000-8000-000000000001');
reset role;
do $$ begin
  if not exists (select 1 from public.audit_log where entity = 'admin_partner_view'
      and entity_id = 'df200000-0000-4000-8000-000000000001' and user_id = 'df100000-0000-4000-8000-000000000001') then
    raise exception 'DF FAIL: the partner view was not recorded under the admin''s name';
  end if;
end $$;

select set_config('request.jwt.claims','{"sub":"df100000-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin perform public.log_admin_partner_view('df200000-0000-4000-8000-000000000001'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'DF FAIL: a farm owner wrote an admin view record'; end if;
end $$;
reset role;

rollback;
\echo 'admin_partner_view: PASS'
