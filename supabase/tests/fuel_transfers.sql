-- Moving diesel between tanks (20261211110000). Prefix 3e. Scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._3e_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._3e_login(uuid) to authenticated;

-- == Fixtures =====================================================================================
--   farm 01: owner 01, driver 02 (assigned the tractor); the storage tank (1 000 l bought at R20,00
--   five days ago) and the bowser (nothing bought into it). Farm 02: owner 03.
insert into public.farms (id, name, plan, status, billing_period) values
  ('3e000000-0000-4000-8000-000000000001', '3E Farm', 'professional', 'active', 'monthly'),
  ('3e000000-0000-4000-8000-000000000002', '3E Other', 'professional', 'active', 'monthly');
insert into auth.users (id, email)
  select ('3e100000-0000-4000-8000-00000000000' || n)::uuid, '3e.p' || n || '@example.test' from generate_series(1, 3) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('3e100000-0000-4000-8000-000000000001', '3e000000-0000-4000-8000-000000000001', 'owner',    '3E Owner',    '3e.p1@example.test', true),
  ('3e100000-0000-4000-8000-000000000002', '3e000000-0000-4000-8000-000000000001', 'operator', '3E Driver',   '3e.p2@example.test', true),
  ('3e100000-0000-4000-8000-000000000003', '3e000000-0000-4000-8000-000000000002', 'owner',    '3E Stranger', '3e.p3@example.test', true);
insert into public.fuel_tanks (id, farm_id, name, capacity_l) values
  ('3e200000-0000-4000-8000-000000000001', '3e000000-0000-4000-8000-000000000001', '3E storage', 5000),
  ('3e200000-0000-4000-8000-000000000002', '3e000000-0000-4000-8000-000000000001', '3E bowser', 1000),
  ('3e200000-0000-4000-8000-000000000003', '3e000000-0000-4000-8000-000000000002', '3E other tank', 1000);
insert into public.fuel_deliveries (farm_id, tank_id, date, litres, price_per_l_cents, vat_rate_bps) values
  ('3e000000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000001', current_date - 5, 1000, 2000, 1500);
insert into public.machines (id, farm_id, name, type, meter_type, status, assigned_operator_id) values
  ('3e300000-0000-4000-8000-000000000001', '3e000000-0000-4000-8000-000000000001', '3E tractor', 'tractor', 'hours', 'active',
   '3e100000-0000-4000-8000-000000000002');

create function pg_temp.bal(p_tank uuid) returns text language sql as $$
  select b.delivered_litres::numeric(12,1) || '/' || b.issued_litres::numeric(12,1) || '/' || b.balance_litres::numeric(12,1)
    from public.fuel_tank_balances('3e000000-0000-4000-8000-000000000001') b where b.tank_id = p_tank;
$$;

-- == (a) The driver fills the bowser from the storage tank ========================================
set local role authenticated;
select public._3e_login('3e100000-0000-4000-8000-000000000002');
insert into public.fuel_transfers (id, farm_id, from_tank_id, to_tank_id, date, litres, by_user, note) values
  ('3e400000-0000-4000-8000-000000000001', '3e000000-0000-4000-8000-000000000001',
   '3e200000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000002', current_date - 2, 300,
   '3e100000-0000-4000-8000-000000000002', 'Morning fill');
do $$
begin
  -- Nobody types a price, and nobody reads one back.
  begin
    insert into public.fuel_transfers (farm_id, from_tank_id, to_tank_id, litres, by_user, price_per_l_cents) values
      ('3e000000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000002',
       10, '3e100000-0000-4000-8000-000000000002', 1);
    raise exception '(a) a typed price was accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform price_per_l_cents from public.fuel_transfers;
    raise exception '(a) the price could be read';
  exception when insufficient_privilege then null; end;
  -- In someone else's name, or between two tanks that are one tank: refused.
  begin
    insert into public.fuel_transfers (farm_id, from_tank_id, to_tank_id, litres, by_user) values
      ('3e000000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000002',
       10, '3e100000-0000-4000-8000-000000000001');
    raise exception '(a) a transfer in the owner''s name was accepted from the driver';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.fuel_transfers (farm_id, from_tank_id, to_tank_id, litres, by_user) values
      ('3e000000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000002', '3e200000-0000-4000-8000-000000000002',
       10, '3e100000-0000-4000-8000-000000000002');
    raise exception '(a) a transfer from a tank into itself was accepted';
  exception when check_violation then null; end;
  -- The driver may not take a transfer back: that is office work.
  update public.fuel_transfers set deleted_at = now() where id = '3e400000-0000-4000-8000-000000000001';
  if not found then null; else raise exception '(a) the driver removed a transfer'; end if;
