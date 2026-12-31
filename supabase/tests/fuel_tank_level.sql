-- What is in a tank is counted from the last dip (20261230090000). Prefix 4e. Scoped to this
-- suite's own ids.
--
-- A tank that was not empty when its book began, dips a month apart, a draw nobody wrote down, a
-- day with a dip and draws on both sides of it, and a record typed wrong taken back. created_at is
-- given for every row whose hour matters: everything else in one transaction carries now(). Then the
-- storage logbook, which must end on what the card says.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);
select pg_catalog.set_config('request.headers', '{}', false);

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims',
    case when p is null then '' else json_build_object('sub', p, 'role', 'authenticated')::text end, false);
$$;

-- == Fixtures ======================================================================================
insert into public.farms (id, name, plan, status, billing_period) values
  ('4e000000-0000-4000-8000-000000000001', '4E Farm', 'professional', 'active', 'monthly');
insert into auth.users (id, email)
  select ('4e100000-0000-4000-8000-00000000000' || n)::uuid, '4e.p' || n || '@example.test' from generate_series(1, 2) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('4e100000-0000-4000-8000-000000000001', '4e000000-0000-4000-8000-000000000001', 'owner',    '4E Owner',    '4e.p1@example.test', true),
  ('4e100000-0000-4000-8000-000000000002', '4e000000-0000-4000-8000-000000000001', 'mechanic', '4E Mechanic', '4e.p2@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status) values
  ('4e300000-0000-4000-8000-000000000001', '4e000000-0000-4000-8000-000000000001', '4E tractor', 'tractor', 'hours', 'active');
insert into public.fuel_tanks (id, farm_id, name, capacity_l) values
  ('4e200000-0000-4000-8000-00000000000a', '4e000000-0000-4000-8000-000000000001', '4E A storage', 5000),
  ('4e200000-0000-4000-8000-00000000000b', '4e000000-0000-4000-8000-000000000001', '4E B bowser', 1000),
  ('4e200000-0000-4000-8000-00000000000c', '4e000000-0000-4000-8000-000000000001', '4E C half full at the start', 1000),
  ('4e200000-0000-4000-8000-00000000000d', '4e000000-0000-4000-8000-000000000001', '4E D emptied', 1000),
  ('4e200000-0000-4000-8000-00000000000e', '4e000000-0000-4000-8000-000000000001', '4E E one busy day', 2000);

-- == (a) Two dips a month apart, and what moved since ==============================================
-- 2 400 in the tank on 1 June. 2 900 bought and 500 drawn make 4 800; the stick says 4 400.
insert into public.fuel_dips (id, farm_id, tank_id, dipped_on, litres, created_at) values
  ('4e700000-0000-4000-8000-000000000001', '4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a', '2026-06-01', 2400, '2026-06-01 07:00+02');
insert into public.fuel_deliveries (id, farm_id, tank_id, date, litres, price_per_l_cents, vat_rate_bps) values
  ('4e500000-0000-4000-8000-000000000001', '4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a', '2026-06-02', 2900, 2000, 0);
insert into public.fuel_issues (farm_id, tank_id, machine_id, date, litres) values
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a', null, '2026-06-05', 500);
insert into public.fuel_dips (id, farm_id, tank_id, dipped_on, litres, created_at) values
  ('4e700000-0000-4000-8000-000000000002', '4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a', '2026-06-30', 4400, '2026-06-30 17:00+02');
insert into public.fuel_deliveries (id, farm_id, tank_id, date, litres, price_per_l_cents, vat_rate_bps) values
  ('4e500000-0000-4000-8000-000000000002', '4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a', '2026-07-02', 1000, 2000, 0);
insert into public.fuel_issues (farm_id, tank_id, machine_id, date, litres) values
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a', null, '2026-07-03', 200);
insert into public.fuel_transfers (farm_id, from_tank_id, to_tank_id, date, litres, by_user) values
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a', '4e200000-0000-4000-8000-00000000000b', '2026-07-04', 300, '4e100000-0000-4000-8000-000000000001'),
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000b', '4e200000-0000-4000-8000-00000000000a', '2026-07-05', 50, '4e100000-0000-4000-8000-000000000001');

select pg_temp.as_user('4e100000-0000-4000-8000-000000000001');
set local role authenticated;
do $$
declare r record;
begin
  select * into r from public.fuel_tank_balances('4e000000-0000-4000-8000-000000000001') where tank_id = '4e200000-0000-4000-8000-00000000000a';
  if r.balance_litres <> 4400 + 1000 - 200 - 300 + 50 then
    raise exception '(a) the tank reads % (expected 4 950: the last dip and what moved since)', r.balance_litres;
  end if;
  if r.dipped_on <> '2026-06-30' or r.dip_litres <> 4400 or r.book_at_dip_litres <> 4800 or r.previous_dip_on <> '2026-06-01' then
    raise exception '(a) the last dip is compared wrongly: %', row_to_json(r);
  end if;
  if r.since_bought_litres <> 1000 or r.since_drawn_litres <> 200 or r.since_moved_litres <> -250 then
    raise exception '(a) what moved since the dip: %', row_to_json(r);
  end if;
  -- Of all time, as the build before this one reads them.
  if r.delivered_litres <> 3950 or r.issued_litres <> 1000 then
    raise exception '(a) of all time: %', row_to_json(r);
  end if;
  -- Never measured: from the start.
  select * into r from public.fuel_tank_balances('4e000000-0000-4000-8000-000000000001') where tank_id = '4e200000-0000-4000-8000-00000000000b';
  if r.balance_litres <> 250 or r.since_moved_litres <> 250 or r.dipped_on is not null or r.book_at_dip_litres is not null or r.previous_dip_on is not null then
    raise exception '(a) the bowser nobody measured: %', row_to_json(r);
  end if;
end $$;
reset role;
do $$
declare f public.record_flags;
begin
  select * into f from public.record_flags where kind = 'dip_variance' and entity_id = '4e700000-0000-4000-8000-000000000002';
  if f.id is null or (f.detail->>'off')::numeric <> -400 or (f.detail->>'book')::numeric <> 4800 then
    raise exception '(a) 400 litres gone between two dips: %', row_to_json(f);
  end if;
  if app.tank_book_litres('4e200000-0000-4000-8000-00000000000a') <> 4950 then
    raise exception '(a) the checks read % where the card reads 4 950', app.tank_book_litres('4e200000-0000-4000-8000-00000000000a');
  end if;
end $$;

-- == (b) The first dip ===============================================================================
-- More than was ever written in is what was in the tank already; less is diesel that is gone.
insert into public.fuel_deliveries (farm_id, tank_id, date, litres) values
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000c', '2026-06-01', 100),
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000d', '2026-06-01', 900);
insert into public.fuel_dips (id, farm_id, tank_id, dipped_on, litres) values
  ('4e700000-0000-4000-8000-000000000003', '4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000c', '2026-06-10', 800),
  ('4e700000-0000-4000-8000-000000000004', '4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000d', '2026-06-10', 300);
do $$
begin
  if exists (select 1 from public.record_flags where entity_id = '4e700000-0000-4000-8000-000000000003') then
    raise exception '(b) the first dip of a tank that was half full at the start was flagged';
  end if;
  if not exists (select 1 from public.record_flags where entity_id = '4e700000-0000-4000-8000-000000000004' and (detail->>'off')::numeric = -600) then
    raise exception '(b) 600 litres missing at the first dip was not flagged';
  end if;
  if app.tank_book_litres('4e200000-0000-4000-8000-00000000000c') <> 800 then
    raise exception '(b) the count does not start from the first dip';
  end if;
end $$;

-- == (c) The day of a dip ============================================================================
-- 1 000 litres at eight; 100 drawn at seven is in that already, 200 drawn at ten is not, and 50
-- entered the next morning for that day is taken as before it.
insert into public.fuel_dips (id, farm_id, tank_id, dipped_on, litres, created_at) values
  ('4e700000-0000-4000-8000-000000000005', '4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000e', '2026-06-10', 1000, '2026-06-10 08:00+02');
insert into public.fuel_issues (farm_id, tank_id, machine_id, date, litres, created_at) values
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000e', null, '2026-06-10', 100, '2026-06-10 07:00+02'),
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000e', null, '2026-06-10', 200, '2026-06-10 10:00+02'),
  ('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000e', null, '2026-06-10', 50,  '2026-06-11 08:30+02');
do $$
begin
  if app.tank_book_litres('4e200000-0000-4000-8000-00000000000e') <> 800 then
    raise exception '(c) the tank reads % after a dip at eight (expected 800)', app.tank_book_litres('4e200000-0000-4000-8000-00000000000e');
  end if;
end $$;
-- Measured again at five: compared with the morning's dip less the 200.
insert into public.fuel_dips (id, farm_id, tank_id, dipped_on, litres, created_at) values
  ('4e700000-0000-4000-8000-000000000006', '4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000e', '2026-06-10', 790, '2026-06-10 17:00+02');
select pg_temp.as_user('4e100000-0000-4000-8000-000000000001');
set local role authenticated;
do $$
declare r record;
begin
  select * into r from public.fuel_tank_balances('4e000000-0000-4000-8000-000000000001') where tank_id = '4e200000-0000-4000-8000-00000000000e';
  if r.dip_litres <> 790 or r.book_at_dip_litres <> 800 or r.balance_litres <> 790 or r.previous_dip_on <> '2026-06-10' then
    raise exception '(c) two dips in a day: %', row_to_json(r);
  end if;
end $$;

-- == (d) The storage logbook reads the same count ====================================================
create or replace function pg_temp.ledger_ends_on_the_card(p_label text) returns void language plpgsql as $$
declare r record;
begin
  for r in select b.tank_id, b.balance_litres,
                  (select (array_agg(l.closing_litres order by l.ord desc))[1]
                     from (select x.*, x.line_no as ord from public.fuel_tank_ledger('4e000000-0000-4000-8000-000000000001') x) l
                    where l.tank_id = b.tank_id) as closing
             from public.fuel_tank_balances('4e000000-0000-4000-8000-000000000001') b loop
    if coalesce(r.closing, 0) <> r.balance_litres then
      raise exception '% the logbook of % ends on % where its card says %', p_label, r.tank_id, r.closing, r.balance_litres;
    end if;
  end loop;
end $$;
do $$
declare v text;
begin
  perform pg_temp.ledger_ends_on_the_card('(d)');
  -- Line by line: each opens on what the one before closed on, a dip closes on what it found.
  select string_agg(l.kind || ' ' || l.litres::int || ': ' || l.opening_litres::int || ' > ' || l.closing_litres::int, ' | ')
    into v from public.fuel_tank_ledger('4e000000-0000-4000-8000-000000000001', null, '2026-07-31') l
   where l.tank_id = '4e200000-0000-4000-8000-00000000000a';
  if v <> 'measured 2400: 0 > 2400 | bought 2900: 2400 > 5300 | drawn -500: 5300 > 4800 | measured 4400: 4800 > 4400 | bought 1000: 4400 > 5400'
       || ' | drawn -200: 5400 > 5200 | moved -300: 5200 > 4900 | moved 50: 4900 > 4950' then
    raise exception '(d) tank A: %', v;
  end if;
  -- One month of it starts on what was in the tank then; the bowser's move in names the other tank.
  select string_agg(l.kind || ' ' || coalesce(l.litres, 0)::int || ' > ' || l.closing_litres::int, ' | ')
    into v from public.fuel_tank_ledger('4e000000-0000-4000-8000-000000000001', '2026-07-01', '2026-07-03') l
   where l.tank_id = '4e200000-0000-4000-8000-00000000000a';
  if v <> 'opening 0 > 4400 | bought 1000 > 5400 | drawn -200 > 5200' then
    raise exception '(d) tank A, the first days of July: %', v;
  end if;
  if not exists (select 1 from public.fuel_tank_ledger('4e000000-0000-4000-8000-000000000001', '2026-07-01', '2026-07-31')
                  where tank_id = '4e200000-0000-4000-8000-00000000000b' and kind = 'moved' and litres = 300
                    and other_tank_id = '4e200000-0000-4000-8000-00000000000a') then
    raise exception '(d) the bowser did not receive the move';
  end if;
  -- The busy day: what was drawn before each dip, then the dip.
  select string_agg(l.kind || ' ' || l.litres::int || ' > ' || l.closing_litres::int, ' | ')
    into v from public.fuel_tank_ledger('4e000000-0000-4000-8000-000000000001') l
   where l.tank_id = '4e200000-0000-4000-8000-00000000000e';
  if v <> 'drawn -100 > -100 | drawn -50 > -150 | measured 1000 > 1000 | drawn -200 > 800 | measured 790 > 790' then
    raise exception '(d) the day with two dips: %', v;
  end if;
end $$;
select pg_temp.as_user('4e1000ff-0000-4000-8000-000000000001');
do $$
begin
  if exists (select 1 from public.fuel_tank_ledger('4e000000-0000-4000-8000-000000000001')) then
    raise exception '(d) somebody who is not on the farm read its logbook';
  end if;
end $$;
select pg_temp.as_user('4e100000-0000-4000-8000-000000000001');

-- == (e) Typed wrong, taken back =====================================================================
-- The same fill saved twice, then the second taken back: its cost, its reading and its line in the
-- driver's log go with it, and the question about it is answered.
select public.record_fuel_issue('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a',
  '4e300000-0000-4000-8000-000000000001', '2026-07-06', 60, 1210, 138000, null, null);
select public.record_fuel_issue('4e000000-0000-4000-8000-000000000001', '4e200000-0000-4000-8000-00000000000a',
  '4e300000-0000-4000-8000-000000000001', '2026-07-06', 61, 1212, 138000, null, null);
reset role;
do $$
begin
  if app.tank_book_litres('4e200000-0000-4000-8000-00000000000a') <> 4950 - 121 then
    raise exception '(e) two draws did not leave the tank';
  end if;
  if not exists (select 1 from public.record_flags f join public.fuel_issues i on i.id = f.entity_id
                  where f.kind = 'possible_duplicate' and f.status = 'open' and i.machine_id = '4e300000-0000-4000-8000-000000000001') then
    raise exception '(e) the second fill was not asked about';
  end if;
end $$;
-- A mechanic may record a draw but not take one back.
select pg_temp.as_user('4e100000-0000-4000-8000-000000000002');
set local role authenticated;
update public.fuel_issues set deleted_at = now(), deleted_by = '4e100000-0000-4000-8000-000000000002'
 where machine_id = '4e300000-0000-4000-8000-000000000001' and litres = 61;
reset role;
do $$
begin
  if exists (select 1 from public.fuel_issues where machine_id = '4e300000-0000-4000-8000-000000000001' and deleted_at is not null) then
    raise exception '(e) a mechanic took a draw back';
  end if;
end $$;
select pg_temp.as_user('4e100000-0000-4000-8000-000000000001');
set local role authenticated;
update public.fuel_issues set deleted_at = '2026-01-01', deleted_by = '4e100000-0000-4000-8000-000000000001'
 where machine_id = '4e300000-0000-4000-8000-000000000001' and litres = 61;
reset role;
do $$
declare v uuid := (select id from public.fuel_issues where machine_id = '4e300000-0000-4000-8000-000000000001' and litres = 61);
begin
  if not exists (select 1 from public.fuel_issues where id = v and deleted_at = now() and deleted_by = '4e100000-0000-4000-8000-000000000001') then
    raise exception '(e) the owner could not take the draw back';
  end if;
  if app.tank_book_litres('4e200000-0000-4000-8000-00000000000a') <> 4950 - 60 then
    raise exception '(e) the litres did not come back: %', app.tank_book_litres('4e200000-0000-4000-8000-00000000000a');
  end if;
  if exists (select 1 from public.cost_entries where source_type = 'fuel_issue' and source_id = v and deleted_at is null) then
    raise exception '(e) its cost stayed';
  end if;
  if exists (select 1 from public.meter_readings where source_fuel_issue_id = v and deleted_at is null) then
    raise exception '(e) its reading stayed';
  end if;
  if (select count(*) from public.usage_logs where machine_id = '4e300000-0000-4000-8000-000000000001' and deleted_at is null) <> 1
     or not exists (select 1 from public.usage_logs where machine_id = '4e300000-0000-4000-8000-000000000001' and meter_reading = 1210 and deleted_at is null) then
    raise exception '(e) the driver''s log does not hold the one draw that stands';
  end if;
  if exists (select 1 from public.record_flags where (entity_id = v or other_id = v) and status = 'open') then
    raise exception '(e) the question about it is still open';
  end if;
end $$;
-- A delivery, and the dip the count runs from: it runs from the one before again.
select pg_temp.as_user('4e100000-0000-4000-8000-000000000001');
set local role authenticated;
update public.fuel_deliveries set deleted_at = now(), deleted_by = '4e100000-0000-4000-8000-000000000001' where id = '4e500000-0000-4000-8000-000000000002';
update public.fuel_dips set deleted_at = now(), deleted_by = '4e100000-0000-4000-8000-000000000001' where id = '4e700000-0000-4000-8000-000000000002';
do $$
declare r record;
begin
  select * into r from public.fuel_tank_balances('4e000000-0000-4000-8000-000000000001') where tank_id = '4e200000-0000-4000-8000-00000000000a';
  if r.balance_litres <> 2400 + 2900 - 500 - 200 - 300 + 50 - 60 or r.dipped_on <> '2026-06-01' then
    raise exception '(e) after taking back a delivery and a dip: %', row_to_json(r);
  end if;
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.record_flags where entity_id = '4e700000-0000-4000-8000-000000000002' and status = 'open') then
    raise exception '(e) the question about the dip that was taken back is still open';
  end if;
