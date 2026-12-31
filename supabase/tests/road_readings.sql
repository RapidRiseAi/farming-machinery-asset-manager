-- Kilometres typed on a drive and readings typed on a trip reach the vehicle (20261229100000; open request 48).
-- Prefix 4b. Scoped to this suite's own ids. "Today" is the South African day, as the function decides it.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
set local timezone to 'Africa/Johannesburg';
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._4b_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._4b_login(uuid) to authenticated;
create function public._4b_assert(p_ok boolean, p_why text) returns void language plpgsql as $$
begin if p_ok is distinct from true then raise exception 'ROAD: %', p_why; end if; end $$;
grant execute on function public._4b_assert(boolean, text) to authenticated;

-- == Fixtures: one business, an owner 01 and a driver 02 to whom NO vehicle is assigned ============================
insert into public.farms (id, name, plan, status, billing_period) values
  ('4b000000-0000-4000-8000-000000000001', '4B Haulage', 'complete', 'active', 'monthly');
insert into auth.users (id, email)
  select ('4b100000-0000-4000-8000-00000000000' || n)::uuid, '4b.p' || n || '@example.test' from generate_series(1, 2) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('4b100000-0000-4000-8000-000000000001', '4b000000-0000-4000-8000-000000000001', 'owner',    '4B Owner',  '4b.p1@example.test', true),
  ('4b100000-0000-4000-8000-000000000002', '4b000000-0000-4000-8000-000000000001', 'operator', '4B Driver', '4b.p2@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status, current_reading, current_reading_date) values
  ('4b300000-0000-4000-8000-000000000001', '4b000000-0000-4000-8000-000000000001', '4B truck',   'truck',   'km',    'active', 1000, current_date - 9),
  ('4b300000-0000-4000-8000-000000000002', '4b000000-0000-4000-8000-000000000001', '4B tractor', 'tractor', 'hours', 'active', 500,  current_date - 9),
  ('4b300000-0000-4000-8000-000000000003', '4b000000-0000-4000-8000-000000000001', '4B bakkie',  'bakkie',  'km',    'active', null, null),
  ('4b300000-0000-4000-8000-000000000004', '4b000000-0000-4000-8000-000000000001', '4B sold',    'bakkie',  'km',    'sold',   10,   current_date - 9);
-- A service due at 1 500 km (the interval is in the vehicle's own unit): it has to hear about the drive.
insert into public.service_plan_lines (id, farm_id, machine_id, task, interval_hours, last_done_reading, last_done_date) values
  ('4b400000-0000-4000-8000-000000000001', '4b000000-0000-4000-8000-000000000001', '4b300000-0000-4000-8000-000000000001', '4B oil', 1000, 500, current_date - 60);
insert into public.trips (id, farm_id, number, machine_id, driver_id) values
  ('4b500000-0000-4000-8000-000000000001', '4b000000-0000-4000-8000-000000000001', 0, '4b300000-0000-4000-8000-000000000001', '4b100000-0000-4000-8000-000000000002'),
  ('4b500000-0000-4000-8000-000000000002', '4b000000-0000-4000-8000-000000000001', 0, '4b300000-0000-4000-8000-000000000002', '4b100000-0000-4000-8000-000000000002');

create function public._4b_reads(p_machine integer) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select m.current_reading::float8::text || ' on ' || (m.current_reading_date - current_date) from public.machines m
                    where m.id = ('4b300000-0000-4000-8000-00000000000' || p_machine)::uuid), 'none')
      || ', ' || (select count(*) from public.meter_readings r where r.machine_id = ('4b300000-0000-4000-8000-00000000000' || p_machine)::uuid) || ' kept';
$$;
grant execute on function public._4b_reads(integer) to authenticated;
create function public._4b_drive(p_request integer, p_kind text, p_machine integer, p_km numeric, p_at timestamptz default null) returns uuid language sql as $$
  select public.record_manual_driving_event(
    ('4b600000-0000-4000-8000-' || lpad(p_request::text, 12, '0'))::uuid, '4b000000-0000-4000-8000-000000000001',
    ('4b300000-0000-4000-8000-00000000000' || p_machine)::uuid, '4b100000-0000-4000-8000-000000000002', p_kind,
    p_session => case when p_kind = 'start' then null else (select s.id from public.driving_sessions s
      where s.driver_id = '4b100000-0000-4000-8000-000000000002' and s.ended_at is null) end,
    p_at => p_at, p_km => p_km, p_plan_version => case when p_kind = 'start' then null else 0 end);
$$;
grant execute on function public._4b_drive(integer, text, integer, numeric, timestamptz) to authenticated;

