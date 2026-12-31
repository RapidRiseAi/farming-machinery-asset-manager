-- A reading typed on a checklist or with a tyre reaches the vehicle (20261230110000; open request 48).
-- Prefix 8d. Scoped to this suite's own ids. "Today" is the South African day, as the function decides it.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
set local timezone to 'Africa/Johannesburg';
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._8d_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._8d_login(uuid) to authenticated;
create function public._8d_assert(p_ok boolean, p_why text) returns void language plpgsql as $$
begin if p_ok is distinct from true then raise exception 'CHECK READING: %', p_why; end if; end $$;
grant execute on function public._8d_assert(boolean, text) to authenticated;

-- == Fixtures: one business, an owner 01, a driver 02 with the tractor, a mechanic 03 ==============================
insert into public.farms (id, name, plan, status, billing_period) values
  ('8d000000-0000-4000-8000-000000000001', '8D Farm', 'complete', 'active', 'monthly');
insert into auth.users (id, email)
  select ('8d100000-0000-4000-8000-00000000000' || n)::uuid, '8d.p' || n || '@example.test' from generate_series(1, 3) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('8d100000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000001', 'owner',    '8D Owner',    '8d.p1@example.test', true),
  ('8d100000-0000-4000-8000-000000000002', '8d000000-0000-4000-8000-000000000001', 'operator', '8D Driver',   '8d.p2@example.test', true),
  ('8d100000-0000-4000-8000-000000000003', '8d000000-0000-4000-8000-000000000001', 'mechanic', '8D Mechanic', '8d.p3@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status, current_reading, current_reading_date, assigned_operator_id) values
  ('8d300000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000001', '8D tractor', 'tractor', 'hours', 'active', 1000,  current_date - 9, '8d100000-0000-4000-8000-000000000002'),
  ('8d300000-0000-4000-8000-000000000002', '8d000000-0000-4000-8000-000000000001', '8D truck',   'truck',   'km',    'active', 50000, current_date - 9, null),
  ('8d300000-0000-4000-8000-000000000003', '8d000000-0000-4000-8000-000000000001', '8D sold',    'bakkie',  'km',    'sold',   700,   current_date - 9, null);
-- A service due at 1 050 hours: it has to hear about the morning check.
insert into public.service_plan_lines (id, farm_id, machine_id, task, interval_hours, last_done_reading, last_done_date) values
  ('8d400000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000001', '8D oil', 50, 1000, current_date - 60);
insert into public.tyres (id, farm_id, brand, status) values
  ('8d500000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000001', '8D One', 'in_stock'),
  ('8d500000-0000-4000-8000-000000000002', '8d000000-0000-4000-8000-000000000001', '8D Two', 'in_stock');

create function public._8d_reads(p_machine integer) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select m.current_reading::float8::text || ' on ' || (m.current_reading_date - (now() at time zone 'Africa/Johannesburg')::date) from public.machines m
                    where m.id = ('8d300000-0000-4000-8000-00000000000' || p_machine)::uuid), 'none')
      || ', ' || (select count(*) from public.meter_readings r where r.machine_id = ('8d300000-0000-4000-8000-00000000000' || p_machine)::uuid) || ' kept';
$$;
grant execute on function public._8d_reads(integer) to authenticated;

-- == (a) The morning check, by the driver ==========================================================================
set local role authenticated;
select public._8d_login('8d100000-0000-4000-8000-000000000002');
insert into public.checklist_instances (id, farm_id, machine_id, template_name, status, meter_reading, performed_by, completed_at, created_by) values
  ('8d600000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000001', '8D check', 'completed', 1010,
   '8d100000-0000-4000-8000-000000000002', now(), '8d100000-0000-4000-8000-000000000002');
select public._8d_assert(public._8d_reads(1) = '1010 on 0, 1 kept', 'a finished check moves the vehicle: ' || public._8d_reads(1));

