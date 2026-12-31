-- A trip's times are when it happened (20261231100000; open request 48): a start, a delivery and a finish the phone kept, a
-- trip and a drive finished later than they ended. Prefix 2c, this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._2c_assert(p_ok boolean, p_why text) returns void language plpgsql as $$
begin if p_ok is distinct from true then raise exception 'TRIP TIMES: %', p_why; end if; end $$;
create function public._2c_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
-- The save was made on the phone this long ago (null: made now, online).
create function public._2c_made(p_ago interval) returns void language sql as $$
  select set_config('request.headers', case when p_ago is null then '{}' else
    json_build_object('x-fleetwise-made', to_char((now() - p_ago) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text end, false);
$$;
create function public._2c_refused(p_sql text, p_words text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm = p_words then return; end if;
    raise exception 'TRIP TIMES: % answered % (%), not %', p_sql, sqlerrm, sqlstate, p_words;
  end;
  raise exception 'TRIP TIMES: allowed: %', p_sql;
end $$;
-- Within a second: a time goes through the phone's header in milliseconds.
create function public._2c_near(p_a timestamptz, p_b timestamptz) returns boolean language sql immutable as $$
  select abs(extract(epoch from p_a - p_b)) < 1 $$;
grant execute on function public._2c_assert(boolean, text), public._2c_login(uuid), public._2c_made(interval),
  public._2c_refused(text, text), public._2c_near(timestamptz, timestamptz) to authenticated;

insert into public.farms (id, name, plan, status, billing_period) values
  ('2c000000-0000-4000-8000-000000000001', '2C Haulage', 'complete', 'active', 'monthly');
insert into auth.users (id, email) values
  ('2c100000-0000-4000-8000-000000000001', '2c.owner@example.test'),
  ('2c100000-0000-4000-8000-000000000002', '2c.driver@example.test');
insert into public.users (id, farm_id, role, name, email, active) values
  ('2c100000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-000000000001', 'owner', '2C Owner', '2c.owner@example.test', true),
  ('2c100000-0000-4000-8000-000000000002', '2c000000-0000-4000-8000-000000000001', 'operator', '2C Driver', '2c.driver@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, current_reading, public_token) values
  ('2c200000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-000000000001', '2C Truck', 'truck', 'km', 1000, gen_random_uuid());
insert into public.trips (id, farm_id, number, machine_id, driver_id, origin, destination)
select ('2c300000-0000-4000-8000-00000000000' || n)::uuid, '2c000000-0000-4000-8000-000000000001', 0, '2c200000-0000-4000-8000-000000000001',
       '2c100000-0000-4000-8000-000000000002', 'Yard', 'Mill'
  from generate_series(1, 4) n;
insert into public.trip_jobs (id, farm_id, trip_id, customer) values
  ('2c400000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-000000000001', '2c300000-0000-4000-8000-000000000001', 'Mill');

create function public._2c_trip(n integer) returns public.trips language sql stable as $$
  select * from public.trips where id = ('2c300000-0000-4000-8000-00000000000' || n)::uuid $$;
create function public._2c_drive(n integer) returns public.driving_sessions language sql stable as $$
  select * from public.driving_sessions where id = (public._2c_trip(n)).driving_session_id $$;
grant execute on function public._2c_trip(integer), public._2c_drive(integer) to authenticated;

select public._2c_login('2c100000-0000-4000-8000-000000000002');
set role authenticated;

-- == 1. A whole trip without signal, sent in one go afterwards ==========================================================
do $$ begin
  perform public._2c_made(interval '6 hours');
  perform public.trip_start('2c300000-0000-4000-8000-000000000001', 1010);
  perform public._2c_made(interval '4 hours');
  perform public.trip_job_deliver('2c400000-0000-4000-8000-000000000001', 'delivered', 'Sipho', null, null, null, null, null);
  perform public._2c_made(interval '3 hours');
  perform public.trip_finish('2c300000-0000-4000-8000-000000000001', 1090);
  perform public._2c_assert(public._2c_near((public._2c_trip(1)).started_at, now() - interval '6 hours'), 'started when Start was pressed');
  perform public._2c_assert(public._2c_near((select delivered_at from public.trip_jobs where id = '2c400000-0000-4000-8000-000000000001'), now() - interval '4 hours'), 'delivered when it was signed for');
  perform public._2c_assert(public._2c_near((public._2c_trip(1)).ended_at, now() - interval '3 hours'), 'ended when Finish was pressed');
  perform public._2c_assert((public._2c_drive(1)).started_at = (public._2c_trip(1)).started_at and (public._2c_drive(1)).ended_at = (public._2c_trip(1)).ended_at, 'its drive has the same times');
end $$;

-- == 2. Finished later than it ended ====================================================================================
do $$
declare v_start timestamptz;
begin
  -- Kept on the phone from before the last drive ended: it begins where that one ended, and is still linked.
  perform public._2c_made(interval '200 minutes');
  perform public.trip_start('2c300000-0000-4000-8000-000000000002', null);
  perform public._2c_assert((public._2c_drive(2)).started_at = (public._2c_drive(1)).ended_at, 'a drive does not start before the one before it ended');
  perform public._2c_made(null);
  v_start := (public._2c_drive(2)).started_at;

  perform public._2c_refused($q$select public.trip_finish('2c300000-0000-4000-8000-000000000002', null, now() - interval '5 hours')$q$, 'trip-ended-time');
  perform public._2c_refused($q$select public.trip_finish('2c300000-0000-4000-8000-000000000002', null, now() + interval '1 hour')$q$, 'trip-ended-time');
  perform public._2c_assert((public._2c_trip(2)).status = 'underway', 'a refused finish changes nothing');

  perform public.trip_finish('2c300000-0000-4000-8000-000000000002', null, now() - interval '1 hour');
  perform public._2c_assert((public._2c_trip(2)).ended_at = now() - interval '1 hour', 'ended when the driver says it did');
  perform public._2c_assert((public._2c_drive(2)).ended_at = now() - interval '1 hour', 'and so did the drive');
  perform public._2c_refused($q$select public.trip_finish('2c300000-0000-4000-8000-000000000002', null)$q$, 'trip-not-underway');
  perform public._2c_refused($q$select public.trip_start('2c300000-0000-4000-8000-000000000002', null)$q$, 'trip-already-started');
end $$;

-- == 3. The minute it started in, typed without its seconds =============================================================
do $$ begin
  perform public._2c_made(interval '50 minutes');
  perform public.trip_start('2c300000-0000-4000-8000-000000000003', 1100);
  perform public._2c_made(null);
  perform public._2c_refused($q$select public.trip_finish('2c300000-0000-4000-8000-000000000003', 1099)$q$, 'trip-reading');
  perform public.trip_finish('2c300000-0000-4000-8000-000000000003', 1100, date_trunc('minute', (public._2c_trip(3)).started_at));
  perform public._2c_assert((public._2c_trip(3)).ended_at = (public._2c_trip(3)).started_at, 'the recorded moment stands');
end $$;

-- == 4. A drive of its own, ended by its driver for the time it was over ================================================
do $$
declare v_drive uuid; v_start timestamptz;
begin
  perform public.record_manual_driving_event(gen_random_uuid(), '2c000000-0000-4000-8000-000000000001', '2c200000-0000-4000-8000-000000000001',
    '2c100000-0000-4000-8000-000000000002', 'start', null, now() - interval '40 minutes' + interval '7 seconds');
  select id, started_at into v_drive, v_start from public.driving_sessions where ended_at is null and driver_id = '2c100000-0000-4000-8000-000000000002';
  perform public._2c_refused(format('select public.record_manual_driving_event(gen_random_uuid(), %L, %L, %L, %L, %L, %L)',
    '2c000000-0000-4000-8000-000000000001', '2c200000-0000-4000-8000-000000000001', '2c100000-0000-4000-8000-000000000002', 'end', v_drive, v_start - interval '2 minutes'), 'out_of_order');
  perform public.record_manual_driving_event(gen_random_uuid(), '2c000000-0000-4000-8000-000000000001', '2c200000-0000-4000-8000-000000000001',
    '2c100000-0000-4000-8000-000000000002', 'end', v_drive, date_trunc('minute', v_start));
  perform public._2c_assert((select ended_at from public.driving_sessions where id = v_drive) = v_start, 'the minute it started in is allowed');
  perform public._2c_assert((select count(*) from public.driving_events where session_id = v_drive and kind = 'end') = 1, 'with one end on record');
end $$;

reset role;
select public._2c_assert(not has_function_privilege('anon', 'public.trip_finish(uuid, numeric, timestamptz)', 'execute'), 'a visitor cannot finish a trip');
rollback;
\echo 'trip times: ok'
