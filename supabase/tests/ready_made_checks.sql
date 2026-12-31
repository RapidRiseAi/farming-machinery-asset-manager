-- FLEETWISE's ready-made checklists report a "No" (20261230130000; open request 48). Prefix 8e, this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._8e_assert(p_ok boolean, p_why text) returns void language plpgsql as $$
begin if p_ok is distinct from true then raise exception 'READY-MADE CHECKS: %', p_why; end if; end $$;
grant execute on function public._8e_assert(boolean, text) to authenticated;

insert into public.farms (id, name, plan, status, billing_period) values
  ('8e000000-0000-4000-8000-000000000001', '8E Transport', 'complete', 'active', 'monthly');
insert into auth.users (id, email) values ('8e100000-0000-4000-8000-000000000002', '8e.p2@example.test');
insert into public.users (id, farm_id, role, name, email, active) values
  ('8e100000-0000-4000-8000-000000000002', '8e000000-0000-4000-8000-000000000001', 'operator', '8E Driver', '8e.p2@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status, assigned_operator_id) values
  ('8e300000-0000-4000-8000-000000000001', '8e000000-0000-4000-8000-000000000001', '8E truck', 'truck', 'km', 'active', '8e100000-0000-4000-8000-000000000002');

-- (a) Every yes or no question of the walk-round reports a problem on "No".
select public._8e_assert(
  (select count(*) from public.checklist_template_fields
    where template_id = 'c4ec0000-0000-4000-8000-000000000001' and field_type = 'checkbox' and fail_when = 'unchecked' and fail_urgency is not null and required) = 6
  and (select count(*) from public.checklist_template_fields where template_id = 'c4ec0000-0000-4000-8000-000000000001') = 8,
  '(a) the walk-round has six yes or no questions, and each reports a "No"');

set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '8e100000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, false);

-- (b) A business of trucks finds it, and its driver's "No" becomes a problem, with what the driver said.
select public._8e_assert(exists (select 1 from public.checklist_templates where id = 'c4ec0000-0000-4000-8000-000000000001'), '(b) a driver of any business reads it');
insert into public.checklist_instances (id, farm_id, machine_id, template_id, template_name, status, performed_by, completed_at, created_by) values
  ('8e400000-0000-4000-8000-000000000001', '8e000000-0000-4000-8000-000000000001', '8e300000-0000-4000-8000-000000000001',
   'c4ec0000-0000-4000-8000-000000000001', 'Voor jy ry', 'completed', '8e100000-0000-4000-8000-000000000002', now(), '8e100000-0000-4000-8000-000000000002');
insert into public.checklist_instance_values (farm_id, instance_id, template_field_id, sort_order, field_type, label, value_text, notes) values
  ('8e000000-0000-4000-8000-000000000001', '8e400000-0000-4000-8000-000000000001', 'c4ec0000-0000-4000-8000-000000000011', 0, 'checkbox', 'Bande en wielmoere lyk reg', 'false', 'regs voor pap'),
  ('8e000000-0000-4000-8000-000000000001', '8e400000-0000-4000-8000-000000000001', 'c4ec0000-0000-4000-8000-000000000012', 1, 'checkbox', 'Ligte, flikkers en toeter werk', 'true', null);
select public._8e_assert(public.record_checklist_defects('8e400000-0000-4000-8000-000000000001') = 1, '(b) one "No", one problem');
select public._8e_assert(
  (select description || ' / ' || urgency from public.faults where checklist_instance_id = '8e400000-0000-4000-8000-000000000001')
    = 'Voor jy ry, Bande en wielmoere lyk reg: regs voor pap / stopped',
  '(b) in the driver''s own words, and a vehicle with a flat tyre stands still');

-- (c) Nobody at a business can change it for everybody.
update public.checklist_templates set name = 'Mine' where id = 'c4ec0000-0000-4000-8000-000000000001';
update public.checklist_template_fields set fail_when = null where template_id = 'c4ec0000-0000-4000-8000-000000000001';
reset role;
select public._8e_assert(
  (select name from public.checklist_templates where id = 'c4ec0000-0000-4000-8000-000000000001') = 'Before you drive'
  and (select count(*) from public.checklist_template_fields where template_id = 'c4ec0000-0000-4000-8000-000000000001' and fail_when = 'unchecked') = 6,
  '(c) the ready-made list stays as FLEETWISE wrote it');

rollback;
\echo 'READY-MADE CHECKS OK'
