-- What was paid for diesel is what it cost (20261230100000).
--
-- Petrol and diesel carry no VAT in South Africa. Until 30 December 2026 the fuel forms took the business's VAT rate off
-- what was typed, so a tank of diesel cost 13% less in the app than on the invoice, and the accounting export showed a
-- rate of 15 on it. The rule: what is typed is the cost, at a rate of 0; what was stored the old way gets its VAT back
-- once, through every place the amount is copied to; and a delivery keeps the total that was typed.

\set ON_ERROR_STOP on
set client_min_messages to warning;

begin;

create or replace function _fnv_login(p_user uuid)
returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims',
    pg_catalog.json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function _fnv_login(uuid) to public;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, settings) values
  ('4f000000-0000-4000-8000-000000000001', 'No VAT on diesel', 'professional', 'active', '{"vat_rate_bps": 1500}'::jsonb);
insert into auth.users (id, email) values
  ('4f100000-0000-4000-8000-000000000001', 'fnv.owner@example.test'),
  ('4f100000-0000-4000-8000-000000000002', 'fnv.driver@example.test');
insert into public.users (id, farm_id, role, name, email) values
  ('4f100000-0000-4000-8000-000000000001', '4f000000-0000-4000-8000-000000000001', 'owner', 'Fuel owner', 'fnv.owner@example.test'),
  ('4f100000-0000-4000-8000-000000000002', '4f000000-0000-4000-8000-000000000001', 'operator', 'Fuel driver', 'fnv.driver@example.test');
insert into public.machines (id, farm_id, name, type, meter_type, status) values
  ('4f200000-0000-4000-8000-000000000001', '4f000000-0000-4000-8000-000000000001', 'Diesel tractor', 'tractor', 'hours', 'active');
insert into public.fuel_tanks (id, farm_id, name) values
  ('4f300000-0000-4000-8000-000000000001', '4f000000-0000-4000-8000-000000000001', 'Main tank'),
  ('4f300000-0000-4000-8000-000000000002', '4f000000-0000-4000-8000-000000000001', 'Bowser'),
  ('4f300000-0000-4000-8000-000000000003', '4f000000-0000-4000-8000-000000000001', 'Tank with no deliveries');

create temporary table _fnv (k text primary key, id uuid);
grant all on table _fnv to public;

-- == (a) What is typed is the cost, whatever the business's VAT rate is ============================================
set role authenticated;
do $$
declare v_id uuid;
begin
  perform _fnv_login('4f100000-0000-4000-8000-000000000001');
  v_id := public.record_fuel_issue(p_farm => '4f000000-0000-4000-8000-000000000001', p_tank => '4f300000-0000-4000-8000-000000000003',
    p_machine => '4f200000-0000-4000-8000-000000000001', p_litres => 50, p_cost_incl_cents => 109999);
  insert into _fnv values ('typed today', v_id);
end $$;
reset role;

do $$
declare r record; c record;
begin
  select * into r from public.fuel_issues where id = (select id from _fnv where k = 'typed today');
  if r.cost_cents is distinct from 109999 or r.price_per_l_cents is distinct from 2200 or r.vat_rate_bps is distinct from 0 or r.cost_estimated then
    raise exception 'NO VAT FAIL: a typed cost of 109999 was stored as % (% c/L, rate %)', r.cost_cents, r.price_per_l_cents, r.vat_rate_bps;
  end if;
  select * into c from public.cost_entries where source_type = 'fuel_issue' and source_id = r.id and deleted_at is null;
  if c.amount_cents is distinct from 109999 or c.vat_rate_bps is distinct from 0 then
    raise exception 'NO VAT FAIL: the vehicle''s cost is % at a rate of %', c.amount_cents, c.vat_rate_bps;
  end if;
end $$;

