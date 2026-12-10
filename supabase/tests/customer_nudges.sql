-- Customer nudges (20261210120000). Prefix 3b. Every check is scoped to this suite's own ids: CI
-- runs every suite in one database, and the nightly function looks at every business in it.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._3b_login(p_user uuid, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, false);
$$;
grant execute on function public._3b_login(uuid, text) to authenticated;

-- What this suite's businesses were sent, as "kind:subject" per farm.
create function pg_temp.sent(p_farm uuid) returns text language sql as $$
  select coalesce(string_agg(n.kind || ':' || n.subject, ',' order by n.sent_at, n.kind), '')
    from public.farm_nudges n where n.farm_id = p_farm;
$$;

-- == Fixtures ==================================================================================
--   01 a trial ending in two days          06 essential, in use, no checklists yet
--   02 five days old, no vehicles          07 a TEST business, five days old, no vehicles
--   03 forty days old, quiet for twenty    08 suspended, five days old, no vehicles
--   05 professional, in use, no diesel     09 its owner turned tips off, no vehicles
--   0a five days old, a vehicle, no plan   0b in use, quiet thirteen days, diesel and checklists switched off
insert into public.farms (id, name, plan, status, billing_period, is_test, created_at, settings) values
  ('3b000000-0000-4000-8000-000000000001', '3B Trial',       'professional', 'trial',     'monthly', false, now() - interval '2 days',  '{}'),
  ('3b000000-0000-4000-8000-000000000002', '3B New',         'professional', 'active',    'monthly', false, now() - interval '5 days',  '{}'),
  ('3b000000-0000-4000-8000-000000000003', '3B Quiet',       'complete',     'active',    'monthly', false, now() - interval '40 days', jsonb_build_object('qr_labels_printed_at', now() - interval '39 days')),
  ('3b000000-0000-4000-8000-000000000005', '3B Busy pro',    'professional', 'active',    'monthly', false, now() - interval '40 days', jsonb_build_object('qr_labels_printed_at', now() - interval '39 days')),
  ('3b000000-0000-4000-8000-000000000006', '3B Busy basic',  'essential',    'active',    'monthly', false, now() - interval '40 days', jsonb_build_object('qr_labels_printed_at', now() - interval '39 days')),
  ('3b000000-0000-4000-8000-000000000007', '3B Test',        'professional', 'active',    'monthly', true,  now() - interval '5 days',  '{}'),
  ('3b000000-0000-4000-8000-000000000008', '3B Suspended',   'professional', 'suspended', 'monthly', false, now() - interval '5 days',  '{}'),
  ('3b000000-0000-4000-8000-000000000009', '3B Said no',     'professional', 'active',    'monthly', false, now() - interval '5 days',  '{}'),
  ('3b000000-0000-4000-8000-00000000000a', '3B No plan',     'professional', 'active',    'monthly', false, now() - interval '5 days',  '{}'),
  ('3b000000-0000-4000-8000-00000000000b', '3B Thirteen',    'professional', 'active',    'monthly', false, now() - interval '40 days',
     jsonb_build_object('qr_labels_printed_at', now() - interval '39 days', 'module_fuel', false, 'module_checklists', false));
insert into auth.users (id, email)
  select ('3b100000-0000-4000-8000-0000000000' || lpad(to_hex(n), 2, '0'))::uuid, '3b.p' || n || '@example.test'
    from generate_series(1, 15) n;