end $$;
reset role;

do $$
begin
  if (select price_per_l_cents from public.fuel_transfers where id = '3e400000-0000-4000-8000-000000000001') is distinct from 2000 then
    raise exception '(a) the transfer did not carry the storage tank''s price';
  end if;
end $$;

-- == (b) Litres moved; (c) a draw from the bowser costs what the diesel cost ======================
insert into public.fuel_issues (farm_id, tank_id, machine_id, date, litres, by_user) values
  ('3e000000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000002', '3e300000-0000-4000-8000-000000000001',
   current_date - 1, 100, '3e100000-0000-4000-8000-000000000002');
set local role authenticated;
select public._3e_login('3e100000-0000-4000-8000-000000000001');
do $$
declare v text;
begin
  v := pg_temp.bal('3e200000-0000-4000-8000-000000000001');
  if v <> '1000.0/300.0/700.0' then raise exception '(b) the storage tank reads %', v; end if;
  v := pg_temp.bal('3e200000-0000-4000-8000-000000000002');
  if v <> '300.0/100.0/200.0' then raise exception '(b) the bowser reads %', v; end if;
end $$;
reset role;
do $$
begin
  if not exists (select 1 from public.fuel_issues i where i.tank_id = '3e200000-0000-4000-8000-000000000002'
                  and i.price_per_l_cents = 2000 and i.cost_cents = 200000 and i.cost_estimated) then
    raise exception '(c) the bowser draw was not priced at the storage tank''s R20,00';
  end if;
  -- The fill booked no cost: the farm's fuel cost is the draw, once.
  if (select count(*) from public.cost_entries c
       where c.farm_id = '3e000000-0000-4000-8000-000000000001' and c.type = 'fuel' and c.deleted_at is null) <> 1 then
    raise exception '(c) fuel cost booked % times', (select count(*) from public.cost_entries c
       where c.farm_id = '3e000000-0000-4000-8000-000000000001' and c.type = 'fuel' and c.deleted_at is null);
  end if;
end $$;

-- == (d) A dip on the bowser compares with what was moved in and drawn ============================
insert into public.fuel_dips (farm_id, tank_id, dipped_on, litres) values
  ('3e000000-0000-4000-8000-000000000001', '3e200000-0000-4000-8000-000000000002', current_date, 190);
set local role authenticated;
select public._3e_login('3e100000-0000-4000-8000-000000000001');
do $$
begin
  if (select b.book_at_dip_litres from public.fuel_tank_balances('3e000000-0000-4000-8000-000000000001') b
       where b.tank_id = '3e200000-0000-4000-8000-000000000002') <> 200 then
    raise exception '(d) the bowser''s book balance on the dip is wrong';
  end if;
end $$;

-- == (e) Another business sees nothing of it =======================================================
select public._3e_login('3e100000-0000-4000-8000-000000000003');
do $$
begin
  if exists (select 1 from public.fuel_transfers where farm_id = '3e000000-0000-4000-8000-000000000001') then
    raise exception '(e) another business saw the transfer';
  end if;
end $$;

-- == (f) The owner takes the transfer back: litres return, the bowser draw loses its price ========
select public._3e_login('3e100000-0000-4000-8000-000000000001');
update public.fuel_transfers set deleted_at = now(), deleted_by = '3e100000-0000-4000-8000-000000000001'
 where id = '3e400000-0000-4000-8000-000000000001';
do $$
declare v text;
begin
  v := pg_temp.bal('3e200000-0000-4000-8000-000000000001');
  if v <> '1000.0/0.0/1000.0' then raise exception '(f) the storage tank reads % after the undo', v; end if;
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.fuel_issues i where i.tank_id = '3e200000-0000-4000-8000-000000000002' and i.cost_cents is not null) then
    raise exception '(f) the bowser draw kept a price after the diesel it came from was taken back';
  end if;
  if has_table_privilege('anon', 'public.fuel_transfers', 'select') then
    raise exception '(f) anon may read transfers';
  end if;
end $$;

\echo 'fuel_transfers: PASS'
rollback;