-- One kept for later says nothing yet; finishing it does, once.
insert into public.checklist_instances (id, farm_id, machine_id, template_name, status, meter_reading, performed_by, created_by) values
  ('8d600000-0000-4000-8000-000000000002', '8d000000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000001', '8D check', 'draft', 1060,
   '8d100000-0000-4000-8000-000000000002', '8d100000-0000-4000-8000-000000000002');
select public._8d_assert(public._8d_reads(1) = '1010 on 0, 1 kept', 'an unfinished check changes nothing: ' || public._8d_reads(1));
update public.checklist_instances set status = 'completed', completed_at = now(), meter_reading = 1061 where id = '8d600000-0000-4000-8000-000000000002';
select public._8d_assert(public._8d_reads(1) = '1061 on 0, 2 kept', 'finishing it moves the vehicle: ' || public._8d_reads(1));
update public.checklist_instances set status = 'completed', notes = 'again' where id = '8d600000-0000-4000-8000-000000000002';
select public._8d_assert(public._8d_reads(1) = '1061 on 0, 2 kept', 'and only once: ' || public._8d_reads(1));

-- A lower number stays with the check; one filled in three days ago is not today's reading.
insert into public.checklist_instances (farm_id, machine_id, template_name, status, meter_reading, performed_by, completed_at) values
  ('8d000000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000001', '8D check', 'completed', 990, '8d100000-0000-4000-8000-000000000002', now()),
  ('8d000000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000001', '8D check', 'completed', 1070, '8d100000-0000-4000-8000-000000000002', now() - interval '3 days'),
  ('8d000000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000001', '8D check', 'completed', null, '8d100000-0000-4000-8000-000000000002', now());
select public._8d_assert(public._8d_reads(1) = '1061 on 0, 2 kept', 'never back, never out of order: ' || public._8d_reads(1));
reset role;
select public._8d_assert((select bool_and(by_user = '8d100000-0000-4000-8000-000000000002' and source = 'app') from public.meter_readings
    where machine_id = '8d300000-0000-4000-8000-000000000001'), 'who filled it in is on the reading');
select public._8d_assert((select status::text = 'overdue' from public.service_plan_lines where id = '8d400000-0000-4000-8000-000000000001'),
  'a service due at 1050 hours is overdue at 1061');

-- == (b) A checklist kept on the phone without signal: the day it was filled in ====================================
select public._8d_login('8d100000-0000-4000-8000-000000000001');
insert into public.checklist_instances (farm_id, machine_id, template_name, status, meter_reading, performed_by, completed_at) values
  ('8d000000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000002', '8D check', 'completed', 50040, '8d100000-0000-4000-8000-000000000001', now() - interval '2 days'),
  ('8d000000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000003', '8D check', 'completed', 900, '8d100000-0000-4000-8000-000000000001', now());
select public._8d_assert(public._8d_reads(2) = '50040 on -2, 1 kept', 'dated the day it was filled in: ' || public._8d_reads(2));
select public._8d_assert(public._8d_reads(3) = '700 on -9, 0 kept', 'a sold vehicle is left alone: ' || public._8d_reads(3));

-- == (c) A tyre fitted, checked and taken off, by the mechanic =====================================================
set local role authenticated;
select public._8d_login('8d100000-0000-4000-8000-000000000003');
insert into public.tyre_checks (farm_id, tyre_id, tread_mm, reading, checked_by) values
  ('8d000000-0000-4000-8000-000000000001', '8d500000-0000-4000-8000-000000000001', 12, 60000, '8d100000-0000-4000-8000-000000000003');
select public._8d_assert(public._8d_reads(2) = '50040 on -2, 1 kept', 'a tyre in the store has no vehicle: ' || public._8d_reads(2));
select public.fit_tyre('8d500000-0000-4000-8000-000000000001', '8d300000-0000-4000-8000-000000000002', 'steer', 'LF',
  (now() at time zone 'Africa/Johannesburg')::date, 50100);
