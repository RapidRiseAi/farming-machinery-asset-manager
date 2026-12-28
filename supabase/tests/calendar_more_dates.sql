-- Trips, fine deadlines, warranties and invoices on the calendar (20261228130000, 20261228140000; open request 48).
-- Prefix 4a. Scoped to this suite's own ids. "Today" is the South African day, as the function decides it.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
set local timezone to 'Africa/Johannesburg';
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._4a_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._4a_login(uuid) to authenticated;

-- == Fixtures: farm 01 with an owner 01, a driver 02 (his own truck) and a driver 03; farm 02 with an owner 04 =====
insert into public.farms (id, name, plan, status, billing_period) values
  ('4a000000-0000-4000-8000-000000000001', '4A Farm', 'complete', 'active', 'monthly'),
  ('4a000000-0000-4000-8000-000000000002', '4A Other', 'complete', 'active', 'monthly');
insert into auth.users (id, email)
  select ('4a100000-0000-4000-8000-00000000000' || n)::uuid, '4a.p' || n || '@example.test' from generate_series(1, 4) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('4a100000-0000-4000-8000-000000000001', '4a000000-0000-4000-8000-000000000001', 'owner',    '4A Owner',    '4a.p1@example.test', true),
  ('4a100000-0000-4000-8000-000000000002', '4a000000-0000-4000-8000-000000000001', 'operator', '4A Driver',   '4a.p2@example.test', true),
  ('4a100000-0000-4000-8000-000000000003', '4a000000-0000-4000-8000-000000000001', 'operator', '4A Second',   '4a.p3@example.test', true),
  ('4a100000-0000-4000-8000-000000000004', '4a000000-0000-4000-8000-000000000002', 'owner',    '4A Stranger', '4a.p4@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status, current_reading, current_reading_date, assigned_operator_id, warranty_expiry_date) values
  ('4a300000-0000-4000-8000-000000000001', '4a000000-0000-4000-8000-000000000001', '4A truck',   'truck',   'km',    'active',  14000, current_date - 1, '4a100000-0000-4000-8000-000000000002', current_date + 10),
  ('4a300000-0000-4000-8000-000000000002', '4a000000-0000-4000-8000-000000000001', '4A tractor', 'tractor', 'hours', 'active',  470,   current_date - 1, null, current_date - 5),
  ('4a300000-0000-4000-8000-000000000003', '4a000000-0000-4000-8000-000000000001', '4A sold',    'bakkie',  'km',    'sold',    1,     current_date - 9, null, current_date + 3);
insert into public.trips (id, farm_id, number, machine_id, driver_id, status, origin, destination, planned_start) values
  -- 00:30 on the day after tomorrow in South Africa is still tomorrow in UTC: it belongs to the South African day.
  ('4a400000-0000-4000-8000-000000000001', '4a000000-0000-4000-8000-000000000001', 0, '4a300000-0000-4000-8000-000000000001', '4a100000-0000-4000-8000-000000000002', 'planned',   'Malmesbury', 'Cape Town', ((current_date + 2) + time '00:30') at time zone 'Africa/Johannesburg'),
  ('4a400000-0000-4000-8000-000000000002', '4a000000-0000-4000-8000-000000000001', 0, '4a300000-0000-4000-8000-000000000001', '4a100000-0000-4000-8000-000000000003', 'planned',   null,         'Paarl',     ((current_date - 1) + time '08:00') at time zone 'Africa/Johannesburg'),
  ('4a400000-0000-4000-8000-000000000003', '4a000000-0000-4000-8000-000000000001', 0, '4a300000-0000-4000-8000-000000000001', '4a100000-0000-4000-8000-000000000003', 'cancelled', 'A',          'B',         ((current_date + 1) + time '08:00') at time zone 'Africa/Johannesburg');
insert into public.fines (id, farm_id, machine_id, notice_number, offence, nomination_deadline, status) values
  ('4a500000-0000-4000-8000-000000000001', '4a000000-0000-4000-8000-000000000001', '4a300000-0000-4000-8000-000000000001', '4A-N1', 'Speeding', current_date + 12, 'received'),
  ('4a500000-0000-4000-8000-000000000002', '4a000000-0000-4000-8000-000000000001', '4a300000-0000-4000-8000-000000000002', '4A-N2', null,       current_date - 2,  'driver_identified'),
  ('4a500000-0000-4000-8000-000000000003', '4a000000-0000-4000-8000-000000000001', '4a300000-0000-4000-8000-000000000001', '4A-N3', 'Parking',  current_date + 5,  'nominated');
insert into public.workshops (id, name) values ('4a600000-0000-4000-8000-000000000001', '4A Workshop');
insert into public.workshop_links (farm_id, workshop_id, status) values
  ('4a000000-0000-4000-8000-000000000001', '4a600000-0000-4000-8000-000000000001', 'active');
insert into public.partner_documents (id, farm_id, workshop_id, kind, status, source, number, issue_date, due_date, vat_rate_bps, bill_to_name) values
  ('4a700000-0000-4000-8000-000000000001', '4a000000-0000-4000-8000-000000000001', '4a600000-0000-4000-8000-000000000001', 'invoice', 'draft', 'built', '4A-INV1', current_date - 10, current_date + 6, 0, '4A Farm'),
  ('4a700000-0000-4000-8000-000000000002', '4a000000-0000-4000-8000-000000000001', '4a600000-0000-4000-8000-000000000001', 'invoice', 'draft', 'built', '4A-INV2', current_date - 10, current_date + 6, 0, '4A Farm');
insert into public.partner_document_lines (farm_id, document_id, sort_order, kind, description, qty, unit_price_cents)
  select '4a000000-0000-4000-8000-000000000001', ('4a700000-0000-4000-8000-00000000000' || n)::uuid, 1, 'labour', '4A work', 1, 100000 from generate_series(1, 2) n;
update public.partner_documents set status = 'sent' where id = '4a700000-0000-4000-8000-000000000001';

create function public._4a_seen(p_kind text) returns text language sql stable as $$
  select coalesce(string_agg(right(item_id::text, 1) || ':' || (on_date - current_date) || ':' || state || ':' || coalesce(title, '-') || ':' || coalesce(detail, '-'), ' | ' order by item_id), 'none')
    from public.farm_calendar('4a000000-0000-4000-8000-000000000001', current_date - 60, current_date + 60) where kind::text = p_kind;
$$;
grant execute on function public._4a_seen(text) to authenticated;

-- == (a) The owner's calendar has all four, each on its own day and in its own state ==============================
set local role authenticated;
select public._4a_login('4a100000-0000-4000-8000-000000000001');
do $$
declare v text;
begin
  v := public._4a_seen('trip');
  if v <> '1:2:ok:Malmesbury - Cape Town:4A Driver | 2:-1:overdue:Paarl:4A Second' then
    raise exception '(a) trips read %', v; end if;
  v := public._4a_seen('fine_deadline');
  if v <> '1:12:due_soon:Speeding:4A-N1 | 2:-2:overdue:4A-N2:4A-N2' then raise exception '(a) fine deadlines read %', v; end if;
  v := public._4a_seen('warranty_end');
  if v <> '1:10:due_soon:-:- | 2:-5:ok:-:-' then raise exception '(a) warranties read %', v; end if;
  v := public._4a_seen('invoice_due');
  if v <> '1:6:due_soon:4A Workshop:4A-INV1' then raise exception '(a) invoices due read %', v; end if;
end $$;

-- == (b) A driver sees his own trip and no one else's, and no invoices ============================================
select public._4a_login('4a100000-0000-4000-8000-000000000002');
do $$
declare v text;
begin
  v := public._4a_seen('trip');
  if v <> '1:2:ok:Malmesbury - Cape Town:4A Driver' then raise exception '(b) the driver''s trips read %', v; end if;
  if public._4a_seen('invoice_due') <> 'none' then raise exception '(b) a driver saw an invoice on the calendar'; end if;
end $$;

-- == (c) Another business sees nothing of it ======================================================================
select public._4a_login('4a100000-0000-4000-8000-000000000004');
do $$
begin
  if exists (select 1 from public.farm_calendar('4a000000-0000-4000-8000-000000000001', current_date - 60, current_date + 60)) then
    raise exception '(c) another business read this one''s calendar'; end if;
end $$;
reset role;
do $$
begin
  if has_function_privilege('anon', 'app.farm_calendar(uuid,date,date)', 'execute') then raise exception '(d) anon may call it'; end if;
end $$;
rollback;
