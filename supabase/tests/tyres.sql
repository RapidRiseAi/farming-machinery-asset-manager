-- Tyres: a rotation keeps one life, and hours are never added to kilometres.
--
-- The number this feature exists to produce is cost per hour or per kilometre, and there
-- are exactly two ways to get it wrong that a farm would never catch. Losing the history
-- on a rotation makes every rotated tyre look cheap; adding an hours span to a km span
-- produces a figure that reads like an answer and is not one. Both are asserted here.

\set ON_ERROR_STOP on
set client_min_messages to warning;

begin;

create or replace function _ty_login(p_user uuid)
returns void
language sql
as $$
  select pg_catalog.set_config(
    'request.jwt.claims',
    pg_catalog.json_build_object('sub', p_user, 'role', 'authenticated')::text,
    false
  );
$$;
grant execute on function _ty_login(uuid) to public;

select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status) values
  ('da000000-0000-4000-8000-000000000001', 'Tyre Farm', 'complete', 'active'),
  ('da000000-0000-4000-8000-000000000002', 'Other Tyre Farm', 'complete', 'active');

insert into auth.users (id, email) values
  ('da100000-0000-4000-8000-000000000001', 'tyre-owner@example.test'),
  ('da100000-0000-4000-8000-000000000002', 'tyre-operator@example.test'),
  ('da100000-0000-4000-8000-000000000003', 'tyre-neighbour@example.test');

insert into public.users (id, farm_id, role, name, email) values
  ('da100000-0000-4000-8000-000000000001', 'da000000-0000-4000-8000-000000000001',
   'owner', 'Tyre Owner', 'tyre-owner@example.test'),
  ('da100000-0000-4000-8000-000000000002', 'da000000-0000-4000-8000-000000000001',
   'operator', 'Tyre Operator', 'tyre-operator@example.test'),
  ('da100000-0000-4000-8000-000000000003', 'da000000-0000-4000-8000-000000000002',
   'owner', 'Neighbour', 'tyre-neighbour@example.test');

insert into public.machines
  (id, farm_id, name, type, meter_type, status, current_reading, assigned_operator_id) values
  ('da200000-0000-4000-8000-000000000001', 'da000000-0000-4000-8000-000000000001',
   'Hours tractor', 'tractor', 'hours', 'active', 3000, 'da100000-0000-4000-8000-000000000002'),
  ('da200000-0000-4000-8000-000000000002', 'da000000-0000-4000-8000-000000000001',
   'Second tractor', 'tractor', 'hours', 'active', 5000, null),
  ('da200000-0000-4000-8000-000000000003', 'da000000-0000-4000-8000-000000000001',
   'Km truck', 'truck', 'km', 'active', 200000, null),
  ('da200000-0000-4000-8000-000000000009', 'da000000-0000-4000-8000-000000000002',
   'Their truck', 'truck', 'km', 'active', 100000, null);

-- R6 000 tyre, 20mm of tread new.
insert into public.tyres
  (id, farm_id, brand, pattern, size, serial_no, purchase_date, purchase_cost_cents, new_tread_mm) values
  ('da300000-0000-4000-8000-000000000001', 'da000000-0000-4000-8000-000000000001',
   'Michelin', 'XM108', '520/85R42', 'SN-1', date '2025-01-01', 600000, 20),
  ('da300000-0000-4000-8000-000000000002', 'da000000-0000-4000-8000-000000000001',
   'Firestone', 'Performer', '520/85R42', 'SN-2', date '2025-01-01', 400000, 18),
  -- The one that will run on two different meter types.
  ('da300000-0000-4000-8000-000000000003', 'da000000-0000-4000-8000-000000000001',
   'Mixed', 'Mixed', '385/65R22.5', 'SN-3', date '2025-01-01', 500000, 16);

-- == (a) A rotation keeps one life ===========================================
-- What the first tractor showed the day before the tyre moved to the second one.
insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source) values
  ('da000000-0000-4000-8000-000000000001', 'da200000-0000-4000-8000-000000000001', 1750, date '2025-07-31', 'app');