insert into public.users (id, farm_id, role, name, is_test, notify_nudges) values
  ('3b100000-0000-4000-8000-000000000001', '3b000000-0000-4000-8000-000000000001', 'owner',    '3B Trial owner',   false, true),
  ('3b100000-0000-4000-8000-000000000002', '3b000000-0000-4000-8000-000000000002', 'owner',    '3B New owner',     false, true),
  ('3b100000-0000-4000-8000-000000000003', '3b000000-0000-4000-8000-000000000003', 'owner',    '3B Quiet owner',   false, true),
  ('3b100000-0000-4000-8000-000000000004', '3b000000-0000-4000-8000-000000000003', 'manager',  '3B Quiet manager', false, true),
  ('3b100000-0000-4000-8000-000000000005', '3b000000-0000-4000-8000-000000000005', 'owner',    '3B Pro owner',     false, true),
  ('3b100000-0000-4000-8000-000000000006', '3b000000-0000-4000-8000-000000000005', 'manager',  '3B Pro manager',   false, true),
  ('3b100000-0000-4000-8000-000000000007', '3b000000-0000-4000-8000-000000000006', 'owner',    '3B Basic owner',   false, true),
  ('3b100000-0000-4000-8000-000000000008', '3b000000-0000-4000-8000-000000000006', 'manager',  '3B Basic manager', false, true),
  ('3b100000-0000-4000-8000-000000000009', null,                                   'rr_admin', '3B Admin',         false, true),
  ('3b100000-0000-4000-8000-00000000000a', '3b000000-0000-4000-8000-000000000007', 'owner',    '3B Tester',        true,  true),
  ('3b100000-0000-4000-8000-00000000000b', '3b000000-0000-4000-8000-000000000008', 'owner',    '3B Stopped owner', false, true),
  ('3b100000-0000-4000-8000-00000000000c', '3b000000-0000-4000-8000-000000000009', 'owner',    '3B No-tips owner', false, false),
  ('3b100000-0000-4000-8000-00000000000d', '3b000000-0000-4000-8000-00000000000a', 'owner',    '3B No-plan owner', false, true),
  ('3b100000-0000-4000-8000-00000000000e', '3b000000-0000-4000-8000-00000000000b', 'owner',    '3B 13 owner',      false, true),
  ('3b100000-0000-4000-8000-00000000000f', '3b000000-0000-4000-8000-00000000000b', 'manager',  '3B 13 manager',    false, true);
insert into public.billing_subscriptions (farm_id, plan, billing_period, status, trial_ends_on) values
  ('3b000000-0000-4000-8000-000000000001', 'professional', 'monthly', 'trialing', app.billing_today() + 2);
-- One vehicle each for the businesses past the first step; a service plan for those set up.
insert into public.machines (id, farm_id, name, type, meter_type, status)
  select ('3b200000-0000-4000-8000-0000000000' || right(f, 2))::uuid, ('3b000000-0000-4000-8000-0000000000' || right(f, 2))::uuid,
         '3B tractor ' || f, 'tractor', 'hours', 'active'
    from unnest(array['03', '05', '06', '0a', '0b']) f;
insert into public.service_plan_lines (farm_id, machine_id, task, interval_hours)
  select ('3b000000-0000-4000-8000-0000000000' || right(f, 2))::uuid, ('3b200000-0000-4000-8000-0000000000' || right(f, 2))::uuid, 'Oil', 250
    from unnest(array['03', '05', '06', '0b']) f;
-- What people did. The quiet business: its owner twenty days ago; Rapid Rise and the system since,
-- which do not count. The busy ones: yesterday. Thirteen days ago for 0b.
insert into public.audit_log (farm_id, user_id, entity, action, at) values
  ('3b000000-0000-4000-8000-000000000003', '3b100000-0000-4000-8000-000000000003', 'machines', 'update', now() - interval '20 days'),
  ('3b000000-0000-4000-8000-000000000003', '3b100000-0000-4000-8000-000000000009', 'machines', 'update', now() - interval '1 day'),
  ('3b000000-0000-4000-8000-000000000003', null,                                   'service_plan_lines', 'update', now() - interval '1 day'),
  ('3b000000-0000-4000-8000-000000000005', '3b100000-0000-4000-8000-000000000006', 'machines', 'update', now() - interval '1 day'),
  ('3b000000-0000-4000-8000-000000000006', '3b100000-0000-4000-8000-000000000007', 'machines', 'update', now() - interval '1 day'),
  ('3b000000-0000-4000-8000-00000000000b', '3b100000-0000-4000-8000-00000000000e', 'machines', 'update', now() - interval '13 days');