-- == (b) What was stored the old way gets its VAT back, once ========================================================
-- As the app stored them: 1 000 L for R23 000,00 typed, 20 000,00 kept; a move; a draw priced from each tank; a typed
-- draw of R1 150,00 kept as R1 000,00; and one that was taken back.
insert into public.fuel_deliveries (id, farm_id, tank_id, date, litres, price_per_l_cents, vat_rate_bps) values
  ('4f500000-0000-4000-8000-000000000001', '4f000000-0000-4000-8000-000000000001', '4f300000-0000-4000-8000-000000000001', current_date - 20, 1000, 2000, 1500);
insert into public.fuel_transfers (id, farm_id, from_tank_id, to_tank_id, date, litres) values
  ('4f600000-0000-4000-8000-000000000001', '4f000000-0000-4000-8000-000000000001', '4f300000-0000-4000-8000-000000000001', '4f300000-0000-4000-8000-000000000002', current_date - 10, 200);
insert into public.fuel_issues (id, farm_id, tank_id, machine_id, date, litres, cost_cents, price_per_l_cents, vat_rate_bps, deleted_at) values
  ('4f700000-0000-4000-8000-000000000001', '4f000000-0000-4000-8000-000000000001', '4f300000-0000-4000-8000-000000000001', '4f200000-0000-4000-8000-000000000001', current_date - 5, 100, null, null, null, null),
  ('4f700000-0000-4000-8000-000000000002', '4f000000-0000-4000-8000-000000000001', '4f300000-0000-4000-8000-000000000002', '4f200000-0000-4000-8000-000000000001', current_date - 5, 10, null, null, null, null),
  ('4f700000-0000-4000-8000-000000000003', '4f000000-0000-4000-8000-000000000001', '4f300000-0000-4000-8000-000000000001', '4f200000-0000-4000-8000-000000000001', current_date - 4, 50, 100000, 2000, 1500, null),
  ('4f700000-0000-4000-8000-000000000004', '4f000000-0000-4000-8000-000000000001', '4f300000-0000-4000-8000-000000000001', '4f200000-0000-4000-8000-000000000001', current_date - 4, 50, 100000, 2000, 1500, now());

do $$
declare v_rows integer; r record; v_total bigint;
begin
  if (select cost_cents from public.fuel_issues where id = '4f700000-0000-4000-8000-000000000001') is distinct from 200000
     or (select price_per_l_cents from public.fuel_transfers where id = '4f600000-0000-4000-8000-000000000001') is distinct from 2000 then
    raise exception 'NO VAT FAIL: the rows of before are not as they were stored';
  end if;

  v_rows := app.fuel_costs_as_paid();
  if v_rows < 4 then raise exception 'NO VAT FAIL: only % rows were put right', v_rows; end if;

  select * into r from public.fuel_deliveries where id = '4f500000-0000-4000-8000-000000000001';
  if r.cost_cents is distinct from 2300000 or r.price_per_l_cents is distinct from 2300 or r.vat_rate_bps is distinct from 0 then
    raise exception 'NO VAT FAIL: the delivery is % (% c/L, rate %)', r.cost_cents, r.price_per_l_cents, r.vat_rate_bps;
  end if;
  if (select price_per_l_cents from public.fuel_transfers where id = '4f600000-0000-4000-8000-000000000001') is distinct from 2300 then
    raise exception 'NO VAT FAIL: the move kept the old price';
  end if;
  select sum(i.cost_cents) into v_total from public.fuel_issues i
   where i.id in ('4f700000-0000-4000-8000-000000000001', '4f700000-0000-4000-8000-000000000002') and i.cost_estimated and i.vat_rate_bps = 0;
  if v_total is distinct from 230000 + 23000 then raise exception 'NO VAT FAIL: the draws priced from their tanks come to %', v_total; end if;
  if exists (select 1 from public.fuel_issues where id in ('4f700000-0000-4000-8000-000000000003', '4f700000-0000-4000-8000-000000000004')
              and (cost_cents is distinct from 115000 or price_per_l_cents is distinct from 2300 or vat_rate_bps is distinct from 0 or cost_estimated)) then
    raise exception 'NO VAT FAIL: a typed cost did not come back whole';
  end if;

  -- The ledger the reports, the dashboard and the accounting export read.
  select sum(amount_cents) into v_total from public.cost_entries
   where farm_id = '4f000000-0000-4000-8000-000000000001' and type = 'fuel' and deleted_at is null;
  if v_total is distinct from 109999 + 230000 + 23000 + 115000 then raise exception 'NO VAT FAIL: the ledger holds %', v_total; end if;
  if exists (select 1 from public.cost_entries where farm_id = '4f000000-0000-4000-8000-000000000001' and type = 'fuel' and deleted_at is null and vat_rate_bps <> 0) then
    raise exception 'NO VAT FAIL: a fuel cost still carries a VAT rate';
  end if;

  if app.fuel_costs_as_paid() <> 0 then raise exception 'NO VAT FAIL: running it again changed something'; end if;