set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000001');
do $$
declare r record; n integer;
begin
  -- Fitted at 1 000 hours on the first tractor.
  perform public.fit_tyre('da300000-0000-4000-8000-000000000001',
    'da200000-0000-4000-8000-000000000001', 'drive', 'LR', date '2025-02-01', 1000);
  -- Moved to the second tractor, which shows 1 800: that number is the second tractor's (20261230110000). The first one
  -- last showed 1 750, so the tyre ran 750 hours there.
  perform public.fit_tyre('da300000-0000-4000-8000-000000000001',
    'da200000-0000-4000-8000-000000000002', 'drive', 'RR', date '2025-08-01', 1800);

  -- Two fitments, one of them closed by the rotation.
  select count(*) into n from public.tyre_fitments
   where tyre_id = 'da300000-0000-4000-8000-000000000001';
  if n <> 2 then
    raise exception 'TYRE FAIL [a]: a rotation produced % fitment rows, expected 2', n;
  end if;
  select count(*) into n from public.tyre_fitments
   where tyre_id = 'da300000-0000-4000-8000-000000000001' and removed_on is null;
  if n <> 1 then
    raise exception 'TYRE FAIL [a]: % fitments are open at once', n;
  end if;

  -- The second tractor reads 5 000, so the open span is 5 000 - 1 800 = 3 200, plus the
  -- 750 from the first machine: 3 950 hours on one tyre, across a rotation.
  select * into r from public.tyre_life('da000000-0000-4000-8000-000000000001')
   where tyre_id = 'da300000-0000-4000-8000-000000000001';
  if r.units_run <> 3950 then
    raise exception 'TYRE FAIL [a]: the rotated tyre shows % units, expected 3950 across both machines',
      r.units_run;
  end if;
  -- R6 000 over 3 950 hours is 151,9c an hour. Losing the first span would say 187,5c and a
  -- farm would never know the difference.
  if r.cost_per_unit_cents <> 151.90 then
    raise exception 'TYRE FAIL [a]: cost per hour came out at %, expected 151,90', r.cost_per_unit_cents;
  end if;
  -- And it reports where the tyre is NOW.
  if r.machine_name <> 'Second tractor' or r.position_label <> 'RR' then
    raise exception 'TYRE FAIL [a]: the tyre is reported on % at %', r.machine_name, r.position_label;
  end if;
end $$;
reset role;

-- == (b) Hours are never added to kilometres =================================
set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000001');
do $$
declare r record;
begin
  perform public.fit_tyre('da300000-0000-4000-8000-000000000003',
    'da200000-0000-4000-8000-000000000001', 'drive', 'LF', date '2025-02-01', 1000);
  perform public.remove_tyre('da300000-0000-4000-8000-000000000003', 'swapped',
    date '2025-06-01', 1500);
  -- Now onto a kilometre machine.
  perform public.fit_tyre('da300000-0000-4000-8000-000000000003',
    'da200000-0000-4000-8000-000000000003', 'drive', 'RF', date '2025-07-01', 150000);

  select * into r from public.tyre_life('da000000-0000-4000-8000-000000000001')
   where tyre_id = 'da300000-0000-4000-8000-000000000003';
  -- 500 hours plus 50 000 km is not 50 500 of anything.
  if r.cost_per_unit_cents is not null then
    raise exception 'TYRE FAIL [b]: a tyre run on hours AND km was given a rate of %',
      r.cost_per_unit_cents;
  end if;
  if r.meter_type is not null then
    raise exception 'TYRE FAIL [b]: a mixed-unit tyre reports a unit of %', r.meter_type;
  end if;
end $$;
reset role;

-- == (c) One tyre is in one place ============================================
do $$
declare v_failed boolean := false;
begin
  begin
    insert into public.tyre_fitments (farm_id, tyre_id, machine_id, axle, fitted_on)
    values ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000001',
            'da200000-0000-4000-8000-000000000001', 'drive', current_date);
  exception when unique_violation then v_failed := true;
  end;
  if not v_failed then
    raise exception 'TYRE FAIL [c]: one tyre was fitted in two places at once';
  end if;
end $$;