-- == (a) A drive's kilometres, by a driver the vehicle is not assigned to ==========================================
set local role authenticated;
select public._4b_login('4b100000-0000-4000-8000-000000000002');
select public._4b_assert((select meter_type = 'km' and current_reading = 1000 and current_reading_date = current_date - 9
    from public.driving_vehicles('4b000000-0000-4000-8000-000000000001') where id = '4b300000-0000-4000-8000-000000000001'),
  'the list says what the dial shows and when');
select public._4b_assert((select count(*) = 3 from public.driving_vehicles('4b000000-0000-4000-8000-000000000001')), 'a sold vehicle is not offered');

select public._4b_drive(1, 'start', 1, 1000);
select public._4b_assert(public._4b_reads(1) = '1000 on -9, 0 kept', 'the same number again is not a new reading: ' || public._4b_reads(1));
select public._4b_drive(2, 'end', 1, 1450.5);
select public._4b_assert(public._4b_reads(1) = '1450.5 on 0, 1 kept', 'the finish moves the vehicle: ' || public._4b_reads(1));
select public._4b_drive(3, 'start', 1, 900);
select public._4b_assert(public._4b_reads(1) = '1450.5 on 0, 1 kept', 'a lower number is kept with the drive only: ' || public._4b_reads(1));
select public._4b_drive(4, 'end', 1, 1600);
select public._4b_assert(public._4b_reads(1) = '1600 on 0, 2 kept', 'and the finish still counts: ' || public._4b_reads(1));

-- == (b) A retry after a lost answer writes nothing twice; a drive without kilometres writes nothing ===============
select public._4b_drive(5, 'start', 3, 200);
select public._4b_drive(5, 'start', 3, 200);
select public._4b_assert(public._4b_reads(3) = '200 on 0, 1 kept', 'a vehicle never read before, once: ' || public._4b_reads(3));
select public._4b_drive(6, 'end', 3, null);
select public._4b_assert(public._4b_reads(3) = '200 on 0, 1 kept', 'no kilometres, no reading: ' || public._4b_reads(3));

-- == (c) Kilometres never land on an hour meter; a drive written down for before the last reading changes nothing ==
select public._4b_drive(7, 'start', 2, 9000);
select public._4b_drive(8, 'end', 2, 9010);
select public._4b_assert(public._4b_reads(2) = '500 on -9, 0 kept', 'an hour meter is not kilometres: ' || public._4b_reads(2));
reset role;
-- Asked straight, as the database itself: a drive written down for three days ago would clash with the ones above.
select app.road_meter_reading('4b000000-0000-4000-8000-000000000001', '4b300000-0000-4000-8000-000000000001', 'km', 1700, now() - interval '3 days', null);
select public._4b_assert(public._4b_reads(1) = '1600 on 0, 2 kept', 'a drive of three days ago is not today''s reading: ' || public._4b_reads(1));
select app.road_meter_reading('4b000000-0000-4000-8000-000000000001', '4b300000-0000-4000-8000-000000000004', 'km', 20, now(), null);
select public._4b_assert(public._4b_reads(4) = '10 on -9, 0 kept', 'a sold vehicle is left alone: ' || public._4b_reads(4));

-- == (d) The reading says who took it, and the service hears about it ==============================================
select public._4b_assert((select count(*) = 2 from public.meter_readings
    where machine_id = '4b300000-0000-4000-8000-000000000001' and by_user = '4b100000-0000-4000-8000-000000000002' and source = 'app'),
  'the driver is on the reading');
select public._4b_assert((select status::text = 'overdue' from public.service_plan_lines where id = '4b400000-0000-4000-8000-000000000001'),
  'a service due at 1500 km is overdue at 1600');

-- == (e) A trip, by a driver the vehicle is not assigned to: the start, then the end, in the vehicle's own unit ====
select public._4b_login('4b100000-0000-4000-8000-000000000002');
set local role authenticated;
select public.trip_start('4b500000-0000-4000-8000-000000000001', 1610);
select public._4b_assert(public._4b_reads(1) = '1610 on 0, 3 kept', 'a trip that starts higher moves the vehicle: ' || public._4b_reads(1));
select public.trip_finish('4b500000-0000-4000-8000-000000000001', 1900);
select public._4b_assert(public._4b_reads(1) = '1900 on 0, 4 kept', 'the end of the trip moves it too: ' || public._4b_reads(1));
select public.trip_start('4b500000-0000-4000-8000-000000000002', null);
select public.trip_finish('4b500000-0000-4000-8000-000000000002', 512);
select public._4b_assert(public._4b_reads(2) = '512 on 0, 1 kept', 'an hour meter on a trip counts in hours: ' || public._4b_reads(2));

-- == (f) Nobody can call the parts by hand =========================================================================
reset role;
select public._4b_assert(not has_function_privilege('authenticated', 'app.road_meter_reading(uuid,uuid,text,numeric,timestamptz,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.driving_vehicles(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.driving_vehicles(uuid)', 'execute'), 'only the saves write a road reading');
rollback;