select public._8d_assert(public._8d_reads(2) = '50100 on 0, 2 kept', 'the reading it was fitted at: ' || public._8d_reads(2));
insert into public.tyre_checks (farm_id, tyre_id, checked_on, tread_mm, reading, checked_by) values
  ('8d000000-0000-4000-8000-000000000001', '8d500000-0000-4000-8000-000000000001', (now() at time zone 'Africa/Johannesburg')::date, 11.5, 50150, '8d100000-0000-4000-8000-000000000003');
select public._8d_assert(public._8d_reads(2) = '50150 on 0, 3 kept', 'the reading it was checked at: ' || public._8d_reads(2));
-- A check written down for last week: the vehicle has a later reading already.
insert into public.tyre_checks (farm_id, tyre_id, checked_on, tread_mm, reading, checked_by) values
  ('8d000000-0000-4000-8000-000000000001', '8d500000-0000-4000-8000-000000000001', (now() at time zone 'Africa/Johannesburg')::date - 7, 11.8, 50170, '8d100000-0000-4000-8000-000000000003');
select public._8d_assert(public._8d_reads(2) = '50150 on 0, 3 kept', 'last week''s check changes nothing: ' || public._8d_reads(2));
select public.remove_tyre('8d500000-0000-4000-8000-000000000001', 'worn', (now() at time zone 'Africa/Johannesburg')::date, 50200);
select public._8d_assert(public._8d_reads(2) = '50200 on 0, 4 kept', 'the reading it came off at: ' || public._8d_reads(2));

-- == (d) Moved from one vehicle to the other in one go: the number is the new vehicle's ============================
select public.fit_tyre('8d500000-0000-4000-8000-000000000002', '8d300000-0000-4000-8000-000000000001', 'drive', 'LR',
  (now() at time zone 'Africa/Johannesburg')::date, 1062);
select public.fit_tyre('8d500000-0000-4000-8000-000000000002', '8d300000-0000-4000-8000-000000000002', 'drive', 'LR',
  (now() at time zone 'Africa/Johannesburg')::date, 50300);
select public._8d_assert(public._8d_reads(1) = '1062 on 0, 3 kept', 'the truck''s number is not the tractor''s: ' || public._8d_reads(1));
select public._8d_assert(public._8d_reads(2) = '50300 on 0, 5 kept', 'the truck took it: ' || public._8d_reads(2));
select public._8d_assert((select removed_reading is null and removal_reason = 'moved' from public.tyre_fitments
    where tyre_id = '8d500000-0000-4000-8000-000000000002' and machine_id = '8d300000-0000-4000-8000-000000000001'),
  'the fitment on the tractor closed without the truck''s number');
-- Round the same vehicle: one reading for both.
select public.fit_tyre('8d500000-0000-4000-8000-000000000002', '8d300000-0000-4000-8000-000000000002', 'drive', 'RR',
  (now() at time zone 'Africa/Johannesburg')::date, 50400);
select public._8d_assert((select removed_reading = 50400 from public.tyre_fitments
    where tyre_id = '8d500000-0000-4000-8000-000000000002' and position_label = 'LR' and machine_id = '8d300000-0000-4000-8000-000000000002'),
  'moved to the other side at 50400, off and on');
select public._8d_assert(public._8d_reads(2) = '50400 on 0, 6 kept', 'one reading for the two halves: ' || public._8d_reads(2));
reset role;

-- == (e) Nobody can call the parts by hand =========================================================================
select public._8d_assert(not exists (
  select 1 from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
   where p.oid in ('app.checklist_meter_reading()'::regprocedure, 'app.tyre_check_meter_reading()'::regprocedure,
                   'app.tyre_fitment_meter_reading()'::regprocedure, 'app.tyre_reading_at(date)'::regprocedure)
     and has_function_privilege(r, p.oid, 'execute')), 'only the saves write a reading');
\echo 'readings_from_checks: PASS'
rollback;