end $$;

-- == (c) The books: no VAT code on diesel, and the export balances ==================================================
set role authenticated;
do $$
declare v_lines integer;
begin
  perform _fnv_login('4f100000-0000-4000-8000-000000000001');
  select count(*) into v_lines from public.farm_journal('4f000000-0000-4000-8000-000000000001', current_date - 40, current_date)
   where account_key = 'cost_fuel' and vat_code = 'NONE' and vat_rate_bps = 0;
  if v_lines <> 4 then raise exception 'NO VAT FAIL: % fuel lines without VAT in the export, not 4', v_lines; end if;
  if exists (select 1 from public.farm_journal('4f000000-0000-4000-8000-000000000001', current_date - 40, current_date)
              where account_key = 'cost_fuel' and vat_code <> 'NONE') then
    raise exception 'NO VAT FAIL: the export still shows VAT on fuel';
  end if;
end $$;

-- == (d) Who sees what a delivery cost, and who may write it ========================================================
do $$
declare v bigint;
begin
  perform _fnv_login('4f100000-0000-4000-8000-000000000001');
  insert into public.fuel_deliveries (farm_id, tank_id, date, litres, cost_cents, price_per_l_cents, vat_rate_bps, by_user) values
    ('4f000000-0000-4000-8000-000000000001', '4f300000-0000-4000-8000-000000000001', current_date, 9600, 19000000, 1979, 0, '4f100000-0000-4000-8000-000000000001');
  select cost_cents into v from public.fuel_deliveries_visible where farm_id = '4f000000-0000-4000-8000-000000000001' and litres = 9600;
  if v is distinct from 19000000 then raise exception 'NO VAT FAIL: the owner reads % for a delivery of R190 000', v; end if;
  begin
    perform cost_cents from public.fuel_deliveries limit 1;
    raise exception 'NO VAT FAIL: the table itself gives the cost away';
  exception when insufficient_privilege then null;
  end;

  perform _fnv_login('4f100000-0000-4000-8000-000000000002');
  if exists (select 1 from public.fuel_deliveries_visible where cost_cents is not null) then
    raise exception 'NO VAT FAIL: a driver reads what a delivery cost';
  end if;
end $$;
reset role;

do $$
begin
  if has_function_privilege('authenticated', 'app.fuel_costs_as_paid()', 'EXECUTE') or has_function_privilege('anon', 'app.fuel_costs_as_paid()', 'EXECUTE') then
    raise exception 'NO VAT FAIL: anybody can run the repair';
  end if;
  -- Nothing that records fuel reads the business's VAT rate any more.
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname in ('app', 'public')
                and p.proname in ('record_fuel_issue', 'record_public_qr_fuel', 'fuel_issue_price_from_tank', 'fuel_tank_price', 'apply_offline_capture')
                and (p.prosrc like '%farm_vat_rate_bps%' or p.prosrc like '%ex_vat_cents%' or p.prosrc like '%settings ->> ''vat_rate_bps''%')) then
    raise exception 'NO VAT FAIL: a function that records fuel still takes VAT off';
  end if;
end $$;

rollback;
