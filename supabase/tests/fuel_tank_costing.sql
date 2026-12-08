-- Diesel drawn from a farm tank costs what that tank's diesel cost (20261208120000).
--
-- Until 8 December 2026 a draw became a vehicle's fuel cost only if somebody typed a price
-- at the bowser, which nobody does, so vehicles showed R0 of fuel while the farm paid for
-- every delivery. These assertions are the rule: an unpriced draw is priced from the tank's
-- deliveries (litres-weighted, 90 days up to the draw, else the nearest delivery), marked
-- estimated, re-priced when deliveries change, and reaches the vehicle's cost ledger; a
-- typed cost is never touched. A draw's meter reading becomes the machine's reading. And the
-- farm functions decide "today" in South Africa, whatever the session's time zone.

\set ON_ERROR_STOP on
set client_min_messages to warning;

begin;

create or replace function _ftc_login(p_user uuid)
returns void language sql as $$
  select pg_catalog.set_config(
    'request.jwt.claims',
    pg_catalog.json_build_object('sub', p_user, 'role', 'authenticated')::text,
    false
  );
$$;
grant execute on function _ftc_login(uuid) to public;

select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, settings) values
  ('fc000000-0000-4000-9000-000000000001', 'Tank costing farm', 'professional', 'active',
   '{"vat_rate_bps": 1500}'::jsonb);

insert into auth.users (id, email) values
  ('fc100000-0000-4000-9000-000000000001', 'ftc.owner@example.test');
insert into public.users (id, farm_id, role, name, email) values
  ('fc100000-0000-4000-9000-000000000001', 'fc000000-0000-4000-9000-000000000001',
   'owner', 'Tank owner', 'ftc.owner@example.test');

insert into public.machines (id, farm_id, name, type, meter_type, status) values
  ('fc200000-0000-4000-9000-000000000001', 'fc000000-0000-4000-9000-000000000001',
   'Costing tractor', 'tractor', 'hours', 'active'),
  ('fc200000-0000-4000-9000-000000000002', 'fc000000-0000-4000-9000-000000000001',
   'SAST bakkie', 'bakkie', 'km', 'active');

insert into public.fuel_tanks (id, farm_id, name) values
  ('fc300000-0000-4000-9000-000000000001', 'fc000000-0000-4000-9000-000000000001', 'Priced tank'),
  ('fc300000-0000-4000-9000-000000000002', 'fc000000-0000-4000-9000-000000000001', 'Empty-history tank');

-- Two deliveries into the priced tank: 1 000 L at R20,00 a litre 30 days ago and 500 L at
-- R23,00 ten days ago (ex VAT, as the Fuel page stores them).
insert into public.fuel_deliveries (id, farm_id, tank_id, date, litres, price_per_l_cents, vat_rate_bps) values
  ('fc400000-0000-4000-9000-000000000001', 'fc000000-0000-4000-9000-000000000001',
   'fc300000-0000-4000-9000-000000000001', (now() at time zone 'Africa/Johannesburg')::date - 30, 1000, 2000, 1500),
  ('fc400000-0000-4000-9000-000000000002', 'fc000000-0000-4000-9000-000000000001',
   'fc300000-0000-4000-9000-000000000001', (now() at time zone 'Africa/Johannesburg')::date - 10, 500, 2300, 1500);

create temporary table _ftc (k text primary key, id uuid);
grant all on table _ftc to public;

-- == (a) The pieces exist, and a tank id alone never reads a price ============
do $$
begin
  if to_regprocedure('app.fuel_tank_price(uuid,date)') is null then
    raise exception 'TANK COSTING FAIL: app.fuel_tank_price is missing';
  end if;
  if has_function_privilege('authenticated', 'app.fuel_tank_price(uuid,date)', 'EXECUTE')
     or has_function_privilege('anon', 'app.fuel_tank_price(uuid,date)', 'EXECUTE') then
    raise exception 'TANK COSTING FAIL: a signed-in or anonymous caller can read a tank''s price';
  end if;
  if has_function_privilege('anon', 'app.fuel_issue_price_from_tank()', 'EXECUTE')
     or has_function_privilege('anon', 'app.fuel_delivery_reprice_draws()', 'EXECUTE')
     or has_function_privilege('anon', 'app.fuel_issue_meter_reading()', 'EXECUTE') then
    raise exception 'TANK COSTING FAIL: anon can execute a costing trigger function';
  end if;
  if (select attname from pg_attribute
       where attrelid = 'public.fuel_issues_visible'::regclass and attnum > 0 and not attisdropped
       order by attnum desc limit 1) <> 'cost_estimated' then
    raise exception 'TANK COSTING FAIL: the view does not end with cost_estimated';
  end if;
