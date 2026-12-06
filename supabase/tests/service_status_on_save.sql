-- A service line's status is decided when it is saved (20261206130000), by the same rule the
-- nightly engine uses.
\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claims','',true);
insert into public.farms(id,name,status,plan) values ('cf000000-0000-4000-9000-0000000005a1','Service status','active','essential');
insert into auth.users(id,email) values ('cf100000-0000-4000-9000-0000000005a1','svc-status@example.test');
insert into public.users(id,farm_id,role,name,email) values ('cf100000-0000-4000-9000-0000000005a1','cf000000-0000-4000-9000-0000000005a1','owner','Owner','svc-status@example.test');
insert into public.machines(id,farm_id,name,type,meter_type,current_reading,current_reading_date) values
 ('cf200000-0000-4000-9000-0000000005a1','cf000000-0000-4000-9000-0000000005a1','Tractor','tractor','hours',4806,current_date),
 ('cf200000-0000-4000-9000-0000000005a2','cf000000-0000-4000-9000-0000000005a1','Bakkie','bakkie','km',154543,current_date);
create function pg_temp.assert(ok boolean, why text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'SERVICE STATUS: %', why; end if; end
$$;
select set_config('request.jwt.claims', jsonb_build_object('sub','cf100000-0000-4000-9000-0000000005a1','role','authenticated')::text, true);
set local role authenticated;

-- Saved past due by hours: overdue at once, whatever status the caller sent.
insert into public.service_plan_lines(id,farm_id,machine_id,task,interval_hours,last_done_reading,last_done_date,status) values
 ('cf300000-0000-4000-9000-0000000005a1','cf000000-0000-4000-9000-0000000005a1','cf200000-0000-4000-9000-0000000005a1','Engine oil',250,4429,current_date - 100,'ok');
select pg_temp.assert((select status = 'overdue' and next_due_reading = 4679 from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a1'),
  'a line saved 127 hours past its interval is overdue, with its next-due reading worked out');

-- Due by date only (a km vehicle on a months interval), past the date: overdue.
insert into public.service_plan_lines(id,farm_id,machine_id,task,interval_months,last_done_date,status) values
 ('cf300000-0000-4000-9000-0000000005a2','cf000000-0000-4000-9000-0000000005a1','cf200000-0000-4000-9000-0000000005a2','Oil',6,current_date - 200,'ok');
select pg_temp.assert((select status = 'overdue' from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a2'),
  'a months interval already passed is overdue on save');

-- Editing "last done" moves it straight back to OK, or to due soon near the limit.
update public.service_plan_lines set last_done_reading = 4800 where id='cf300000-0000-4000-9000-0000000005a1';
select pg_temp.assert((select status = 'ok' from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a1'),
  'just serviced reads OK straight away');
update public.service_plan_lines set last_done_reading = 4570 where id='cf300000-0000-4000-9000-0000000005a1';
select pg_temp.assert((select status = 'due_soon' from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a1'),
  'within the farm''s due-soon hours (25 by default) reads due soon');

-- The engine and the trigger agree: a reading run through the engine keeps the same answer.
reset role;
select app.recalc_machine_service('cf200000-0000-4000-9000-0000000005a1');
select pg_temp.assert((select status = 'due_soon' from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a1'),
  'the nightly engine computes what the save computed');
insert into public.meter_readings(farm_id,machine_id,reading,reading_date,source) values
 ('cf000000-0000-4000-9000-0000000005a1','cf200000-0000-4000-9000-0000000005a1',4830,current_date,'manual');
select pg_temp.assert((select status = 'overdue' from public.service_plan_lines where id='cf300000-0000-4000-9000-0000000005a1'),
  'a new reading past the interval still turns it overdue');
rollback;