-- == (d) A life cannot run backwards =========================================
do $$
declare v_failed boolean;
begin
  v_failed := false;
  begin
    insert into public.tyre_fitments
      (farm_id, tyre_id, machine_id, axle, fitted_on, fitted_reading, removed_on, removed_reading)
    values ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000002',
            'da200000-0000-4000-8000-000000000001', 'drive',
            date '2025-02-01', 2000, date '2025-01-01', 2500);
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then
    raise exception 'TYRE FAIL [d]: a tyre came off before it went on';
  end if;

  v_failed := false;
  begin
    insert into public.tyre_fitments
      (farm_id, tyre_id, machine_id, axle, fitted_on, fitted_reading, removed_on, removed_reading)
    values ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000002',
            'da200000-0000-4000-8000-000000000001', 'drive',
            date '2025-02-01', 2000, date '2025-06-01', 1500);
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then
    raise exception 'TYRE FAIL [d]: the meter ran backwards while the tyre was fitted';
  end if;

  -- Tread is millimetres, not a percentage and not a typo.
  v_failed := false;
  begin
    insert into public.tyre_checks (farm_id, tyre_id, tread_mm)
    values ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000002', 140);
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then
    raise exception 'TYRE FAIL [d]: a 140mm tread reading was accepted';
  end if;
end $$;

-- == (e) The latest check is the one that shows ==============================
insert into public.tyre_checks (farm_id, tyre_id, checked_on, tread_mm, reading, pressure_kpa) values
  ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000001',
   date '2025-03-01', 18, 1200, 210),
  ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000001',
   date '2026-01-01', 9, 3500, 180),
  -- Out of order on purpose: the newest by DATE wins, not the newest row.
  ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000001',
   date '2025-09-01', 13, 2200, 195);

set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000001');
do $$
declare r record;
begin
  select * into r from public.tyre_life('da000000-0000-4000-8000-000000000001')
   where tyre_id = 'da300000-0000-4000-8000-000000000001';
  if r.latest_tread_mm <> 9 or r.latest_checked_on <> date '2026-01-01' then
    raise exception 'TYRE FAIL [e]: the latest tread reads % from %',
      r.latest_tread_mm, r.latest_checked_on;
  end if;
  -- And the pressure recorded with that same check (20261013120000), not another one's.
  if r.latest_pressure_kpa is distinct from 180 then
    raise exception 'TYRE FAIL [e]: the latest pressure reads %, expected the 180 kPa of the latest check',
      r.latest_pressure_kpa;
  end if;
  -- The baseline comes along, because 9mm means nothing without the 20 it started at.
  if r.new_tread_mm <> 20 then
    raise exception 'TYRE FAIL [e]: the new tread is % and a reading has nothing to measure against',
      r.new_tread_mm;
  end if;
end $$;
reset role;

-- == (f) Removing and scrapping ==============================================
set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000001');
do $$
declare s tyre_status; v_failed boolean := false;
begin
  perform public.remove_tyre('da300000-0000-4000-8000-000000000001', 'worn out',
    date '2026-02-01', 5000, true);
  select status into s from public.tyres where id = 'da300000-0000-4000-8000-000000000001';
  if s <> 'scrapped' then
    raise exception 'TYRE FAIL [f]: a scrapped tyre is marked %', s;
  end if;

  -- Taking off a tyre that is not on anything is a mistake worth a sentence.
  begin
    perform public.remove_tyre('da300000-0000-4000-8000-000000000002', 'nothing to remove');
  exception when others then v_failed := true;
  end;
  if not v_failed then
    raise exception 'TYRE FAIL [f]: removing an unfitted tyre was accepted silently';
  end if;
end $$;
reset role;

-- == (g) Who sees what =======================================================
set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000002');
do $$
begin
  -- An operator sees fitments on their own machine.
  if not exists (select 1 from public.tyre_fitments
                  where machine_id = 'da200000-0000-4000-8000-000000000001') then
    raise exception 'TYRE FAIL [g]: an operator cannot see tyres on their own machine';
  end if;
  -- And not on machines that are not theirs.
  if exists (select 1 from public.tyre_fitments
              where machine_id = 'da200000-0000-4000-8000-000000000002') then
    raise exception 'TYRE FAIL [g]: an operator sees fitments on a machine that is not theirs';
  end if;
end $$;
reset role;