end $$;

set role authenticated;

-- == (b) An unpriced draw is priced from the tank, and reaches the vehicle ======
do $$
declare v_id uuid;
begin
  perform _ftc_login('fc100000-0000-4000-9000-000000000001');
  v_id := public.record_fuel_issue(
    p_farm => 'fc000000-0000-4000-9000-000000000001',
    p_tank => 'fc300000-0000-4000-9000-000000000001',
    p_machine => 'fc200000-0000-4000-9000-000000000001',
    p_date => (now() at time zone 'Africa/Johannesburg')::date,
    p_litres => 100,
    p_meter => 1250
  );
  insert into _ftc values ('estimated', v_id);

  v_id := public.record_fuel_issue(
    p_farm => 'fc000000-0000-4000-9000-000000000001',
    p_tank => 'fc300000-0000-4000-9000-000000000001',
    p_machine => 'fc200000-0000-4000-9000-000000000001',
    p_date => (now() at time zone 'Africa/Johannesburg')::date,
    p_litres => 50,
    p_cost_incl_cents => 115000
  );
  insert into _ftc values ('typed', v_id);

  v_id := public.record_fuel_issue(
    p_farm => 'fc000000-0000-4000-9000-000000000001',
    p_tank => 'fc300000-0000-4000-9000-000000000001',
    p_machine => 'fc200000-0000-4000-9000-000000000001',
    p_date => (now() at time zone 'Africa/Johannesburg')::date - 200,
    p_litres => 10
  );
  insert into _ftc values ('old', v_id);

  v_id := public.record_fuel_issue(
    p_farm => 'fc000000-0000-4000-9000-000000000001',
    p_tank => 'fc300000-0000-4000-9000-000000000002',
    p_machine => 'fc200000-0000-4000-9000-000000000001',
    p_date => (now() at time zone 'Africa/Johannesburg')::date,
    p_litres => 20
  );
  insert into _ftc values ('unpriced', v_id);
end $$;

reset role;

do $$
declare r record; v_ledger bigint;
begin
  -- (1000 x 2000 + 500 x 2300) / 1500 = 2100 c/L; 100 L = R2 100,00 ex VAT.
  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'estimated');
  if r.price_per_l_cents is distinct from 2100 or r.cost_cents is distinct from 210000
     or not r.cost_estimated or r.vat_rate_bps is distinct from 1500 then
    raise exception 'TANK COSTING FAIL: estimated draw is % c/L, % c, estimated %, vat %',
      r.price_per_l_cents, r.cost_cents, r.cost_estimated, r.vat_rate_bps;
  end if;
  select amount_cents into v_ledger from public.cost_entries
   where source_type = 'fuel_issue' and source_id = r.id and deleted_at is null
     and machine_id = 'fc200000-0000-4000-9000-000000000001';
  if v_ledger is distinct from 210000 then
    raise exception 'TANK COSTING FAIL: the vehicle''s cost ledger holds % for the draw', v_ledger;
  end if;

  -- R1 150,00 inclusive at 15% = R1 000,00 ex VAT, typed, so never estimated.
  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'typed');
  if r.cost_cents is distinct from 100000 or r.cost_estimated then
    raise exception 'TANK COSTING FAIL: typed draw is % c, estimated %', r.cost_cents, r.cost_estimated;
  end if;

  -- 200 days ago: no delivery in its window or before it, so the earliest after it (R20,00).
  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'old');
  if r.price_per_l_cents is distinct from 2000 or r.cost_cents is distinct from 20000 or not r.cost_estimated then
    raise exception 'TANK COSTING FAIL: old draw is % c/L, % c', r.price_per_l_cents, r.cost_cents;
  end if;

  -- A tank with no priced delivery: nothing to price from, so nothing is invented.
  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'unpriced');
  if r.cost_cents is not null or r.cost_estimated then
    raise exception 'TANK COSTING FAIL: a draw from an unpriced tank got % c', r.cost_cents;
  end if;
end $$;

