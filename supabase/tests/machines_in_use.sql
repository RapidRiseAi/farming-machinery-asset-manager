-- "In use" or "Available" (20261211100000). Prefix 3d. Scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._3d_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._3d_login(uuid) to authenticated;

-- == Fixtures =====================================================================================
--   farm 01: owner 01, mechanic 02, driver A 03 (assigned the bakkie 01 and the tractor 03),
--   driver B 04 (assigned the truck 02). A drives the bakkie, B drives A's tractor, the truck
--   stands. A finished drive on the truck yesterday. Farm 02: owner 05.
insert into public.farms (id, name, plan, status, billing_period) values
  ('3d000000-0000-4000-8000-000000000001', '3D Farm', 'professional', 'active', 'monthly'),
  ('3d000000-0000-4000-8000-000000000002', '3D Other', 'professional', 'active', 'monthly');
insert into auth.users (id, email)
  select ('3d100000-0000-4000-8000-00000000000' || n)::uuid, '3d.p' || n || '@example.test' from generate_series(1, 5) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('3d100000-0000-4000-8000-000000000001', '3d000000-0000-4000-8000-000000000001', 'owner',    '3D Owner',    '3d.p1@example.test', true),
  ('3d100000-0000-4000-8000-000000000002', '3d000000-0000-4000-8000-000000000001', 'mechanic', '3D Mechanic', '3d.p2@example.test', true),
  ('3d100000-0000-4000-8000-000000000003', '3d000000-0000-4000-8000-000000000001', 'operator', 'Driver A',    '3d.p3@example.test', true),
  ('3d100000-0000-4000-8000-000000000004', '3d000000-0000-4000-8000-000000000001', 'operator', 'Driver B',    '3d.p4@example.test', true),
  ('3d100000-0000-4000-8000-000000000005', '3d000000-0000-4000-8000-000000000002', 'owner',    '3D Stranger', '3d.p5@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status, assigned_operator_id) values
  ('3d200000-0000-4000-8000-000000000001', '3d000000-0000-4000-8000-000000000001', '3D bakkie',  'bakkie',  'km',    'active', '3d100000-0000-4000-8000-000000000003'),
  ('3d200000-0000-4000-8000-000000000002', '3d000000-0000-4000-8000-000000000001', '3D truck',   'truck',   'km',    'active', '3d100000-0000-4000-8000-000000000004'),
  ('3d200000-0000-4000-8000-000000000003', '3d000000-0000-4000-8000-000000000001', '3D tractor', 'tractor', 'hours', 'active', '3d100000-0000-4000-8000-000000000003');
insert into public.driving_sessions (farm_id, machine_id, driver_id, started_at, ended_at) values
  ('3d000000-0000-4000-8000-000000000001', '3d200000-0000-4000-8000-000000000001', '3d100000-0000-4000-8000-000000000003', now() - interval '40 minutes', null),
  ('3d000000-0000-4000-8000-000000000001', '3d200000-0000-4000-8000-000000000003', '3d100000-0000-4000-8000-000000000004', now() - interval '10 minutes', null),
  ('3d000000-0000-4000-8000-000000000001', '3d200000-0000-4000-8000-000000000002', '3d100000-0000-4000-8000-000000000004', now() - interval '1 day', now() - interval '23 hours');

-- What a person is told, as "vehicle=driver" (driver blank when not named), in vehicle order.
create function pg_temp.seen(p_user uuid, p_farm uuid default '3d000000-0000-4000-8000-000000000001') returns text
language plpgsql as $$
declare v text;
begin
  perform public._3d_login(p_user);
  set local role authenticated;
  select coalesce(string_agg(m.name || '=' || coalesce(x.driver_name, ''), ',' order by m.name), '') into v
    from public.machines_in_use(p_farm) x join public.machines m on m.id = x.machine_id;
  reset role;
  return v;
end $$;

do $$
declare v text;
begin
  v := pg_temp.seen('3d100000-0000-4000-8000-000000000001');
  if v <> '3D bakkie=Driver A,3D tractor=Driver B' then raise exception '(a) the owner was told "%"', v; end if;
  v := pg_temp.seen('3d100000-0000-4000-8000-000000000002');
  if v <> '3D bakkie=Driver A,3D tractor=Driver B' then raise exception '(b) the mechanic was told "%"', v; end if;
  -- Driver A sees their own two vehicles: their own drive named, B's drive of A's tractor not named.
  v := pg_temp.seen('3d100000-0000-4000-8000-000000000003');
  if v <> '3D bakkie=Driver A,3D tractor=' then raise exception '(c) driver A was told "%"', v; end if;
  -- Driver B's only vehicle stands: nothing, although B is out in A's tractor.
  v := pg_temp.seen('3d100000-0000-4000-8000-000000000004');
  if v <> '' then raise exception '(d) driver B was told "%"', v; end if;
  v := pg_temp.seen('3d100000-0000-4000-8000-000000000005');
  if v <> '' then raise exception '(e) another business''s owner was told "%"', v; end if;
  -- A driver trusted with every vehicle is told about every vehicle (20261230120000); who drives stays with the drive.
  insert into public.user_permission_grants (user_id, farm_id, permission, granted_by) values
    ('3d100000-0000-4000-8000-000000000004', '3d000000-0000-4000-8000-000000000001', 'see_all_vehicles', '3d100000-0000-4000-8000-000000000001');
  v := pg_temp.seen('3d100000-0000-4000-8000-000000000004');
  if v <> '3D bakkie=,3D tractor=Driver B' then raise exception '(d) driver B, who sees every vehicle, was told "%"', v; end if;
  -- A finished drive is no longer "in use".
  update public.driving_sessions set ended_at = now()
   where machine_id = '3d200000-0000-4000-8000-000000000001' and ended_at is null;
  v := pg_temp.seen('3d100000-0000-4000-8000-000000000001');
  if v <> '3D tractor=Driver B' then raise exception '(f) after the drive ended the owner was told "%"', v; end if;
end $$;

-- Nobody signed in: nothing. Anonymous: no call at all.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $$
begin
  if exists (select 1 from public.machines_in_use('3d000000-0000-4000-8000-000000000001')) then
    raise exception '(g) told someone who is not signed in';
  end if;
end $$;
reset role;
do $$
begin
  if has_function_privilege('anon', 'public.machines_in_use(uuid)', 'execute') then
    raise exception '(g) anon may call machines_in_use';
  end if;
end $$;

\echo 'machines_in_use: PASS'
rollback;