set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000003');
do $$
declare n integer;
begin
  select count(*) into n from public.tyres;
  if n <> 0 then
    raise exception 'TYRE FAIL [g]: a neighbouring farm sees % tyres', n;
  end if;
  select count(*) into n from public.tyre_life('da000000-0000-4000-8000-000000000001');
  if n <> 0 then
    raise exception 'TYRE FAIL [g]: a neighbouring farm read % rows of this farm''s tyre costs', n;
  end if;
end $$;
reset role;

-- == (h) A spare does not run; a tyre taken off without a reading stops; a replaced meter is not the end ==========
insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source) values
  ('da000000-0000-4000-8000-000000000001', 'da200000-0000-4000-8000-000000000003', 200500, date '2026-01-10', 'app');
insert into public.tyres (id, farm_id, brand, purchase_cost_cents, new_tread_mm) values
  ('da300000-0000-4000-8000-000000000011', 'da000000-0000-4000-8000-000000000001', 'Spare', 300000, 16),
  ('da300000-0000-4000-8000-000000000012', 'da000000-0000-4000-8000-000000000001', 'No reading', 300000, 16),
  ('da300000-0000-4000-8000-000000000013', 'da000000-0000-4000-8000-000000000001', 'New meter', 300000, 16),
  ('da300000-0000-4000-8000-000000000014', 'da000000-0000-4000-8000-000000000001', 'After the new meter', 300000, 16),
  ('da300000-0000-4000-8000-000000000015', 'da000000-0000-4000-8000-000000000001', 'Written down wrong', 300000, 16);
insert into public.tyre_fitments (farm_id, tyre_id, machine_id, axle, position_label, fitted_on, fitted_reading, removed_on, removal_reason, created_at) values
  ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000011', 'da200000-0000-4000-8000-000000000003', 'spare', 'Spare', date '2025-07-01', 150000, null, null, timestamptz '2025-07-01 08:00+02'),
  -- Off on 15 January 2026 with no number: the truck showed 200 500 by then. What it did afterwards is not this tyre's.
  ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000012', 'da200000-0000-4000-8000-000000000003', 'steer', 'LF', date '2025-07-01', 150000, date '2026-01-15', 'worn', timestamptz '2025-07-01 08:00+02'),
  ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000013', 'da200000-0000-4000-8000-000000000002', 'drive', 'LR', date '2025-11-01', 4000, null, null, timestamptz '2025-11-01 08:00+02'),
  -- Fitted the day the meter was replaced, after it: at the new meter's own 10 hours.
  ('da000000-0000-4000-8000-000000000001', 'da300000-0000-4000-8000-000000000014', 'da200000-0000-4000-8000-000000000002', 'drive', 'RF', date '2026-02-01', 10, null, null, timestamptz '2026-02-01 15:00+02');
insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source) values
  ('da000000-0000-4000-8000-000000000001', 'da200000-0000-4000-8000-000000000003', 210000, date '2026-03-01', 'app');
-- The second tractor's meter is replaced at 5 000 hours by one that starts at 10, and has run to 60 since.
insert into public.meter_replacements (farm_id, machine_id, replaced_on, previous_reading, new_reading, created_at) values
  ('da000000-0000-4000-8000-000000000001', 'da200000-0000-4000-8000-000000000002', date '2026-02-01', 5000, 10, timestamptz '2026-02-01 10:00+02');
insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source) values
  ('da000000-0000-4000-8000-000000000001', 'da200000-0000-4000-8000-000000000002', 60, date '2026-02-20', 'app');

create function public._ty_runs(p_tyre integer) returns text language sql stable set search_path = public, pg_temp as $$
  select coalesce(units_run::int::text, 'nothing') || ' ' || coalesce(meter_type, '-') || ' at ' || coalesce(cost_per_unit_cents::text, '-')
    from public.tyre_life('da000000-0000-4000-8000-000000000001')
   where tyre_id = ('da300000-0000-4000-8000-0000000000' || p_tyre)::uuid;
$$;
grant execute on function public._ty_runs(integer) to authenticated;

