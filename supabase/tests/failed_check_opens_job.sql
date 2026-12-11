-- A failed checklist item can open a job card (20261211130000). Prefix 3f. Scoped to own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._3f_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._3f_login(uuid) to authenticated;

insert into public.farms (id, name, plan, status, billing_period) values
  ('3f000000-0000-4000-8000-000000000001', '3F Farm', 'professional', 'active', 'monthly');
insert into auth.users (id, email) values ('3f100000-0000-4000-8000-000000000001', '3f.driver@example.test');
insert into public.users (id, farm_id, role, name, email, active) values
  ('3f100000-0000-4000-8000-000000000001', '3f000000-0000-4000-8000-000000000001', 'operator', '3F Driver', '3f.driver@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status, assigned_operator_id) values
  ('3f200000-0000-4000-8000-000000000001', '3f000000-0000-4000-8000-000000000001', '3F tractor', 'tractor', 'hours', 'active',
   '3f100000-0000-4000-8000-000000000001');
insert into public.checklist_templates (id, farm_id, name) values
  ('3f300000-0000-4000-8000-000000000001', '3f000000-0000-4000-8000-000000000001', '3F pre-start');
-- Brakes fail and ask for a job card; the oil leak fails and does not.
insert into public.checklist_template_fields
  (id, template_id, farm_id, sort_order, field_type, label, fail_when, fail_urgency, fail_opens_job) values
  ('3f400000-0000-4000-8000-000000000001', '3f300000-0000-4000-8000-000000000001', '3f000000-0000-4000-8000-000000000001',
   0, 'checkbox', 'Brakes work', 'unchecked', 'stopped', true),
  ('3f400000-0000-4000-8000-000000000002', '3f300000-0000-4000-8000-000000000001', '3f000000-0000-4000-8000-000000000001',
   1, 'checkbox', 'Oil leak seen', 'checked', 'limping', false);

set role authenticated;
select public._3f_login('3f100000-0000-4000-8000-000000000001');
insert into public.checklist_instances
  (id, farm_id, machine_id, template_id, template_name, status, performed_by, completed_at, created_by) values
  ('3f500000-0000-4000-8000-000000000001', '3f000000-0000-4000-8000-000000000001', '3f200000-0000-4000-8000-000000000001',
   '3f300000-0000-4000-8000-000000000001', '3F pre-start', 'completed', '3f100000-0000-4000-8000-000000000001', now(),
   '3f100000-0000-4000-8000-000000000001');
insert into public.checklist_instance_values
  (farm_id, instance_id, template_field_id, sort_order, field_type, label, value_text, notes) values
  ('3f000000-0000-4000-8000-000000000001', '3f500000-0000-4000-8000-000000000001', '3f400000-0000-4000-8000-000000000001',
   0, 'checkbox', 'Brakes work', 'false', 'pedal goes to the floor'),
  ('3f000000-0000-4000-8000-000000000001', '3f500000-0000-4000-8000-000000000001', '3f400000-0000-4000-8000-000000000002',
   1, 'checkbox', 'Oil leak seen', 'true', null);

-- The driver finishes the checklist: two faults, and one job card for the brakes.
do $$
begin
  if public.record_checklist_defects('3f500000-0000-4000-8000-000000000001') <> 2 then
    raise exception '(a) expected two faults';
  end if;
  -- Again (a retried submit): nothing more.
  if public.record_checklist_defects('3f500000-0000-4000-8000-000000000001') <> 0 then
    raise exception '(a) a second run raised more';
  end if;
end $$;
reset role;

do $$
declare v_jobs int; v_fault uuid;
begin
  select count(*) into v_jobs from public.job_cards j where j.farm_id = '3f000000-0000-4000-8000-000000000001';
  if v_jobs <> 1 then raise exception '(b) expected one job card, found %', v_jobs; end if;
  select f.id into v_fault from public.faults f
   where f.checklist_instance_id = '3f500000-0000-4000-8000-000000000001' and f.description like '%Brakes work%';
  if not exists (select 1 from public.job_cards j
                  where j.created_from_fault_id = v_fault and j.status = 'reported' and j.type = 'repair'
                    and j.machine_id = '3f200000-0000-4000-8000-000000000001' and j.mechanic_user_id is null
                    and j.reported_problem like '%pedal goes to the floor%') then
    raise exception '(b) the brakes job card is not a reported repair from the fault';
  end if;
  if not exists (select 1 from public.faults f where f.id = v_fault and f.status = 'in_job' and f.job_card_id is not null) then
    raise exception '(b) the brakes fault was not moved into the job';
  end if;
  if not exists (select 1 from public.faults f
                  where f.checklist_instance_id = '3f500000-0000-4000-8000-000000000001'
                    and f.description like '%Oil leak%' and f.status = 'open' and f.job_card_id is null) then
    raise exception '(b) the oil leak, which does not ask for a job card, got one';
  end if;
end $$;

-- The helper opens nothing for a fault that did not come from a checklist, or already has a card.
insert into public.faults (id, farm_id, machine_id, reported_by, description, urgency, status) values
  ('3f600000-0000-4000-8000-000000000001', '3f000000-0000-4000-8000-000000000001', '3f200000-0000-4000-8000-000000000001',
   '3f100000-0000-4000-8000-000000000001', 'Typed by hand', 'limping', 'open');
set role authenticated;
select public._3f_login('3f100000-0000-4000-8000-000000000001');
do $$
begin
  if app.open_job_for_failed_check('3f600000-0000-4000-8000-000000000001') is not null then
    raise exception '(c) a job card was opened for a fault typed by hand';
  end if;
  if app.open_job_for_failed_check((select f.id from public.faults f
       where f.checklist_instance_id = '3f500000-0000-4000-8000-000000000001' and f.description like '%Brakes work%')) is not null then
    raise exception '(c) a second job card was opened for the brakes';
  end if;
end $$;
reset role;
do $$
begin
  if has_function_privilege('anon', 'app.open_job_for_failed_check(uuid)', 'execute') then
    raise exception '(d) anon may open job cards';
  end if;
end $$;

\echo 'failed_check_opens_job: PASS'
rollback;
