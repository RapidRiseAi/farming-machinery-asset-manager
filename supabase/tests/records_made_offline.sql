\set ON_ERROR_STOP on
-- A job card or work request made offline keeps the id the phone gave it (20261217100000), so what
-- was added to it on the phone (a line, a note) still names it once it arrives. A retry answers with
-- the same record, as before.
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('ab000000-0000-4000-b0ff-000000000001', 'Offline-made farm', 'complete', 'active', 'monthly');
insert into public.billing_subscriptions (farm_id, plan, billing_period, status, current_period_start, current_period_end, next_billing_on)
values ('ab000000-0000-4000-b0ff-000000000001', 'complete', 'monthly', 'active', current_date - 5, current_date + 25, current_date + 26);
insert into public.workshops (id, name) values ('ab200000-0000-4000-b0ff-000000000001', 'Offline-made workshop');
insert into public.workshop_links (farm_id, workshop_id, status)
values ('ab000000-0000-4000-b0ff-000000000001', 'ab200000-0000-4000-b0ff-000000000001', 'active');
insert into auth.users (id, email) values ('ab100000-0000-4000-b0ff-000000000001', 'om1@offline-made.test');
insert into public.users (id, farm_id, role, name, email, active)
values ('ab100000-0000-4000-b0ff-000000000001', 'ab000000-0000-4000-b0ff-000000000001', 'owner', 'Owner', 'om1@offline-made.test', true);
insert into public.machines (id, farm_id, name, type, public_token)
values ('ab300000-0000-4000-b0ff-000000000001', 'ab000000-0000-4000-b0ff-000000000001', 'Tractor', 'tractor', 'ab600000-0000-4000-b0ff-000000000001');

select pg_catalog.set_config('request.jwt.claims',
  json_build_object('sub', 'ab100000-0000-4000-b0ff-000000000001', 'role', 'authenticated')::text, true);

do $$ declare v uuid; v2 uuid; w uuid; begin
  v := public.create_job_card_intake('ab400000-0000-4000-b0ff-000000000001', jsonb_build_object(
    'farm_id', 'ab000000-0000-4000-b0ff-000000000001', 'machine_id', 'ab300000-0000-4000-b0ff-000000000001',
    'type', 'repair', 'work_mode', 'internal', 'reported_problem', 'Hydraulic leak'));
  if v <> 'ab400000-0000-4000-b0ff-000000000001' then raise exception 'job card: got %, not the phone''s id', v; end if;
  v2 := public.create_job_card_intake('ab400000-0000-4000-b0ff-000000000001', jsonb_build_object(
    'farm_id', 'ab000000-0000-4000-b0ff-000000000001', 'machine_id', 'ab300000-0000-4000-b0ff-000000000001',
    'type', 'repair', 'work_mode', 'internal', 'reported_problem', 'Hydraulic leak'));
  if v2 <> v or (select count(*) from public.job_cards where intake_capture = 'ab400000-0000-4000-b0ff-000000000001') <> 1 then
    raise exception 'job card: a retry made a second card';
  end if;

  w := public.create_work_request_intake('ab500000-0000-4000-b0ff-000000000001', jsonb_build_object(
    'farm_id', 'ab000000-0000-4000-b0ff-000000000001', 'machine_id', 'ab300000-0000-4000-b0ff-000000000001',
    'workshop_id', 'ab200000-0000-4000-b0ff-000000000001', 'kind', 'repair', 'job_card_type', 'repair',
    'priority', 'normal', 'title', 'Leak', 'description', 'Hydraulic leak'));
  if w <> 'ab500000-0000-4000-b0ff-000000000001' then raise exception 'work request: got %, not the phone''s id', w; end if;
end $$;

rollback;
\echo 'records_made_offline: PASS'