set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000001');
do $$
declare v text; v_failed boolean := false;
begin
  v := public._ty_runs(11);
  if v <> 'nothing - at -' then raise exception 'TYRE FAIL [h]: a spare ran %', v; end if;
  v := public._ty_runs(12);
  if v <> '50500 km at 5.94' then raise exception 'TYRE FAIL [h]: a tyre taken off without a reading ran %', v; end if;
  -- 4 000 to 5 000 on the old meter, 10 to 60 on the new one.
  v := public._ty_runs(13);
  if v <> '1050 hours at 285.71' then raise exception 'TYRE FAIL [h]: over a replaced meter the tyre ran %', v; end if;
  v := public._ty_runs(14);
  if v <> '50 hours at 6000.00' then raise exception 'TYRE FAIL [h]: fitted after the meter was replaced it ran %', v; end if;

  -- It comes off at the new meter's number, lower than the one it went on at.
  perform public.remove_tyre('da300000-0000-4000-8000-000000000013', 'worn', date '2026-02-20', 60);
  v := public._ty_runs(13);
  if v <> '1050 hours at 285.71' then raise exception 'TYRE FAIL [h]: taken off after the new meter it ran %', v; end if;
  -- Without a new meter that is a typing mistake, and it is refused.
  begin
    update public.tyre_fitments set removed_reading = 149000 where tyre_id = 'da300000-0000-4000-8000-000000000011';
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception 'TYRE FAIL [h]: a tyre came off at less than it went on at'; end if;

  -- One written down wrong is removed, and is gone from the list.
  update public.tyres set deleted_at = now() where id = 'da300000-0000-4000-8000-000000000015';
  if exists (select 1 from public.tyre_life('da000000-0000-4000-8000-000000000001') where tyre_id = 'da300000-0000-4000-8000-000000000015') then
    raise exception 'TYRE FAIL [h]: a removed tyre is still on the list';
  end if;
end $$;
reset role;
do $$
begin
  if (select deleted_by from public.tyres where id = 'da300000-0000-4000-8000-000000000015') is distinct from 'da100000-0000-4000-8000-000000000001'::uuid then
    raise exception 'TYRE FAIL [h]: who removed the tyre is not kept';
  end if;
end $$;

