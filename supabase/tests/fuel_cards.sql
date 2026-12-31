\set ON_ERROR_STOP on
-- Fuel card fills: who sees them, the cost they book, and importing twice (20261107140000), and
-- how they reach the vehicle: its cost, its kilometres and its fuel use (20261229130000). Then what
-- "far more than usual" is measured against.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('ea000000-0000-4000-9000-000000000001', 'Cards', 'complete', 'active', 'monthly'),
  ('ea000000-0000-4000-9000-000000000002', 'Other', 'complete', 'active', 'monthly');
insert into auth.users (id, email) values
  ('ea100000-0000-4000-9000-000000000001', 'owner@cards.test'),
  ('ea100000-0000-4000-9000-000000000002', 'driver@cards.test'),
  ('ea100000-0000-4000-9000-000000000003', 'other@cards.test');
insert into public.users (id, farm_id, role, name, email, active) values
  ('ea100000-0000-4000-9000-000000000001', 'ea000000-0000-4000-9000-000000000001', 'owner', 'Owner', 'owner@cards.test', true),
  ('ea100000-0000-4000-9000-000000000002', 'ea000000-0000-4000-9000-000000000001', 'operator', 'Driver', 'driver@cards.test', true),
  ('ea100000-0000-4000-9000-000000000003', 'ea000000-0000-4000-9000-000000000002', 'owner', 'Other', 'other@cards.test', true);
insert into public.machines (id, farm_id, name, type, reg_no, fuel_tank_litres) values
  ('ea200000-0000-4000-9000-000000000001', 'ea000000-0000-4000-9000-000000000001', 'Truck', 'truck', 'ABC 123 GP', 400);

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

select pg_temp.as_user('ea100000-0000-4000-9000-000000000001');
set local role authenticated;
insert into public.fuel_card_statements (id, farm_id, file_name) values
  ('ea300000-0000-4000-9000-000000000001', 'ea000000-0000-4000-9000-000000000001', 'october.csv');
insert into public.fuel_card_transactions (farm_id, statement_id, occurred_at, card_ref, vehicle_ref, machine_id, litres, amount_cents) values
  ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-05T08:00:00+02', '1234', 'ABC123GP',
   'ea200000-0000-4000-9000-000000000001', 300, 660000),
  ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-06T08:00:00+02', '1234', 'ZZZ999GP',
   null, 50, 110000);

do $t$ begin
  -- Importing the same fill again is refused by the table itself.
  begin
    insert into public.fuel_card_transactions (farm_id, statement_id, occurred_at, card_ref, litres, amount_cents) values
      ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-05T08:00:00+02', '1234', 300, 660000);
    raise exception 'the same fill was imported twice';
  exception when unique_violation then null;
  end;
end $t$;
reset role;

do $t$ begin
  if (select count(*) from public.cost_entries where source_type = 'fuel_card') <> 1 then
    raise exception 'only a matched fill should book a cost';
  end if;
  if (select amount_cents from public.cost_entries where source_type = 'fuel_card') <> 660000
     or (select type::text from public.cost_entries where source_type = 'fuel_card') <> 'fuel'
     or (select occurred_on from public.cost_entries where source_type = 'fuel_card') <> date '2026-10-05' then
    raise exception 'the cost is wrong';
  end if;
end $t$;

-- Which vehicle an unknown fill was, said afterwards: its cost follows, moves and goes with it.
insert into public.machines (id, farm_id, name, type, meter_type, assigned_operator_id) values
  ('ea200000-0000-4000-9000-000000000002', 'ea000000-0000-4000-9000-000000000001', 'Bakkie', 'bakkie', 'km', 'ea100000-0000-4000-9000-000000000002'),
  ('ea200000-0000-4000-9000-000000000003', 'ea000000-0000-4000-9000-000000000001', 'Lorry', 'truck', 'km', null),
  ('ea200000-0000-4000-9000-000000000004', 'ea000000-0000-4000-9000-000000000001', 'Tractor', 'tractor', 'hours', null);
insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source) values
  ('ea000000-0000-4000-9000-000000000001', 'ea200000-0000-4000-9000-000000000002', 100000, date '2026-10-01', 'manual'),
  ('ea000000-0000-4000-9000-000000000001', 'ea200000-0000-4000-9000-000000000004', 4000, date '2026-10-01', 'manual');

create or replace function pg_temp.card_cost(p_ref text) returns text language sql as $$
  select string_agg(m.name || ' ' || c.amount_cents || case when c.deleted_at is null then '' else ' gone' end, ', ')
    from public.cost_entries c join public.machines m on m.id = c.machine_id
    join public.fuel_card_transactions f on f.id = c.source_id
   where c.source_type = 'fuel_card' and f.vehicle_ref = p_ref;
$$;
select pg_temp.as_user('ea100000-0000-4000-9000-000000000001');
do $t$ begin
  if pg_temp.card_cost('ZZZ999GP') is not null then raise exception 'an unknown fill has a cost already'; end if;
  set local role authenticated;
  update public.fuel_card_transactions set machine_id = 'ea200000-0000-4000-9000-000000000002', flags = '{}' where vehicle_ref = 'ZZZ999GP';
  reset role;
  if pg_temp.card_cost('ZZZ999GP') is distinct from 'Bakkie 110000' then raise exception 'the cost did not follow: %', pg_temp.card_cost('ZZZ999GP'); end if;
  set local role authenticated;
  update public.fuel_card_transactions set machine_id = 'ea200000-0000-4000-9000-000000000003' where vehicle_ref = 'ZZZ999GP';
  reset role;
  if pg_temp.card_cost('ZZZ999GP') is distinct from 'Lorry 110000' then raise exception 'the cost did not move: %', pg_temp.card_cost('ZZZ999GP'); end if;
  set local role authenticated;
  update public.fuel_card_transactions set machine_id = null where vehicle_ref = 'ZZZ999GP';
  reset role;
  if pg_temp.card_cost('ZZZ999GP') is distinct from 'Lorry 110000 gone' then raise exception 'the cost stayed behind: %', pg_temp.card_cost('ZZZ999GP'); end if;
end $t$;

-- The kilometres on a statement: forwards, believable, unflagged, and on a vehicle that counts them.
set local role authenticated;
insert into public.fuel_card_transactions (farm_id, statement_id, occurred_at, card_ref, machine_id, litres, amount_cents, odometer, flags, merchant) values
  ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-07T08:00:00+02', '77', 'ea200000-0000-4000-9000-000000000002', 40, 90000, 100400, '{}', 'Engen'),
  ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-08T08:00:00+02', '77', 'ea200000-0000-4000-9000-000000000002', 45, 95000, 100900, '{}', 'Shell'),
  ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-09T08:00:00+02', '77', 'ea200000-0000-4000-9000-000000000002', 46, 96000, 1009000, '{odometer_jump}', 'Shell'),
  ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-10T08:00:00+02', '77', 'ea200000-0000-4000-9000-000000000002', 47, 97000, 1019000, '{}', 'Shell'),
  ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-11T08:00:00+02', '78', 'ea200000-0000-4000-9000-000000000004', 60, 99000, 4100, '{}', 'Shell');
reset role;
do $t$ begin
  if (select current_reading from public.machines where id = 'ea200000-0000-4000-9000-000000000002') <> 100900 then
    raise exception 'the kilometres on the statement: % (expected 100900)', (select current_reading from public.machines where id = 'ea200000-0000-4000-9000-000000000002');
  end if;
  if (select current_reading from public.machines where id = 'ea200000-0000-4000-9000-000000000004') <> 4000 then
    raise exception 'kilometres were written on a vehicle that counts hours';
  end if;
end $t$;

-- A fill that turns out to be another vehicle's takes its kilometres with it.
set local role authenticated;
do $t$ begin
  update public.fuel_card_transactions set machine_id = 'ea200000-0000-4000-9000-000000000003' where odometer = 100900;
