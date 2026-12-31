-- Checks that add up (20261218130000). Prefix b8. Scoped to this suite's own ids.
--
-- The founder's test, replayed: three phones offline, each sees the bowser with 280 litres and each
-- moves diesel out of it; on return every move is kept (each is a real record) and the bowser's book
-- reads below zero. Nothing is refused: the owner is told, and the flag waits on the list. Then each
-- other check once, and "See every vehicle" opening a driver's field captures online and offline.
--
-- Every row written in this transaction carries now() (the transaction's start) as created_at, so
-- "made at" is played with the x-fleetwise-made header (a save kept on a phone) and the offline
-- capture's own time.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);
select pg_catalog.set_config('request.headers', '{}', false);

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims',
    case when p is null then '' else json_build_object('sub', p, 'role', 'authenticated')::text end, false);
$$;
-- The save was made on the phone this long ago (null: made now, online).
create or replace function pg_temp.made(p_ago interval) returns void language sql as $$
  select pg_catalog.set_config('request.headers', case when p_ago is null then '{}' else
    json_build_object('x-fleetwise-made', to_char((now() - p_ago) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text end, false);
$$;
create or replace function pg_temp.flags(p_kind text) returns bigint language sql as $$
  select count(*) from public.record_flags where farm_id = 'b8000000-0000-4000-8000-000000000001' and kind = p_kind;
$$;

-- == Fixtures ======================================================================================
--   farm 01: owner 01, manager 02, Thabo 03 (a driver with "See every vehicle"), Johannes 04 (a
--   driver, the tractor is his), Pieter 06 (a third driver). Farm 02: owner 05.
--   The storage tank (5 000 l, 1 000 bought), the bowser (1 000 l, 280 moved in yesterday), and a
--   tank nobody keeps a book of (draws only).
insert into public.farms (id, name, plan, status, billing_period) values
  ('b8000000-0000-4000-8000-000000000001', 'B8 Farm', 'professional', 'active', 'monthly'),
  ('b8000000-0000-4000-8000-000000000002', 'B8 Other', 'professional', 'active', 'monthly');
insert into auth.users (id, email)
  select ('b8100000-0000-4000-8000-00000000000' || n)::uuid, 'b8.p' || n || '@example.test' from generate_series(1, 6) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('b8100000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'owner',    'B8 Owner',    'b8.p1@example.test', true),
  ('b8100000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'manager',  'B8 Manager',  'b8.p2@example.test', true),
  ('b8100000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'operator', 'B8 Thabo',    'b8.p3@example.test', true),
  ('b8100000-0000-4000-8000-000000000004', 'b8000000-0000-4000-8000-000000000001', 'operator', 'B8 Johannes', 'b8.p4@example.test', true),
  ('b8100000-0000-4000-8000-000000000005', 'b8000000-0000-4000-8000-000000000002', 'owner',    'B8 Stranger', 'b8.p5@example.test', true),
  ('b8100000-0000-4000-8000-000000000006', 'b8000000-0000-4000-8000-000000000001', 'operator', 'B8 Pieter',   'b8.p6@example.test', true);
insert into public.user_permission_grants (user_id, farm_id, permission, granted_by) values
  ('b8100000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'see_all_vehicles',
   'b8100000-0000-4000-8000-000000000001');
insert into public.machines (id, farm_id, name, type, meter_type, status, assigned_operator_id, fuel_tank_litres) values
  ('b8300000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'B8 tractor', 'tractor', 'hours', 'active',
   'b8100000-0000-4000-8000-000000000004', 200),
  ('b8300000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'B8 pump', 'pump_generator', 'hours', 'active',
   null, null),
  ('b8300000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'B8 truck', 'truck', 'km', 'active',
   null, null);
insert into public.fuel_tanks (id, farm_id, name, capacity_l) values
  ('b8200000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'B8 storage', 5000),
  ('b8200000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'B8 bowser', 1000),
  ('b8200000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'B8 draws only', null);
insert into public.fuel_deliveries (id, farm_id, tank_id, date, litres, price_per_l_cents, vat_rate_bps) values
  ('b8500000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   current_date - 5, 1000, 2000, 0);
insert into public.fuel_transfers (id, farm_id, from_tank_id, to_tank_id, date, litres, by_user) values
  ('b8400000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   'b8200000-0000-4000-8000-000000000002', current_date - 1, 280, 'b8100000-0000-4000-8000-000000000001');
insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source) values
  ('b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000001', 1000, current_date - 3, 'manual'),
  ('b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000002', 8000, current_date - 3, 'manual'),
  ('b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000003', 50000, current_date - 2, 'manual');

do $$
begin
  if exists (select 1 from public.record_flags where farm_id = 'b8000000-0000-4000-8000-000000000001') then
    raise exception '(0) the fixtures raised a flag';
  end if;
end $$;

-- == (a) Three phones offline each move diesel out of the bowser ==================================
-- Thabo's move was made 40 minutes ago, Johannes's 35, Pieter's 34: each saw 280 litres.
select pg_temp.as_user('b8100000-0000-4000-8000-000000000003');
select pg_temp.made(interval '40 minutes');
insert into public.fuel_transfers (id, farm_id, from_tank_id, to_tank_id, date, litres, by_user) values
  ('b8400000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000002',
   'b8200000-0000-4000-8000-000000000001', current_date, 156, 'b8100000-0000-4000-8000-000000000003');
select pg_temp.as_user('b8100000-0000-4000-8000-000000000004');
select pg_temp.made(interval '35 minutes');
insert into public.fuel_transfers (id, farm_id, from_tank_id, to_tank_id, date, litres, by_user) values
  ('b8400000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000002',
   'b8200000-0000-4000-8000-000000000001', current_date, 200, 'b8100000-0000-4000-8000-000000000004');
select pg_temp.as_user('b8100000-0000-4000-8000-000000000006');
select pg_temp.made(interval '34 minutes');
insert into public.fuel_transfers (id, farm_id, from_tank_id, to_tank_id, date, litres, by_user) values
  ('b8400000-0000-4000-8000-000000000004', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000002',
   'b8200000-0000-4000-8000-000000000001', current_date, 50, 'b8100000-0000-4000-8000-000000000006');
select pg_temp.made(null);
select pg_temp.as_user(null);

do $$
declare f public.record_flags;
begin
  -- All three moves are kept: each is a record a person made.
  if (select count(*) from public.fuel_transfers where from_tank_id = 'b8200000-0000-4000-8000-000000000002'
       and deleted_at is null) <> 3 then
    raise exception '(a) a move was refused';
  end if;
  if app.tank_book_litres('b8200000-0000-4000-8000-000000000002') <> -126 then
    raise exception '(a) the bowser book reads %', app.tank_book_litres('b8200000-0000-4000-8000-000000000002');
  end if;
  -- One below-zero flag, on the move that crossed zero (Johannes's), not one per move after it.
  if pg_temp.flags('tank_below_zero') <> 1 then
    raise exception '(a) % below-zero flags (expected 1)', pg_temp.flags('tank_below_zero');
  end if;
  select * into f from public.record_flags where kind = 'tank_below_zero' and farm_id = 'b8000000-0000-4000-8000-000000000001';
  if f.entity <> 'fuel_transfers' or f.entity_id <> 'b8400000-0000-4000-8000-000000000003'
     or f.tank_id <> 'b8200000-0000-4000-8000-000000000002' or (f.detail->>'balance')::numeric <> -76
     or f.by_user <> 'b8100000-0000-4000-8000-000000000004' or f.detail->>'tank_name' <> 'B8 bowser' then
    raise exception '(a) the below-zero flag reads %', row_to_json(f);
  end if;
  -- Made 35 minutes ago on the phone, not when it arrived.
  if f.made_at > now() - interval '34 minutes' or f.made_at < now() - interval '36 minutes' then
    raise exception '(a) the flag says it was made at % (expected 35 minutes back)', f.made_at;
  end if;
  -- Moves between the same two tanks within half an hour: maybe one move recorded twice.
  if pg_temp.flags('possible_duplicate') <> 2 then
    raise exception '(a) % possible duplicates (expected 2: Johannes''s and Pieter''s moves)', pg_temp.flags('possible_duplicate');
  end if;
  if not exists (select 1 from public.record_flags where kind = 'possible_duplicate'
                  and entity_id = 'b8400000-0000-4000-8000-000000000003' and other_id = 'b8400000-0000-4000-8000-000000000002') then
    raise exception '(a) Johannes''s move was not paired with Thabo''s';
  end if;
  -- The owner and the manager are told; the drivers are not.
  if (select count(distinct user_id) from public.notifications where template = 'record_flag'
       and farm_id = 'b8000000-0000-4000-8000-000000000001'
       and payload->>'flag_id' = f.id::text) <> 2
     or exists (select 1 from public.notifications where template = 'record_flag'
                 and user_id in ('b8100000-0000-4000-8000-000000000003', 'b8100000-0000-4000-8000-000000000004')) then
    raise exception '(a) the wrong people were told about the bowser';
  end if;
end $$;

-- A draw from the bowser while it is already below zero raises nothing new: one look per problem.
insert into public.fuel_issues (farm_id, tank_id, machine_id, date, litres, by_user) values
  ('b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000002', 'b8300000-0000-4000-8000-000000000002',
   current_date, 30, 'b8100000-0000-4000-8000-000000000001');
do $$
begin
  if pg_temp.flags('tank_below_zero') <> 1 then
    raise exception '(a) a draw while below zero raised another flag';
  end if;
end $$;

-- == (b) A tank nobody keeps a book of is never "below zero" ======================================
insert into public.fuel_issues (farm_id, tank_id, machine_id, date, litres, by_user) values
  ('b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000003', 'b8300000-0000-4000-8000-000000000003',
   current_date - 2, 80, 'b8100000-0000-4000-8000-000000000001');
do $$
begin
  if exists (select 1 from public.record_flags where tank_id = 'b8200000-0000-4000-8000-000000000003') then
    raise exception '(b) a tank without a book was flagged';
  end if;
end $$;

-- == (c) More than the tractor's own tank; the same fill twice ====================================
-- Johannes draws 250 litres for a tractor with a 200 litre tank; the owner records 60 for it five
-- minutes later (one fill, two people); a fill two hours later is a second fill.
select pg_temp.as_user('b8100000-0000-4000-8000-000000000004');
select pg_temp.made(interval '3 hours');
insert into public.fuel_issues (id, farm_id, tank_id, machine_id, date, litres, by_user) values
  ('b8600000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   'b8300000-0000-4000-8000-000000000001', current_date, 250, 'b8100000-0000-4000-8000-000000000004');
select pg_temp.as_user('b8100000-0000-4000-8000-000000000001');
select pg_temp.made(interval '175 minutes');
insert into public.fuel_issues (id, farm_id, tank_id, machine_id, date, litres, by_user) values
  ('b8600000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   'b8300000-0000-4000-8000-000000000001', current_date, 60, 'b8100000-0000-4000-8000-000000000001');
select pg_temp.made(interval '55 minutes');
insert into public.fuel_issues (id, farm_id, tank_id, machine_id, date, litres, by_user) values
  ('b8600000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   'b8300000-0000-4000-8000-000000000001', current_date, 40, 'b8100000-0000-4000-8000-000000000001');
select pg_temp.made(null);
select pg_temp.as_user(null);
do $$
begin
  if not exists (select 1 from public.record_flags where kind = 'draw_over_machine_tank'
                  and entity_id = 'b8600000-0000-4000-8000-000000000001' and (detail->>'tank_litres')::numeric = 200) then
    raise exception '(c) 250 litres into a 200 litre tank was not flagged';
  end if;
  if exists (select 1 from public.record_flags where kind = 'draw_over_machine_tank'
              and entity_id in ('b8600000-0000-4000-8000-000000000002', 'b8600000-0000-4000-8000-000000000003')) then
    raise exception '(c) a draw that fits the tank was flagged';
  end if;
  if not exists (select 1 from public.record_flags where kind = 'possible_duplicate'
                  and entity_id = 'b8600000-0000-4000-8000-000000000002' and other_id = 'b8600000-0000-4000-8000-000000000001') then
    raise exception '(c) two fills five minutes apart were not paired';
  end if;
  if exists (select 1 from public.record_flags where entity_id = 'b8600000-0000-4000-8000-000000000003') then
    raise exception '(c) a fill two hours later was called a duplicate';
  end if;
end $$;

-- == (d) Over capacity, and a delivery entered twice =============================================
-- The storage tank holds 5 000; the book is at 1 000 less what left it. 4 500 more takes it over.
insert into public.fuel_deliveries (id, farm_id, tank_id, date, litres, invoice_no) values
  ('b8500000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   current_date, 4500, 'INV-1');
insert into public.fuel_deliveries (id, farm_id, tank_id, date, litres, invoice_no) values
  ('b8500000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   current_date, 450, 'INV-1');
do $$
begin
  if not exists (select 1 from public.record_flags where kind = 'tank_over_capacity'
                  and entity_id = 'b8500000-0000-4000-8000-000000000002') then
    raise exception '(d) a delivery past the tank''s capacity was not flagged (book %)',
      app.tank_book_litres('b8200000-0000-4000-8000-000000000001');
  end if;
  if pg_temp.flags('tank_over_capacity') <> 1 then
    raise exception '(d) % over-capacity flags (expected 1: only the crossing)', pg_temp.flags('tank_over_capacity');
  end if;
  if not exists (select 1 from public.record_flags where kind = 'possible_duplicate'
                  and entity_id = 'b8500000-0000-4000-8000-000000000003' and other_id = 'b8500000-0000-4000-8000-000000000002') then
    raise exception '(d) the same invoice entered twice was not flagged';
  end if;
end $$;

-- == (e) The stick disagrees with the book ========================================================
-- The count before the dips: from here it runs from them (20261230090000, fuel_tank_level.sql).
create temporary table b8_book on commit drop as select app.tank_book_litres('b8200000-0000-4000-8000-000000000001') as litres;
insert into public.fuel_dips (id, farm_id, tank_id, dipped_on, litres) values
  ('b8700000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000002',
   current_date, 0);
insert into public.fuel_dips (id, farm_id, tank_id, dipped_on, litres) values
  ('b8700000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   current_date, 0);
do $$
declare v_book numeric := (select litres from b8_book);
begin
  -- The bowser's first dip finds 0 where the book said -156: more than was ever written in, so the
  -- count starts there. That it went below zero was flagged when it did.
  if exists (select 1 from public.record_flags where entity_id = 'b8700000-0000-4000-8000-000000000001') then
    raise exception '(e) a first dip above the book was flagged';
  end if;
  if app.tank_book_litres('b8200000-0000-4000-8000-000000000002') <> 0 then
    raise exception '(e) the count does not run from the dip';
  end if;
  if not exists (select 1 from public.record_flags where kind = 'dip_variance'
                  and entity_id = 'b8700000-0000-4000-8000-000000000002' and (detail->>'book')::numeric = v_book) then
    raise exception '(e) an empty dip on a full tank was not flagged';
  end if;
end $$;
-- Within the margin: nothing.
insert into public.fuel_dips (id, farm_id, tank_id, dipped_on, litres) values
  ('b8700000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'b8200000-0000-4000-8000-000000000001',
   current_date + 1, 40);
do $$
begin
  if exists (select 1 from public.record_flags where entity_id = 'b8700000-0000-4000-8000-000000000003') then
    raise exception '(e) a dip 40 litres off a 5 000 litre tank was flagged';
  end if;
end $$;

-- == (f) A meter that rose more than the machine could have run ====================================
-- The tractor read 1 000 hours three days ago: 1 090 is fine (at most 96), 10 000 is a slip. The
-- truck read 50 000 km two days ago: 52 000 is fine (4 500), 500 000 is a slip.
insert into public.meter_readings (id, farm_id, machine_id, reading, reading_date, source) values
  ('b8800000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000001',
   1090, current_date, 'manual');
insert into public.meter_readings (id, farm_id, machine_id, reading, reading_date, source) values
  ('b8800000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000001',
   10000, current_date, 'manual');
insert into public.meter_readings (id, farm_id, machine_id, reading, reading_date, source) values
  ('b8800000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000003',
   52000, current_date, 'manual');
insert into public.meter_readings (id, farm_id, machine_id, reading, reading_date, source) values
  ('b8800000-0000-4000-8000-000000000004', 'b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000003',
   500000, current_date, 'manual');
do $$
begin
  if exists (select 1 from public.record_flags where entity_id in ('b8800000-0000-4000-8000-000000000001',
                                                                    'b8800000-0000-4000-8000-000000000003')) then
    raise exception '(f) a reading the machine could have run was flagged';
  end if;
  if not exists (select 1 from public.record_flags where kind = 'reading_jump'
                  and entity_id = 'b8800000-0000-4000-8000-000000000002' and (detail->>'previous')::numeric = 1090) then
    raise exception '(f) 1 090 to 10 000 hours in a day was not flagged';
  end if;
  if not exists (select 1 from public.record_flags where kind = 'reading_jump'
                  and entity_id = 'b8800000-0000-4000-8000-000000000004' and detail->>'unit' = 'km') then
    raise exception '(f) 52 000 to 500 000 km in a day was not flagged';
  end if;
end $$;

-- == (g) Two people report the same breakdown =====================================================
select pg_temp.as_user('b8100000-0000-4000-8000-000000000004');
select pg_temp.made(interval '50 minutes');
insert into public.faults (id, farm_id, machine_id, description, urgency, reported_by, status) values
  ('b8900000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000001',
   'Hydraulic leak', 'limping', 'b8100000-0000-4000-8000-000000000004', 'open');
select pg_temp.as_user('b8100000-0000-4000-8000-000000000003');
select pg_temp.made(interval '20 minutes');
insert into public.faults (id, farm_id, machine_id, description, urgency, reported_by, status) values
  ('b8900000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000001',
   'Oil under the tractor', 'limping', 'b8100000-0000-4000-8000-000000000003', 'open');
select pg_temp.made(null);
select pg_temp.as_user(null);
do $$
begin
  if not exists (select 1 from public.record_flags where kind = 'possible_duplicate' and entity = 'faults'
                  and entity_id = 'b8900000-0000-4000-8000-000000000002' and other_id = 'b8900000-0000-4000-8000-000000000001'
                  and detail->>'other_description' = 'Hydraulic leak') then
    raise exception '(g) the same breakdown reported by two people was not paired';
  end if;
end $$;

-- == (h) "See every vehicle": a driver trusted with the yard logs on every vehicle =================
-- Online (row security): Thabo may log on the unassigned pump; Johannes, without the grant, may not.
select pg_temp.as_user('b8100000-0000-4000-8000-000000000003');
set local role authenticated;
insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source, by_user) values
  ('b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000002', 8010, current_date, 'manual',
   'b8100000-0000-4000-8000-000000000003');
insert into public.faults (farm_id, machine_id, description, urgency, reported_by, status) values
  ('b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000002', 'Pump runs hot', 'can_work',
   'b8100000-0000-4000-8000-000000000003', 'open');
reset role;
select pg_temp.as_user('b8100000-0000-4000-8000-000000000004');
set local role authenticated;
do $$
begin
  begin
    insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source, by_user) values
      ('b8000000-0000-4000-8000-000000000001', 'b8300000-0000-4000-8000-000000000002', 8020, current_date, 'manual',
       'b8100000-0000-4000-8000-000000000004');
    raise exception '(h) a driver without the grant logged on a vehicle that is not theirs';
  exception when insufficient_privilege then null;
  end;
  -- ...and still may not see it either.
  if exists (select 1 from public.machines where id = 'b8300000-0000-4000-8000-000000000002') then
    raise exception '(h) a driver without the grant sees a vehicle that is not theirs';
  end if;
end $$;
reset role;
select pg_temp.as_user(null);

-- Offline (the capture replays with the person named): the same answer.
do $$
declare v jsonb;
begin
  v := public.apply_offline_capture('b8a00000-0000-4000-8000-000000000001', now() - interval '2 hours', 'log_reading', 'app',
    'b8100000-0000-4000-8000-000000000003',
    jsonb_build_object('machine_id', 'b8300000-0000-4000-8000-000000000002', 'reading', '8015',
                       'reading_date', to_char(current_date, 'YYYY-MM-DD')));
  if v->>'status' not in ('applied', 'conflict') then
    raise exception '(h) Thabo''s offline reading on the pump came back %', v;
  end if;
  begin
    perform public.apply_offline_capture('b8a00000-0000-4000-8000-000000000002', now() - interval '2 hours', 'log_reading', 'app',
      'b8100000-0000-4000-8000-000000000004',
      jsonb_build_object('machine_id', 'b8300000-0000-4000-8000-000000000002', 'reading', '8016',
                         'reading_date', to_char(current_date, 'YYYY-MM-DD')));
    raise exception '(h) Johannes''s offline reading on the pump was accepted without the grant';
  exception when insufficient_privilege then null;
  end;
  -- Job cards stay with the people who run them, grant or not.
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'job_cards' and policyname = 'job_cards_ins'
              and with_check like '%operator%') then
    raise exception '(h) job cards admit drivers';
  end if;
end $$;

-- The offline capture's own time is when it was made: a reading made 2 hours ago and a slip.
do $$
declare v jsonb;
begin
  v := public.apply_offline_capture('b8a00000-0000-4000-8000-000000000003', now() - interval '2 hours', 'log_reading', 'app',
    'b8100000-0000-4000-8000-000000000003',
    jsonb_build_object('machine_id', 'b8300000-0000-4000-8000-000000000002', 'reading', '99999',
                       'reading_date', to_char(current_date, 'YYYY-MM-DD')));
  if not exists (select 1 from public.record_flags f where f.kind = 'reading_jump' and f.entity_id = (v->>'entity_id')::uuid
                  and f.made_at between now() - interval '121 minutes' and now() - interval '119 minutes') then
    raise exception '(h) the offline slip was not flagged with the time it was made (%)', v;
  end if;
end $$;

-- == (i) Who sees a flag, and who closes it =======================================================
select pg_temp.as_user('b8100000-0000-4000-8000-000000000004');
set local role authenticated;
do $$
declare n bigint;
begin
  -- A driver sees the flags their own records raised, no others.
  select count(*) into n from public.record_flags where by_user is distinct from 'b8100000-0000-4000-8000-000000000004';
  if n <> 0 then
    raise exception '(i) Johannes sees % flags raised by other people''s records', n;
  end if;
  if not exists (select 1 from public.record_flags where kind = 'tank_below_zero') then
    raise exception '(i) Johannes cannot see the flag his own move raised';
  end if;
  begin
    perform public.check_record_flag((select id from public.record_flags where kind = 'tank_below_zero' limit 1), 'mine');
    raise exception '(i) a driver closed a flag';
  exception when no_data_found then null;
  end;
  begin
    update public.record_flags set status = 'checked';
    if found then raise exception '(i) a driver wrote a flag directly'; end if;
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select pg_temp.as_user('b8100000-0000-4000-8000-000000000005');
set local role authenticated;
do $$
begin
  if exists (select 1 from public.record_flags where farm_id = 'b8000000-0000-4000-8000-000000000001') then
    raise exception '(i) another business sees the flags';
  end if;
end $$;
reset role;
select pg_temp.as_user('b8100000-0000-4000-8000-000000000002');
set local role authenticated;
do $$
declare v_id uuid; f public.record_flags;
begin
  select id into v_id from public.record_flags where kind = 'tank_below_zero' and farm_id = 'b8000000-0000-4000-8000-000000000001';
  if v_id is null then raise exception '(i) the manager cannot see the bowser flag'; end if;
  perform public.check_record_flag(v_id, '  Johannes and Thabo moved the same fill: Thabo''s taken back.  ');
  select * into f from public.record_flags where id = v_id;
  if f.status <> 'checked' or f.checked_by <> 'b8100000-0000-4000-8000-000000000002'
     or f.note <> 'Johannes and Thabo moved the same fill: Thabo''s taken back.' then
    raise exception '(i) the manager''s check reads %', row_to_json(f);
  end if;
end $$;
reset role;
select pg_temp.as_user(null);

do $$
begin
  if has_table_privilege('anon', 'public.record_flags', 'select')
     or has_table_privilege('authenticated', 'public.record_flags', 'insert')
     or has_function_privilege('anon', 'public.check_record_flag(uuid,text)', 'execute')
     or has_function_privilege('authenticated', 'app.raise_record_flag(uuid,text,text,uuid,uuid,timestamptz,jsonb,uuid,uuid,uuid)', 'execute') then
    raise exception '(j) the flags are reachable where they should not be';
  end if;
end $$;

\echo 'record_flags: PASS'
rollback;