-- == (j) A set in one go, a pressure on its own, a measurement taken back =====
set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000001');
do $$
declare n integer; v text; v_failed boolean := false; v_tyre uuid;
begin
  n := public.put_tyres('da000000-0000-4000-8000-000000000001',
    '{"brand":"Set","size":"265/65R17","new_tread_mm":12,"purchase_cost_cents":250000,"purchase_date":"2026-01-05"}', 1,
    'da200000-0000-4000-8000-000000000003', '[{"axle":"steer","position":"Left front"},{"axle":"drive","position":"Left rear"}]', date '2026-01-05', 150500);
  select string_agg(l.position_label || ' ' || l.axle || ' ' || l.status || ' ' || l.purchase_cost_cents, ', ' order by l.position_label) into v
    from public.tyre_life('da000000-0000-4000-8000-000000000001') l where l.brand = 'Set';
  if n <> 2 or v is distinct from 'Left front steer fitted 250000, Left rear drive fitted 250000' then
    raise exception 'TYRE FAIL [j]: a set of two reads: % %', n, v;
  end if;

  -- Without a vehicle, as many as were bought go into the store.
  n := public.put_tyres('da000000-0000-4000-8000-000000000001', '{"brand":"Shelf"}', 3);
  if n <> 3 or (select count(*) from public.tyres where brand = 'Shelf' and status = 'in_stock') <> 3 then
    raise exception 'TYRE FAIL [j]: three for the store: %', n;
  end if;

  -- All or nothing: a vehicle of another business leaves no tyre behind.
  begin
    perform public.put_tyres('da000000-0000-4000-8000-000000000001', '{"brand":"Nowhere"}', 1, 'da200000-0000-4000-8000-000000000009', '[{"axle":"other"}]');
  exception when others then v_failed := true;
  end;
  if not v_failed or exists (select 1 from public.tyres where brand = 'Nowhere') then
    raise exception 'TYRE FAIL [j]: half a set was kept';
  end if;

  -- One bought before takes the place of the one that is worn out, in one step.
  select tyre_id into v_tyre from public.tyre_life('da000000-0000-4000-8000-000000000001') where brand = 'Set' and position_label = 'Left front';
  n := public.put_tyres('da000000-0000-4000-8000-000000000001', jsonb_build_object('id', (select id from public.tyres where brand = 'Shelf' order by id limit 1)), 1,
    'da200000-0000-4000-8000-000000000003', '[{"axle":"steer","position":"Left front"}]', date '2026-02-10', 160000, array[v_tyre], true);
  select string_agg(l.brand || ' ' || l.status || ' ' || coalesce(l.position_label, '-') || ' ' || coalesce(l.units_run::int::text, '-'), ', ' order by l.brand) into v
    from public.tyre_life('da000000-0000-4000-8000-000000000001') l
   where l.tyre_id = v_tyre or (l.brand = 'Shelf' and l.status = 'fitted');
  if v is distinct from 'Set scrapped - 9500, Shelf fitted Left front '
       || ((select current_reading from public.machines where id = 'da200000-0000-4000-8000-000000000003') - 160000)::int then raise exception 'TYRE FAIL [j]: a worn tyre replaced reads: %', v; end if;
  if (select removal_reason from public.tyre_fitments where tyre_id = v_tyre) <> 'replaced' then raise exception 'TYRE FAIL [j]: why it came off is not kept'; end if;

  -- The tread stays the last one measured when only the pressure is written down after it.
  select tyre_id into v_tyre from public.tyre_life('da000000-0000-4000-8000-000000000001') where brand = 'Set' and position_label = 'Left rear';
  insert into public.tyre_checks (farm_id, tyre_id, checked_on, tread_mm, pressure_kpa) values
    ('da000000-0000-4000-8000-000000000001', v_tyre, date '2026-02-01', 11.5, 230),
    ('da000000-0000-4000-8000-000000000001', v_tyre, date '2026-02-08', null, 210);
  select l.latest_tread_mm || ' on ' || l.latest_checked_on || ', ' || l.latest_pressure_kpa into v
    from public.tyre_life('da000000-0000-4000-8000-000000000001') l where l.tyre_id = v_tyre;
  if v is distinct from '11.5 on 2026-02-01, 210.0' then raise exception 'TYRE FAIL [j]: after a pressure alone: %', v; end if;
  v_failed := false;
  begin
    insert into public.tyre_checks (farm_id, tyre_id) values ('da000000-0000-4000-8000-000000000001', v_tyre);
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception 'TYRE FAIL [j]: a check that says nothing was kept'; end if;

  -- A flat tyre is a measurement too.
  insert into public.tyre_checks (farm_id, tyre_id, checked_on, pressure_kpa) values ('da000000-0000-4000-8000-000000000001', v_tyre, date '2026-02-09', 0);
  if (select l.latest_pressure_kpa from public.tyre_life('da000000-0000-4000-8000-000000000001') l where l.tyre_id = v_tyre) <> 0 then
    raise exception 'TYRE FAIL [j]: a flat tyre is not kept';
  end if;

  -- 115 for 11.5: taken back, and the one before it stands again.
  insert into public.tyre_checks (farm_id, tyre_id, checked_on, tread_mm) values ('da000000-0000-4000-8000-000000000001', v_tyre, date '2026-03-01', 99);
  update public.tyre_checks set deleted_at = now() where tyre_id = v_tyre and tread_mm = 99;
  select l.latest_tread_mm::text into v from public.tyre_life('da000000-0000-4000-8000-000000000001') l where l.tyre_id = v_tyre;
  if v is distinct from '11.5' then raise exception 'TYRE FAIL [j]: a measurement taken back still counts: %', v; end if;
end $$;