end $t$;
reset role;
do $t$ begin
  if (select current_reading from public.machines where id = 'ea200000-0000-4000-9000-000000000002') <> 100400
     or (select current_reading from public.machines where id = 'ea200000-0000-4000-9000-000000000003') <> 100900 then
    raise exception 'the kilometres did not move with the fill';
  end if;
end $t$;
set local role authenticated;
update public.fuel_card_transactions set machine_id = 'ea200000-0000-4000-9000-000000000002' where odometer = 100900;
reset role;
do $t$ begin
  if (select current_reading from public.machines where id = 'ea200000-0000-4000-9000-000000000002') <> 100900 then
    raise exception 'the kilometres did not come back with the fill';
  end if;
end $t$;

-- What the vehicle used, for whoever may see the vehicle.
set local role authenticated;
do $t$ declare v jsonb; r record; begin
  -- The last fill's odometer was never flagged but is absurd: it stays out of the vehicle's meter, and is on the fill.
  update public.fuel_card_transactions set flags = '{odometer_jump}' where odometer = 1019000;
  v := app.machine_fuel_consumption('ea200000-0000-4000-9000-000000000002');
  if (v->>'litres')::numeric <> 45 or (v->>'meter_span')::numeric <> 500 or (v->>'per_100km')::numeric <> 9 then
    raise exception 'fuel use from card fills: %', v;
  end if;
  select count(*) n, sum(litres) l, sum(cost_cents) c, min(place) p, count(meter_reading) m into r
    from public.vehicle_fuel where machine_id = 'ea200000-0000-4000-9000-000000000002' and source = 'card';
  if r.n <> 4 or r.l <> 178 or r.c <> 378000 or r.p <> 'Engen' or r.m <> 2 then raise exception 'the owner reads %', r; end if;
  if exists (select 1 from public.vehicle_fuel where machine_id = 'ea200000-0000-4000-9000-000000000004' and meter_reading is not null) then
    raise exception 'kilometres measured a vehicle that counts hours';
  end if;
  select litres, draws, cost_cents into r from public.assistant_fuel_summary('ea000000-0000-4000-9000-000000000001', date '2026-10-01', date '2026-10-31', 'machine', 'ea200000-0000-4000-9000-000000000002');
  if r.litres <> 178 or r.draws <> 4 or r.cost_cents <> 378000 then raise exception 'the assistant reads %', r; end if;

  -- 20 L nobody read the meter at, between the two that were: 65 L over 500 km, not 45 (src/lib/fuel.test.ts).
  insert into public.fuel_card_transactions (farm_id, statement_id, occurred_at, card_ref, machine_id, litres, amount_cents) values
    ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-07T18:00:00+02', '77', 'ea200000-0000-4000-9000-000000000002', 10, 1),
    ('ea000000-0000-4000-9000-000000000001', 'ea300000-0000-4000-9000-000000000001', '2026-10-08T06:00:00+02', '77', 'ea200000-0000-4000-9000-000000000002', 20, 1);
  v := app.machine_fuel_consumption('ea200000-0000-4000-9000-000000000002');
  if (v->>'litres')::numeric <> 65 or (v->>'per_100km')::numeric <> 13 then raise exception 'fuel without a reading: %', v; end if;
  select interval_litres, meter_span, intervals into r from public.assistant_fuel_consumption('ea000000-0000-4000-9000-000000000001', date '2026-10-01', date '2026-10-31', 'ea200000-0000-4000-9000-000000000002');
  if r.interval_litres <> 65 or r.meter_span <> 500 or r.intervals <> 1 then raise exception 'the assistant sums %', r; end if;
end $t$;
reset role;
delete from public.fuel_card_transactions where amount_cents = 1;