-- (a) The kinds start in testing: the nightly run sends nothing to anyone here.
do $$ begin
  if app.enqueue_customer_nudges() is null then raise exception '3B FAIL: no count'; end if;
  if exists (select 1 from public.farm_nudges where farm_id::text like '3b000000-%')
     or exists (select 1 from public.notifications where farm_id::text like '3b000000-%' and template like 'nudge_%') then
    raise exception '3B FAIL: a nudge went out while every kind was in testing';
  end if;
end $$;

-- (b) Rapid Rise's preview shows what would go if it were on; nobody else may ask, not even an
-- admin without two-step.
set role authenticated;
select public._3b_login('3b100000-0000-4000-8000-000000000009', 'aal2');
do $$ declare r record; begin
  select * into r from public.admin_nudge_preview() p where p.farm_id = '3b000000-0000-4000-8000-000000000002';
  if r.kind is distinct from 'setup' or r.subject is distinct from 'step1' or r.switched_on then
    raise exception '3B FAIL: the preview for the new business reads % % on=%', r.kind, r.subject, r.switched_on;
  end if;
  if not exists (select 1 from public.admin_nudge_preview() p
                  where p.farm_id = '3b000000-0000-4000-8000-000000000007' and p.is_test) then
    raise exception '3B FAIL: the preview leaves out the test business';
  end if;
