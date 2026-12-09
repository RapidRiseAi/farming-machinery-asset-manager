-- The admin home shows when FLEETWISE was down (20261209220000). Prefix cf.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into auth.users(id,email) values
 ('cf100000-0000-4000-8000-000000000001','cf.admin@example.test'),
 ('cf100000-0000-4000-8000-000000000002','cf.owner@example.test');
insert into public.farms(id,name,plan,status) values ('cf000000-0000-4000-8000-000000000001','CF farm','professional','active');
insert into public.users(id,farm_id,role,name) values
 ('cf100000-0000-4000-8000-000000000001',null,'rr_admin','CF Admin'),
 ('cf100000-0000-4000-8000-000000000002','cf000000-0000-4000-8000-000000000001','owner','CF Owner');

-- Counts are read as a difference, since CI runs every suite in one database.
create temp table cf_before as select * from (values (0, 0, 0)) v(restarts, not_armed, faults);
grant all on cf_before to authenticated;
select set_config('request.jwt.claims','{"sub":"cf100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $$ declare r record; begin
  select * into r from public.admin_system_health();
  update cf_before set restarts = r.restarts_30d, not_armed = r.not_armed_30d, faults = r.token_faults_30d;
end $$;
reset role;

insert into app.api_watchdog_events(kind, at) values
 ('restart_requested', now() - interval '2 days'),
 ('restart_requested', now() - interval '40 days'),
 ('restart_not_armed', now() - interval '1 day');
insert into app.api_token_faults(code, at) values ('PGRST303', now() - interval '3 hours'), ('PGRST303', now() - interval '3 hours');

set local role authenticated;
do $$ declare r record; begin
  select * into r from public.admin_system_health();
  if r.restarts_30d - (select restarts from cf_before) <> 1 then
    raise exception 'CF FAIL: % restarts in 30 days added (1; the 40-day-old one is older)', r.restarts_30d - (select restarts from cf_before);
  end if;
  if r.not_armed_30d - (select not_armed from cf_before) <> 1 then raise exception 'CF FAIL: the unarmed restart was not counted'; end if;
  if r.token_faults_30d - (select faults from cf_before) <> 2 then raise exception 'CF FAIL: refused tokens not counted'; end if;
  if r.last_restart is null or r.last_token_fault is null then raise exception 'CF FAIL: the latest times are missing'; end if;
end $$;
reset role;

-- Nobody else.
select set_config('request.jwt.claims','{"sub":"cf100000-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin perform * from public.admin_system_health(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'CF FAIL: a farm owner read the system''s health'; end if;
end $$;
reset role;

rollback;
\echo 'admin_system_health: PASS'
