-- Whose job it is, and a job card taken back (20261230140000; open request 48). Prefix 2a, this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._2a_assert(p_ok boolean, p_why text) returns void language plpgsql as $$
begin if p_ok is distinct from true then raise exception 'JOBS TAKEN AND REMOVED: %', p_why; end if; end $$;
create function public._2a_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
-- Refused, and with this code. Anything else that goes wrong is a failure of the suite.
create function public._2a_refused(p_sql text, p_code text, p_words text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlstate = p_code and sqlerrm like p_words then return; end if;
    raise exception 'JOBS TAKEN AND REMOVED: % answered % (%), not % (%)', p_sql, sqlerrm, sqlstate, p_words, p_code;
  end;
  raise exception 'JOBS TAKEN AND REMOVED: allowed: %', p_sql;
end $$;
grant execute on function public._2a_assert(boolean, text), public._2a_login(uuid), public._2a_refused(text, text, text) to authenticated;

insert into public.farms (id, name, plan, status, billing_period) values
  ('2a000000-0000-4000-8000-000000000001', '2A Farm', 'complete', 'active', 'monthly'),
  ('2a000000-0000-4000-8000-000000000002', '2A Other farm', 'complete', 'active', 'monthly');
insert into auth.users (id, email) values
  ('2a100000-0000-4000-8000-000000000001', '2a.owner@example.test'),
  ('2a100000-0000-4000-8000-000000000002', '2a.mech@example.test'),
  ('2a100000-0000-4000-8000-000000000003', '2a.mech2@example.test'),
  ('2a100000-0000-4000-8000-000000000004', '2a.driver@example.test'),
  ('2a100000-0000-4000-8000-000000000005', '2a.other@example.test');
insert into public.users (id, farm_id, role, name, email, active) values
  ('2a100000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', 'owner', '2A Owner', '2a.owner@example.test', true),
  ('2a100000-0000-4000-8000-000000000002', '2a000000-0000-4000-8000-000000000001', 'mechanic', '2A Mechanic', '2a.mech@example.test', true),
  ('2a100000-0000-4000-8000-000000000003', '2a000000-0000-4000-8000-000000000001', 'mechanic', '2A Second mechanic', '2a.mech2@example.test', true),
  ('2a100000-0000-4000-8000-000000000004', '2a000000-0000-4000-8000-000000000001', 'operator', '2A Driver', '2a.driver@example.test', true),
  ('2a100000-0000-4000-8000-000000000005', '2a000000-0000-4000-8000-000000000002', 'owner', '2A Other owner', '2a.other@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status, assigned_operator_id) values
  ('2a300000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2A Tractor', 'tractor', 'hours', 'active', '2a100000-0000-4000-8000-000000000004');
insert into public.faults (id, farm_id, machine_id, description, urgency, status) values
  ('2a500000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', 'Leaks oil', 'limping', 'open');
insert into public.job_cards (id, farm_id, machine_id, type, status, date_in, created_from_fault_id, external_provider_name, work_mode) values
  ('2a400000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', 'repair', 'open', '2026-12-01', '2a500000-0000-4000-8000-000000000001', null, 'internal'),
  ('2a400000-0000-4000-8000-000000000002', '2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', 'repair', 'open', '2026-12-01', null, null, 'internal'),
  ('2a400000-0000-4000-8000-000000000003', '2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', 'repair', 'open', '2026-12-01', null, 'A garage in town', 'external'),
  ('2a400000-0000-4000-8000-000000000004', '2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', 'repair', 'open', '2026-12-01', null, null, 'internal');
select public._2a_assert((select status::text || ' ' || job_card_id from public.faults where id = '2a500000-0000-4000-8000-000000000001')
  = 'in_job 2a400000-0000-4000-8000-000000000001', 'the problem starts out in the job');

set role authenticated;

-- (a) A mechanic takes a job nobody has, and hands it back.
select public._2a_login('2a100000-0000-4000-8000-000000000002');
update public.job_cards set mechanic_user_id = '2a100000-0000-4000-8000-000000000002' where id = '2a400000-0000-4000-8000-000000000001';
select public._2a_assert((select mechanic_user_id from public.job_cards where id = '2a400000-0000-4000-8000-000000000001') = '2a100000-0000-4000-8000-000000000002', '(a) taken');
update public.job_cards set mechanic_user_id = null where id = '2a400000-0000-4000-8000-000000000001';
update public.job_cards set mechanic_user_id = '2a100000-0000-4000-8000-000000000002' where id = '2a400000-0000-4000-8000-000000000001';
select public._2a_refused($q$update public.job_cards set mechanic_user_id = '2a100000-0000-4000-8000-000000000003' where id = '2a400000-0000-4000-8000-000000000002'$q$, '42501', 'Only the responsible manager%');
select public._2a_refused($q$update public.job_cards set mechanic_user_id = '2a100000-0000-4000-8000-000000000003' where id = '2a400000-0000-4000-8000-000000000001'$q$, '42501', 'Only the responsible manager%');

-- (b) Nobody takes it from somebody else, and an outside company's job is not a mechanic's to take.
select public._2a_login('2a100000-0000-4000-8000-000000000003');
select public._2a_refused($q$update public.job_cards set mechanic_user_id = '2a100000-0000-4000-8000-000000000003' where id = '2a400000-0000-4000-8000-000000000001'$q$, '42501', 'Only the responsible manager%');
select public._2a_refused($q$update public.job_cards set mechanic_user_id = null where id = '2a400000-0000-4000-8000-000000000001'$q$, '42501', 'Only the responsible manager%');
select public._2a_refused($q$update public.job_cards set mechanic_user_id = '2a100000-0000-4000-8000-000000000003' where id = '2a400000-0000-4000-8000-000000000003'$q$, '42501', 'Only the%');

-- (c) Taking a job and starting it is one save; the owner still gives it to whom they like.
update public.job_cards set mechanic_user_id = '2a100000-0000-4000-8000-000000000003', status = 'in_progress' where id = '2a400000-0000-4000-8000-000000000002';
select public._2a_login('2a100000-0000-4000-8000-000000000001');
update public.job_cards set mechanic_user_id = '2a100000-0000-4000-8000-000000000002' where id = '2a400000-0000-4000-8000-000000000002';
select public._2a_assert((select status::text || ' ' || mechanic_user_id from public.job_cards where id = '2a400000-0000-4000-8000-000000000002')
  = 'in_progress 2a100000-0000-4000-8000-000000000002', '(c) started by one, given to the other');

-- (d) A card with parts on it is taken back whole: the cost, the part on the shelf, the problem.
reset role;
insert into public.parts_catalogue (id, farm_id, part_no, description) values
  ('2a600000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2A-SEAL', 'Seal');
insert into public.stock_items (id, farm_id, part_catalogue_id, unit) values
  ('2a700000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2a600000-0000-4000-8000-000000000001', 'each');
insert into public.stock_movements (farm_id, stock_item_id, kind, qty, occurred_on) values
  ('2a000000-0000-4000-8000-000000000001', '2a700000-0000-4000-8000-000000000001', 'receipt', 5, '2026-11-01');
insert into public.job_card_lines (id, farm_id, job_card_id, kind, description, qty, unit_cost_cents, stock_item_id) values
  ('2a800000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2a400000-0000-4000-8000-000000000001', 'part', 'Seal', 2, 5000, '2a700000-0000-4000-8000-000000000001');
insert into public.stock_movements (id, farm_id, stock_item_id, kind, qty, machine_id, job_card_id, occurred_on) values
  ('2a900000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2a700000-0000-4000-8000-000000000001', 'issue', 1, '2a300000-0000-4000-8000-000000000001', '2a400000-0000-4000-8000-000000000001', '2026-12-01');
insert into public.incidents (id, farm_id, machine_id, job_card_id, occurred_at, description) values
  ('2aa00000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', '2a400000-0000-4000-8000-000000000001', now(), 'Hit a gate');
select public._2a_assert((select on_hand from public.stock_items where id = '2a700000-0000-4000-8000-000000000001')::int = 2, '(d) five in, two on the card, one by hand');
select public._2a_assert((select sum(amount_cents) from public.cost_entries where source_type = 'job_card_line' and source_id = '2a800000-0000-4000-8000-000000000001' and deleted_at is null)::int = 10000, '(d) the card costs the vehicle R100');

set role authenticated;
-- The mechanic whose job it is: somebody wrote a part on it, so it is not theirs to throw away any more.
select public._2a_login('2a100000-0000-4000-8000-000000000002');
select public._2a_refused($q$select public.remove_job_card('2a400000-0000-4000-8000-000000000001')$q$, '23514', 'job-remove-started');
select public._2a_refused($q$select public.remove_job_card('2a400000-0000-4000-8000-000000000003')$q$, '42501', 'forbidden');
-- An empty one is.
select public.remove_job_card('2a400000-0000-4000-8000-000000000004');
select public._2a_assert(not exists (select 1 from public.job_cards where id = '2a400000-0000-4000-8000-000000000004'), '(d) an empty card is gone from the list');
-- A driver and the farm next door reach nothing.
select public._2a_login('2a100000-0000-4000-8000-000000000004');
select public._2a_refused($q$select public.remove_job_card('2a400000-0000-4000-8000-000000000001')$q$, '42501', 'forbidden');
select public._2a_login('2a100000-0000-4000-8000-000000000005');
select public._2a_refused($q$select public.remove_job_card('2a400000-0000-4000-8000-000000000001')$q$, '42501', 'forbidden');
select public._2a_login('2a100000-0000-4000-8000-000000000001');
select public.remove_job_card('2a400000-0000-4000-8000-000000000001');
select public._2a_refused($q$select public.remove_job_card('2a400000-0000-4000-8000-000000000001')$q$, '42501', 'forbidden');
reset role;
select public._2a_assert((select on_hand from public.stock_items where id = '2a700000-0000-4000-8000-000000000001')::int = 4, '(d) its two are back on the shelf, the one taken by hand is not');
select public._2a_assert((select job_card_id is null and machine_id is not null and deleted_at is null from public.stock_movements where id = '2a900000-0000-4000-8000-000000000001'), '(d) the one by hand was still for the vehicle');
select public._2a_assert(not exists (select 1 from public.cost_entries where source_type = 'job_card_line' and source_id = '2a800000-0000-4000-8000-000000000001' and deleted_at is null), '(d) and its cost is off the vehicle');
select public._2a_assert((select status::text || coalesce(job_card_id::text, '') from public.faults where id = '2a500000-0000-4000-8000-000000000001') = 'open', '(d) the problem is open again');
select public._2a_assert((select job_card_id is null from public.incidents where id = '2aa00000-0000-4000-8000-000000000001'), '(d) the incident may get another card');
select public._2a_assert((select deleted_by = '2a100000-0000-4000-8000-000000000001' and deleted_at is not null from public.job_cards where id = '2a400000-0000-4000-8000-000000000001'), '(d) who removed it is on record');

-- (e) What is on record stays: done, billed or claimed for.
set role authenticated;
select public._2a_login('2a100000-0000-4000-8000-000000000001');
insert into public.job_cards (id, farm_id, machine_id, type, status, date_in, created_from_fault_id) values
  ('2a400000-0000-4000-8000-000000000005', '2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', 'repair', 'open', '2026-12-01', '2a500000-0000-4000-8000-000000000001');
reset role;
insert into public.warranty_claims (id, farm_id, machine_id, job_card_id, status) values
  ('2ab00000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', '2a400000-0000-4000-8000-000000000005', 'draft');
-- An invoice needs finished work since September; a card older than that rule may still carry one while it is open.
set local session_replication_role = replica;
insert into public.cost_entries (farm_id, machine_id, type, amount_cents, vat_rate_bps, source_type, source_id, occurred_on) values
  ('2a000000-0000-4000-8000-000000000001', '2a300000-0000-4000-8000-000000000001', 'invoice', 50000, 1500, 'job_card', '2a400000-0000-4000-8000-000000000003', '2026-12-02');
set local session_replication_role = origin;
set role authenticated;
select public._2a_refused($q$select public.remove_job_card('2a400000-0000-4000-8000-000000000005')$q$, '23514', 'job-remove-claim');
select public._2a_refused($q$select public.remove_job_card('2a400000-0000-4000-8000-000000000003')$q$, '23514', 'job-remove-invoice');
update public.job_cards set work_performed = 'Tightened it' where id = '2a400000-0000-4000-8000-000000000002';
update public.job_cards set status = 'completed', date_out = '2026-12-02' where id = '2a400000-0000-4000-8000-000000000002';
select public._2a_refused($q$select public.remove_job_card('2a400000-0000-4000-8000-000000000002')$q$, '23514', 'job-remove-finished');
reset role;
rollback;
\echo 'job_cards_taken_and_removed: PASS'