-- == (c) A new delivery re-prices the estimates, never a typed cost =============
insert into public.fuel_deliveries (id, farm_id, tank_id, date, litres, price_per_l_cents, vat_rate_bps) values
  ('fc400000-0000-4000-9000-000000000003', 'fc000000-0000-4000-9000-000000000001',
   'fc300000-0000-4000-9000-000000000001', (now() at time zone 'Africa/Johannesburg')::date, 500, 2600, 1500),
  ('fc400000-0000-4000-9000-000000000004', 'fc000000-0000-4000-9000-000000000001',
   'fc300000-0000-4000-9000-000000000002', (now() at time zone 'Africa/Johannesburg')::date, 200, 1900, 1500);

do $$
declare r record; v_ledger bigint;
begin
  -- (2 000 000 + 1 150 000 + 1 300 000) / 2000 = 2225 c/L.
  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'estimated');
  if r.price_per_l_cents is distinct from 2225 or r.cost_cents is distinct from 222500 or not r.cost_estimated then
    raise exception 'TANK COSTING FAIL: after a delivery the estimate is % c/L, % c', r.price_per_l_cents, r.cost_cents;
  end if;
  select amount_cents into v_ledger from public.cost_entries
   where source_type = 'fuel_issue' and source_id = r.id and deleted_at is null;
  if v_ledger is distinct from 222500 then
    raise exception 'TANK COSTING FAIL: the ledger was not re-priced (%)', v_ledger;
  end if;

  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'typed');
  if r.cost_cents is distinct from 100000 or r.cost_estimated then
    raise exception 'TANK COSTING FAIL: a delivery re-priced a typed cost (% c)', r.cost_cents;
  end if;

  -- The unpriced tank now has a price, so its draw is priced.
  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'unpriced');
  if r.cost_cents is distinct from 38000 or not r.cost_estimated then
    raise exception 'TANK COSTING FAIL: the unpriced draw was not priced by the first delivery (% c)', r.cost_cents;
  end if;
end $$;

-- Removing that delivery takes the price away again; a person typing a cost replaces the
-- estimate and it stays theirs.
update public.fuel_deliveries set deleted_at = now()
 where id = 'fc400000-0000-4000-9000-000000000004';
update public.fuel_issues set cost_cents = 50000
 where id = (select id from _ftc where k = 'old');
update public.fuel_deliveries set price_per_l_cents = 1000
 where id = 'fc400000-0000-4000-9000-000000000001';

do $$
declare r record;
begin
  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'unpriced');
  if r.cost_cents is not null or r.cost_estimated then
    raise exception 'TANK COSTING FAIL: a deleted delivery still prices a draw (% c)', r.cost_cents;
  end if;
  select * into r from public.fuel_issues where id = (select id from _ftc where k = 'old');
  if r.cost_cents is distinct from 50000 or r.cost_estimated then
    raise exception 'TANK COSTING FAIL: a typed correction was overwritten (% c, estimated %)', r.cost_cents, r.cost_estimated;
  end if;
end $$;

-- == (d) A draw's meter reading is the machine's reading ========================
do $$
declare v_mr record; v_cur numeric;
begin
  select * into v_mr from public.meter_readings
   where source_fuel_issue_id = (select id from _ftc where k = 'estimated');
  if v_mr.id is null or v_mr.reading is distinct from 1250 or v_mr.deleted_at is not null then
    raise exception 'TANK COSTING FAIL: the draw''s meter reading was not recorded as a reading';
  end if;
  select current_reading into v_cur from public.machines where id = 'fc200000-0000-4000-9000-000000000001';
  if v_cur is distinct from 1250 then
    raise exception 'TANK COSTING FAIL: the machine reads % after a draw at 1250', v_cur;
  end if;
end $$;

set role authenticated;

-- The Fuel page refuses a lower reading, as the Readings page does, and writes nothing.
do $$
declare v_before int; v_after int;
begin
  perform _ftc_login('fc100000-0000-4000-9000-000000000001');
  select count(*) into v_before from public.fuel_issues where farm_id = 'fc000000-0000-4000-9000-000000000001';
  begin
    perform public.record_fuel_issue(
      p_farm => 'fc000000-0000-4000-9000-000000000001',
      p_tank => 'fc300000-0000-4000-9000-000000000001',
      p_machine => 'fc200000-0000-4000-9000-000000000001',
      p_date => (now() at time zone 'Africa/Johannesburg')::date,
      p_litres => 40,
      p_meter => 1200
    );
    raise exception 'TANK COSTING FAIL: a backwards meter on a draw was accepted';
  exception when sqlstate '22023' then
    null;
  end;
  select count(*) into v_after from public.fuel_issues where farm_id = 'fc000000-0000-4000-9000-000000000001';
  if v_after <> v_before then
    raise exception 'TANK COSTING FAIL: the refused draw still wrote a row';
  end if;
