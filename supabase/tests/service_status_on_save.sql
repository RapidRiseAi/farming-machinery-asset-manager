-- After a plan edit the app asks for public.service_plan_refresh (20261206130000): the engine's
-- own rule decides the status at once, and only the farm's owner or manager may ask.
\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claims','',true);
insert into public.farms(id,name,status,plan) values
 ('cf000000-0000-4000-9000-0000000005a1','Service status','active','essential'),
 ('cf000000-0000-4000-9000-0000000005b1','Someone else','active','essential');
insert into auth.users(id,email) values
 ('cf100000-0000-4000-9000-0000000005a1','svc-status@example.test'),
 ('cf100000-0000-4000-9000-0000000005a2','svc-driver@example.test'),
 ('cf100000-0000-4000-9000-0000000005b1','svc-other@example.test');
insert into public.users(id,farm_id,role,name,email) values
 ('cf100000-0000-4000-9000-0000000005a1','cf000000-0000-4000-9000-0000000005a1','owner','Owner','svc-status@example.test'),
 ('cf100000-0000-4000-9000-0000000005a2','cf000000-0000-4000-9000-0000000005a1','operator','Driver','svc-driver@example.test'),
 ('cf100000-0000-4000-9000-0000000005b1','cf000000-0000-4000-9000-0000000005b1','owner','Other owner','svc-other@example.test');
insert into public.machines(id,farm_id,name,type,meter_type,current_reading,current_reading_date) values
 ('cf200000-0000-4000-9000-0000000005a1','cf000000-0000-4000-9000-0000000005a1','Tractor','tractor','hours',4806,current_date),
 ('cf200000-0000-4000-9000-0000000005a2','cf000000-0000-4000-9000-0000000005a1','Bakkie','bakkie','km',154543,current_date);
create function pg_temp.assert(ok boolean, why text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'SERVICE STATUS: %', why; end if; end
$$;
create function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when insufficient_privilege then return true; end
$$;
select set_config('request.jwt.claims', jsonb_build_object('sub','cf100000-0000-4000-9000-0000000005a1','role','authenticated')::text, true);
set local role authenticated;

-- Saved the way the app saves it: status 'ok', whatever the numbers say.
insert into public.service_plan_lines(id,farm_id,machine_id,task,interval_hours,last_done_reading,last_done_date,next_due_reading,status) values
 ('cf300000-0000-4000-9000-0000000005a1','cf000000-0000-4000-9000-0000000005a1','cf200000-0000-4000-9000-0000000005a1','Engine oil',250,4429,current_date - 100,4679,'ok');
insert into public.service_plan_lines(id,farm_id,machine_id,task,interval_months,last_done_date,next_due_date,status) values
 ('cf300000-0000-4000-9000-0000000005a2','cf000000-0000-4000-9000-0000000005a1','cf200000-0000-4000-9000-0000000005a2','Oil',6,current_date - 200,current_date - 17,'ok');
select public.service_plan_refresh('cf200000-0000-4000-9000-0000000005a1');
select public.service_plan_refresh('cf200000-0000-4000-9000-0000000005a2');
select pg_temp.assert((select status = 'overdue' from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a1'),
  'a line 127 hours past its interval reads overdue straight after the refresh');
select pg_temp.assert((select status = 'overdue' from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a2'),
  'a months interval already passed reads overdue straight after the refresh');

-- Edited back to "just done": OK again at once.
update public.service_plan_lines set last_done_reading = 4800, next_due_reading = 5050, status = 'ok' where id='cf300000-0000-4000-9000-0000000005a1';
select public.service_plan_refresh('cf200000-0000-4000-9000-0000000005a1');
select pg_temp.assert((select status = 'ok' from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a1'),
  'just serviced reads OK');

-- Only the farm's owner or manager may ask: not a driver, not another business.
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub','cf100000-0000-4000-9000-0000000005a2','role','authenticated')::text, true);
set local role authenticated;
select pg_temp.assert(pg_temp.refused($q$select public.service_plan_refresh('cf200000-0000-4000-9000-0000000005a1')$q$), 'a driver cannot run it');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub','cf100000-0000-4000-9000-0000000005b1','role','authenticated')::text, true);
set local role authenticated;
select pg_temp.assert(pg_temp.refused($q$select public.service_plan_refresh('cf200000-0000-4000-9000-0000000005a1')$q$), 'another business cannot run it');
reset role;
select pg_temp.assert(not has_function_privilege('anon', 'public.service_plan_refresh(uuid)', 'execute'), 'anon cannot call it');
rollback;