end $$;
select public._3b_login('3b100000-0000-4000-8000-000000000009', 'aal1');
do $$ declare ok boolean := false; begin
  begin perform public.admin_nudge_preview(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception '3B FAIL: an admin without two-step read the preview'; end if;
end $$;
select public._3b_login('3b100000-0000-4000-8000-000000000001');
do $$ declare ok boolean := false; begin
  begin perform public.admin_nudge_preview(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception '3B FAIL: an owner read the preview'; end if;
end $$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', false);

-- (c) Released: one nudge per business, the right kind, to its owners only.
update public.feature_flags set released = true where key like 'nudge\_%';
select app.enqueue_customer_nudges();
do $$
declare
  v_quiet_day text := ((now() - interval '20 days') at time zone 'Africa/Johannesburg')::date::text;
  r record;
begin
  for r in
    select * from (values
      ('3b000000-0000-4000-8000-000000000001', 'trial_ending:' || (app.billing_today() + 2)::text),
      ('3b000000-0000-4000-8000-000000000002', 'setup:step1'),
      ('3b000000-0000-4000-8000-000000000003', 'quiet:' || v_quiet_day),
      ('3b000000-0000-4000-8000-000000000005', 'unused_feature:fuel'),
      ('3b000000-0000-4000-8000-000000000006', 'unused_feature:checklists'),
      ('3b000000-0000-4000-8000-000000000007', ''),
      ('3b000000-0000-4000-8000-000000000008', ''),
      ('3b000000-0000-4000-8000-000000000009', ''),
      ('3b000000-0000-4000-8000-00000000000a', 'setup:step2'),
      ('3b000000-0000-4000-8000-00000000000b', '')) as x(farm, want)
  loop
    if pg_temp.sent(r.farm::uuid) <> r.want then
      raise exception '3B FAIL: % was sent "%", expected "%"', r.farm, pg_temp.sent(r.farm::uuid), r.want;
    end if;
  end loop;
  -- Owners only: the quiet business's manager heard nothing, its owner once.
  if (select count(*) from public.notifications where farm_id = '3b000000-0000-4000-8000-000000000003' and template like 'nudge_%') <> 1
     or not exists (select 1 from public.notifications where user_id = '3b100000-0000-4000-8000-000000000003' and template = 'nudge_quiet'
                     and (payload ->> 'days')::int = 20) then
    raise exception '3B FAIL: the quiet note did not reach only the owner, with 20 days';
  end if;
  if not exists (select 1 from public.notifications where user_id = '3b100000-0000-4000-8000-000000000001'
                  and template = 'nudge_trial_ending' and payload ->> 'ends_on' = (app.billing_today() + 2)::text) then
    raise exception '3B FAIL: the trial note does not carry its end date';
  end if;
  if exists (select 1 from public.farm_nudges where farm_id::text like '3b000000-%' and owners <> 1) then
    raise exception '3B FAIL: a nudge counted the wrong number of owners';
  end if;
end $$;

-- An owner reads no business's nudge record, not even their own.
set role authenticated;
select public._3b_login('3b100000-0000-4000-8000-000000000003');
do $$ begin
  if exists (select 1 from public.farm_nudges where farm_id = '3b000000-0000-4000-8000-000000000003') then
    raise exception '3B FAIL: an owner reads farm_nudges';
  end if;
end $$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', false);

-- (d) The same night again, or any night that week: nothing more.
select app.enqueue_customer_nudges();
do $$ begin
  if (select count(*) from public.farm_nudges where farm_id::text like '3b000000-%') <> 6 then
    raise exception '3B FAIL: a second run in the same week nudged again (% rows)',
      (select count(*) from public.farm_nudges where farm_id::text like '3b000000-%');
  end if;
end $$;

-- (e) A week on: nothing is repeated. The professional business hears of the next feature; the
-- essential one has none left in its plan; the quiet one is still in the same quiet stretch.
update public.farm_nudges set sent_at = sent_at - interval '7 days' where farm_id::text like '3b000000-%';
select app.enqueue_customer_nudges();
do $$ begin
  if pg_temp.sent('3b000000-0000-4000-8000-000000000005') <> 'unused_feature:fuel,unused_feature:checklists' then
    raise exception '3B FAIL: week two for the professional business: %', pg_temp.sent('3b000000-0000-4000-8000-000000000005');
  end if;
  if (select count(*) from public.farm_nudges where farm_id::text like '3b000000-%') <> 7 then
    raise exception '3B FAIL: week two repeated a nudge (% rows)', (select count(*) from public.farm_nudges where farm_id::text like '3b000000-%');
  end if;
end $$;

-- (f) A kind turned on for the test business by name reaches it (its owner is a test account).
insert into public.farm_feature_access (farm_id, key) values ('3b000000-0000-4000-8000-000000000007', 'nudge_setup');
select app.enqueue_customer_nudges();
do $$ begin
  if pg_temp.sent('3b000000-0000-4000-8000-000000000007') <> 'setup:step1' then
    raise exception '3B FAIL: the test business, turned on by name, got "%"', pg_temp.sent('3b000000-0000-4000-8000-000000000007');
  end if;
end $$;

-- (g) A person turns their own tips back on, and only their own; a stranger with no sign-in cannot.
set role authenticated;
select public._3b_login('3b100000-0000-4000-8000-00000000000c');
select public.set_nudge_pref(true);
select pg_catalog.set_config('request.jwt.claims', '', false);
do $$ declare ok boolean := false; begin
  begin perform public.set_nudge_pref(false); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception '3B FAIL: set_nudge_pref ran with nobody signed in'; end if;
end $$;
reset role;
do $$ begin
  if not (select notify_nudges from public.users where id = '3b100000-0000-4000-8000-00000000000c') then
    raise exception '3B FAIL: the owner could not turn tips back on';
  end if;
  if has_function_privilege('anon', 'public.set_nudge_pref(boolean)', 'EXECUTE') then
    raise exception '3B FAIL: anon may call set_nudge_pref';
  end if;
end $$;
select app.enqueue_customer_nudges();
do $$ begin
  if pg_temp.sent('3b000000-0000-4000-8000-000000000009') <> 'setup:step1' then
    raise exception '3B FAIL: tips back on, the business got "%"', pg_temp.sent('3b000000-0000-4000-8000-000000000009');
  end if;
end $$;

-- (h) Nobody but the server runs the nightly function or reads the rules directly.
do $$ begin
  if has_function_privilege('authenticated', 'public.cron_enqueue_customer_nudges()', 'EXECUTE')
     or has_function_privilege('anon', 'public.cron_enqueue_customer_nudges()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.customer_nudge_candidates(boolean)', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.enqueue_customer_nudges()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.nudge_on(uuid,text)', 'EXECUTE') then
    raise exception '3B FAIL: a signed-in person may run the nudges';
  end if;
  if not has_function_privilege('service_role', 'public.cron_enqueue_customer_nudges()', 'EXECUTE') then
    raise exception '3B FAIL: the nightly run may not call it';
  end if;
end $$;

rollback;
\echo 'customer_nudges: PASS'