end $$;

reset role;

-- A writer that cannot ask (an offline queue, the QR page) keeps the draw and skips only
-- the backwards reading.
insert into public.fuel_issues (id, farm_id, tank_id, machine_id, date, litres, meter_reading)
values ('fc500000-0000-4000-9000-000000000001', 'fc000000-0000-4000-9000-000000000001',
        'fc300000-0000-4000-9000-000000000001', 'fc200000-0000-4000-9000-000000000001',
        (now() at time zone 'Africa/Johannesburg')::date, 30, 1100);

do $$
begin
  if not exists (select 1 from public.fuel_issues where id = 'fc500000-0000-4000-9000-000000000001') then
    raise exception 'TANK COSTING FAIL: the queued draw was lost';
  end if;
  if exists (select 1 from public.meter_readings where source_fuel_issue_id = 'fc500000-0000-4000-9000-000000000001') then
    raise exception 'TANK COSTING FAIL: a backwards reading from a queued draw was recorded';
  end if;
  if (select current_reading from public.machines where id = 'fc200000-0000-4000-9000-000000000001') <> 1250 then
    raise exception 'TANK COSTING FAIL: a queued backwards draw moved the machine''s meter';
  end if;
end $$;

-- Deleting the draw voids its reading, and the machine goes back to what it read before.
update public.fuel_issues set deleted_at = now()
 where id = (select id from _ftc where k = 'estimated');

do $$
declare v_cur numeric;
begin
  if exists (select 1 from public.meter_readings
              where source_fuel_issue_id = (select id from _ftc where k = 'estimated')
                and deleted_at is null) then
    raise exception 'TANK COSTING FAIL: a deleted draw left its reading standing';
  end if;
  select current_reading into v_cur from public.machines where id = 'fc200000-0000-4000-9000-000000000001';
  if v_cur is not null and v_cur = 1250 then
    raise exception 'TANK COSTING FAIL: the machine still reads the deleted draw''s 1250';
  end if;
end $$;

-- == (e) The South African day, whatever the session's time zone ===============
-- Rule: these functions carry the setting (a CREATE OR REPLACE without it drops it).
do $$
declare v_missing text;
begin
  select string_agg(n.nspname || '.' || p.proname, ', ') into v_missing
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.prokind = 'f'
     and (n.nspname::text, p.proname::text) in (
       ('public', 'record_fuel_issue'), ('public', 'record_meter_reading'),
       ('app', 'recalc_machine_service'), ('public', 'record_completed_service'),
       ('public', 'record_meter_replacement'), ('public', 'record_public_qr_fuel'),
       ('public', 'record_public_qr_reading'), ('public', 'apply_assistant_proposal_internal'),
       ('public', 'app_cost_from_fuel_issue'), ('app', 'farm_calendar'),
       ('app', 'expiry_status_of'), ('app', 'enqueue_document_reminders'))
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c
                      where lower(c) = 'timezone=africa/johannesburg');
  if v_missing is not null then
    raise exception 'TANK COSTING FAIL: these decide "today" in UTC again: %', v_missing;
  end if;
end $$;

-- Behaviour: at +14 and at -12 a reading dated today in South Africa is accepted and one
-- dated tomorrow is refused. At any hour, one of the two zones disagrees with SAST about
-- the date, so between them they catch a function deciding the day from the session.
set role authenticated;
do $$
declare
  v_zone text;
  v_today date := (now() at time zone 'Africa/Johannesburg')::date;
  v_n int := 0;
begin
  perform _ftc_login('fc100000-0000-4000-9000-000000000001');
  foreach v_zone in array array['Pacific/Kiritimati', 'Etc/GMT+12'] loop
    perform pg_catalog.set_config('timezone', v_zone, true);
    v_n := v_n + 1;
    perform public.record_meter_reading(
      'fc000000-0000-4000-9000-000000000001', 'fc200000-0000-4000-9000-000000000002',
      100 * v_n, v_today, null);
    begin
      perform public.record_meter_reading(
        'fc000000-0000-4000-9000-000000000001', 'fc200000-0000-4000-9000-000000000002',
        100 * v_n + 50, v_today + 1, null);
      raise exception 'TANK COSTING FAIL: at % a reading dated tomorrow (SAST) was accepted', v_zone;
    exception when sqlstate '22023' then
      null;
    end;
  end loop;
end $$;
reset role;

rollback;