-- == (k) Changing places: every tyre of the form or none, and a number each ==
do $$
declare n integer; v text; v_failed boolean := false; v_a uuid; v_b uuid; v_c uuid;
begin
  n := public.put_tyres('da000000-0000-4000-8000-000000000001', '{"brand":"Swap","serial_no":"A1, B2"}', 1, 'da200000-0000-4000-8000-000000000003',
    '[{"axle":"steer","position":"Right front"},{"axle":"drive","position":"Right rear"},{"axle":"spare","position":"Spare"}]', date '2026-02-15', 170000);
  select string_agg(l.position_label || ' ' || coalesce(l.serial_no, '-'), ', ' order by l.position_label) into v
    from public.tyre_life('da000000-0000-4000-8000-000000000001') l where l.brand = 'Swap';
  if n <> 3 or v is distinct from 'Right front A1, Right rear B2, Spare -' then raise exception 'TYRE FAIL [k]: the numbers of a set: %', v; end if;
  select max(l.tyre_id::text) filter (where l.position_label = 'Right front')::uuid, max(l.tyre_id::text) filter (where l.position_label = 'Right rear')::uuid
    into v_a, v_b from public.tyre_life('da000000-0000-4000-8000-000000000001') l where l.brand = 'Swap';
  -- One bought before that is on no vehicle.
  select id into v_c from public.tyres where brand = 'Shelf' and status = 'in_stock' order by id limit 1;

  begin
    perform public.swap_tyres('da200000-0000-4000-8000-000000000003', jsonb_build_array(
      jsonb_build_object('id', v_a, 'axle', 'drive', 'position', 'Right rear'), jsonb_build_object('id', v_c, 'axle', 'steer', 'position', 'Right front')), date '2026-02-20', 172000);
  exception when no_data_found then v_failed := true;
  end;
  if not v_failed or (select position_label from public.tyre_life('da000000-0000-4000-8000-000000000001') where tyre_id = v_a) <> 'Right front' then
    raise exception 'TYRE FAIL [k]: half of a swap was kept';
  end if;

  n := public.swap_tyres('da200000-0000-4000-8000-000000000003', jsonb_build_array(
    jsonb_build_object('id', v_a, 'axle', 'drive', 'position', 'Right rear'), jsonb_build_object('id', v_b, 'axle', 'steer', 'position', 'Right front')), date '2026-02-20', 172000);
  select string_agg(l.serial_no || ' ' || l.position_label || ' ' || l.axle, ', ' order by l.serial_no) into v
    from public.tyre_life('da000000-0000-4000-8000-000000000001') l where l.brand = 'Swap' and l.serial_no is not null;
  if n <> 2 or v is distinct from 'A1 Right rear drive, B2 Right front steer' then raise exception 'TYRE FAIL [k]: after the swap: %', v; end if;
  if (select count(*) from public.tyre_fitments where tyre_id in (v_a, v_b) and removed_reading = 172000 and removal_reason = 'moved') <> 2 then
    raise exception 'TYRE FAIL [k]: the places they left do not say when';
  end if;
end $$;
reset role;

-- == (i) What a tyre cost: for those who may see costs ========================
set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000002');
do $$
declare n integer; v_failed boolean := false; v bigint;
begin
  select count(*) into n from public.tyre_life('da000000-0000-4000-8000-000000000001');
  if n < 6 then raise exception 'TYRE FAIL [i]: the driver sees % tyres', n; end if;
  if exists (select 1 from public.tyre_life('da000000-0000-4000-8000-000000000001')
              where purchase_cost_cents is not null or cost_per_unit_cents is not null) then
    raise exception 'TYRE FAIL [i]: a driver who may not see costs reads what a tyre cost';
  end if;
  begin
    select max(purchase_cost_cents) into v from public.tyres;
  exception when insufficient_privilege then v_failed := true;
  end;
  if not v_failed then raise exception 'TYRE FAIL [i]: the cost can be read straight from the table'; end if;
end $$;
reset role;
-- A business that shows its drivers what things cost shows them the tyres too.
update public.farms set settings = '{"cost_visible_to_operators": true}'::jsonb where id = 'da000000-0000-4000-8000-000000000001';
set role authenticated;
select _ty_login('da100000-0000-4000-8000-000000000002');
do $$
begin
  if not exists (select 1 from public.tyre_life('da000000-0000-4000-8000-000000000001') where purchase_cost_cents = 600000) then
    raise exception 'TYRE FAIL [i]: a business that shows its drivers the costs hides the tyres''';
  end if;
end $$;
reset role;

do $$
begin
  if has_table_privilege('anon', 'public.tyres', 'SELECT')
     or has_function_privilege('anon', 'public.tyre_life(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.put_tyres(uuid,jsonb,integer,uuid,jsonb,date,numeric,uuid[],boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.fit_tyre(uuid,uuid,tyre_axle,text,date,numeric)', 'EXECUTE') then
    raise exception 'TYRE FAIL [g]: anon may read or change tyres';
  end if;
end $$;

rollback;