end $$;

-- == (f) A tank no longer used =======================================================================
select pg_temp.as_user('4e100000-0000-4000-8000-000000000002');
set local role authenticated;
update public.fuel_tanks set deleted_at = now(), deleted_by = '4e100000-0000-4000-8000-000000000002' where id = '4e200000-0000-4000-8000-00000000000d';
reset role;
do $$
begin
  if (select deleted_at from public.fuel_tanks where id = '4e200000-0000-4000-8000-00000000000d') is not null then
    raise exception '(f) a mechanic took a tank off the list';
  end if;
end $$;
select pg_temp.as_user('4e100000-0000-4000-8000-000000000001');
set local role authenticated;
update public.fuel_tanks set name = '4E D corrected', capacity_l = 1200 where id = '4e200000-0000-4000-8000-00000000000d';
update public.fuel_tanks set deleted_at = now(), deleted_by = '4e100000-0000-4000-8000-000000000001' where id = '4e200000-0000-4000-8000-00000000000d';
do $$
begin
  if exists (select 1 from public.fuel_tank_balances('4e000000-0000-4000-8000-000000000001') where tank_id = '4e200000-0000-4000-8000-00000000000d') then
    raise exception '(f) the tank still has a card';
  end if;
  -- Its own months stay in the logbook, under the name it had; a later month does not name it.
  if (select count(*) from public.fuel_tank_ledger('4e000000-0000-4000-8000-000000000001', '2026-06-01', '2026-06-30')
       where tank_id = '4e200000-0000-4000-8000-00000000000d' and tank_name = '4E D corrected') <> 3 then
    raise exception '(f) the logbook lost the months of a tank that was taken off the list';
  end if;
  if exists (select 1 from public.fuel_tank_ledger('4e000000-0000-4000-8000-000000000001', '2026-07-01', '2026-07-31')
              where tank_id = '4e200000-0000-4000-8000-00000000000d') then
    raise exception '(f) a month after it still opens with the tank';
  end if;
  perform pg_temp.ledger_ends_on_the_card('(f)');
end $$;
reset role;
rollback;
