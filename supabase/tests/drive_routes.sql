-- Recorded distance per drive (20261203090000): the map's rules (a gap over 10 minutes is not
-- distance, an impossible jump is not distance), under each person's own row rules.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('f8000000-0000-4000-9000-000000000001', 'Route farm', 'complete', 'active', 'monthly'),
  ('f8000000-0000-4000-9000-000000000002', 'Other farm', 'complete', 'active', 'monthly');
insert into auth.users (id, email) values
  ('f8100000-0000-4000-9000-000000000001', 'owner@route.test'),
  ('f8100000-0000-4000-9000-000000000002', 'driver@route.test'),
  ('f8100000-0000-4000-9000-000000000003', 'other@route.test');
insert into public.users (id, farm_id, role, name, email, active) values
  ('f8100000-0000-4000-9000-000000000001', 'f8000000-0000-4000-9000-000000000001', 'owner', 'Owner', 'owner@route.test', true),
  ('f8100000-0000-4000-9000-000000000002', 'f8000000-0000-4000-9000-000000000001', 'operator', 'Driver', 'driver@route.test', true),
  ('f8100000-0000-4000-9000-000000000003', 'f8000000-0000-4000-9000-000000000002', 'owner', 'Other', 'other@route.test', true);
insert into public.machines (id, farm_id, name, type) values
  ('f8200000-0000-4000-9000-000000000001', 'f8000000-0000-4000-9000-000000000001', 'Truck', 'truck');
insert into public.driving_sessions (id, farm_id, machine_id, driver_id, started_at, ended_at) values
  ('f8300000-0000-4000-9000-000000000001', 'f8000000-0000-4000-9000-000000000001',
   'f8200000-0000-4000-9000-000000000001', 'f8100000-0000-4000-9000-000000000002', now() - interval '4 days', now());
insert into public.farm_feature_access (farm_id, key) values ('f8000000-0000-4000-9000-000000000001', 'map');

-- Ten steps of about 1 km a minute apart (10 km), then a three-day hole, then 5 more steps
-- (5 km), then one impossible 500 km jump: 15 km of route.
insert into public.asset_positions (farm_id, machine_id, session_id, recorded_at, lat, lng)
select 'f8000000-0000-4000-9000-000000000001', 'f8200000-0000-4000-9000-000000000001', 'f8300000-0000-4000-9000-000000000001',
       now() - interval '4 days' + make_interval(mins => i), -26 + i * 0.009, 28
  from generate_series(0, 10) i;
insert into public.asset_positions (farm_id, machine_id, session_id, recorded_at, lat, lng)
select 'f8000000-0000-4000-9000-000000000001', 'f8200000-0000-4000-9000-000000000001', 'f8300000-0000-4000-9000-000000000001',
       now() - interval '1 day' + make_interval(mins => i), -25.9 + i * 0.009, 28
  from generate_series(0, 5) i;
insert into public.asset_positions (farm_id, machine_id, session_id, recorded_at, lat, lng) values
  ('f8000000-0000-4000-9000-000000000001', 'f8200000-0000-4000-9000-000000000001', 'f8300000-0000-4000-9000-000000000001',
   now() - interval '1 day' + interval '6 minutes', -21, 28);

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

select pg_temp.as_user('f8100000-0000-4000-9000-000000000001');
set local role authenticated;
do $t$ declare r record; begin
  select * into r from public.driving_session_routes(array['f8300000-0000-4000-9000-000000000001'::uuid]);
  if r.points <> 18 then raise exception 'owner: expected 18 positions, got %', r.points; end if;
  if r.km < 14.9 or r.km > 15.1 then raise exception 'owner: expected about 15 km (no gap, no jump), got %', r.km; end if;
end $t$;
reset role;

select pg_temp.as_user('f8100000-0000-4000-9000-000000000002');
set local role authenticated;
do $t$ begin
  if (select count(*) from public.driving_session_routes(array['f8300000-0000-4000-9000-000000000001'::uuid])) <> 1 then
    raise exception 'the driver cannot see their own drive''s distance';
  end if;
end $t$;
reset role;

select pg_temp.as_user('f8100000-0000-4000-9000-000000000003');
set local role authenticated;
do $t$ begin
  if (select count(*) from public.driving_session_routes(array['f8300000-0000-4000-9000-000000000001'::uuid])) <> 0 then
    raise exception 'another business sees this drive';
  end if;
end $t$;
reset role;

do $t$ begin
  if has_function_privilege('anon', 'public.driving_session_routes(uuid[])', 'EXECUTE') then
    raise exception 'anon can call driving_session_routes';
  end if;
end $t$;

rollback;