-- Which vehicle a registration and a card were, one answer for each, and only for the business's own.
select pg_temp.as_user('ea100000-0000-4000-9000-000000000001');
set local role authenticated;
do $t$ begin
  if (select string_agg(coalesce(vehicle_ref, 'card ' || card_ref) || ' ' || right(machine_id::text, 1), ', ' order by coalesce(vehicle_ref, card_ref), machine_id) from public.fuel_card_memory('ea000000-0000-4000-9000-000000000001'))
     is distinct from 'card 77 2, card 78 4, ABC123GP 1' then
    raise exception 'remembered: %', (select string_agg(coalesce(vehicle_ref, 'card ' || card_ref) || ' ' || right(machine_id::text, 1), ', ' order by coalesce(vehicle_ref, card_ref), machine_id) from public.fuel_card_memory('ea000000-0000-4000-9000-000000000001'));
  end if;
end $t$;
reset role;

-- A driver sees no card spending, and another business nothing.
select pg_temp.as_user('ea100000-0000-4000-9000-000000000002');
set local role authenticated;
do $t$ begin
  if (select count(*) from public.fuel_card_transactions) <> 0 then raise exception 'a driver can see card spending'; end if;
  -- Their own vehicle's litres, without what was paid or where; nobody else's vehicle.
  if (select count(*) from public.vehicle_fuel) <> 4 or (select sum(litres) from public.vehicle_fuel) <> 178 then
    raise exception 'a driver should see the litres of their own vehicle: %', (select count(*) from public.vehicle_fuel);
  end if;
  if exists (select 1 from public.vehicle_fuel where cost_cents is not null or place is not null) then
    raise exception 'a driver can see what a card bought';
  end if;
end $t$;
reset role;
select pg_temp.as_user('ea100000-0000-4000-9000-000000000003');
set local role authenticated;
do $t$ begin
  if (select count(*) from public.fuel_card_transactions) <> 0 then raise exception 'another business can see these fills'; end if;
  if (select count(*) from public.vehicle_fuel) <> 0 then raise exception 'another business can see this fuel'; end if;
  if exists (select 1 from public.fuel_card_memory('ea000000-0000-4000-9000-000000000001')) then raise exception 'another business can read these cards'; end if;
  begin
    insert into public.fuel_card_statements (farm_id) values ('ea000000-0000-4000-9000-000000000001');
    raise exception 'another business added a statement here';
  exception when insufficient_privilege then null;
  end;
end $t$;
reset role;

-- One odd fill does not hide the next: 100 L after a single hour is flagged, and so is twice the usual after it. The
-- same figures as src/lib/fuel.test.ts.
insert into public.fuel_tanks (id, farm_id, name, capacity_l) values
  ('ea400000-0000-4000-9000-000000000001', 'ea000000-0000-4000-9000-000000000001', 'Main', 5000);
insert into public.machines (id, farm_id, name, type, meter_type) values
  ('ea200000-0000-4000-9000-000000000005', 'ea000000-0000-4000-9000-000000000001', 'Tractor', 'tractor', 'hours');
insert into public.fuel_issues (farm_id, tank_id, machine_id, date, litres, meter_reading)
  select 'ea000000-0000-4000-9000-000000000001', 'ea400000-0000-4000-9000-000000000001', 'ea200000-0000-4000-9000-000000000005', v.d::date, v.l, v.m
    from (values ('2026-10-01', 100, 1000), ('2026-10-04', 120, 1020), ('2026-10-07', 120, 1040), ('2026-10-10', 120, 1060),
                 ('2026-10-10', 100, 1061), ('2026-10-13', 120, 1081), ('2026-10-16', 240, 1101)) as v(d, l, m);
do $t$
declare v text; b numeric;
begin
  perform app.enqueue_fuel_anomalies();
  select string_agg(meter_reading::int::text, ',' order by meter_reading) into v from public.fuel_issues
   where machine_id = 'ea200000-0000-4000-9000-000000000005' and anomaly_notified_at is not null;
  if v is distinct from '1061,1101' then raise exception 'flagged: %', v; end if;
  select distinct (n.payload->>'baseline')::numeric into b from public.notifications n join public.fuel_issues i on i.id::text = n.payload->>'issue_id'
   where n.farm_id = 'ea000000-0000-4000-9000-000000000001' and i.meter_reading = 1101;
  if round(b, 2) is distinct from 7.16 then raise exception 'its usual is said to be %', b; end if;
end $t$;

rollback;
