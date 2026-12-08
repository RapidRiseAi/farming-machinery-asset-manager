\set ON_ERROR_STOP on
-- A contractor is told when a customer sends them work (20261208200000): everyone active at
-- the workshop, once, on sending or on being picked later; nobody else; nothing about money.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('d8000000-0000-4000-9000-000000000001', 'Notice Farm', 'complete', 'active', 'monthly');
insert into public.workshops (id, name, kind) values
  ('d8200000-0000-4000-9000-000000000001', 'Notice Diesel', 'mechanic'),
  ('d8200000-0000-4000-9000-000000000002', 'Other Diesel', 'mechanic');
insert into auth.users (id, email) values
  ('d8100000-0000-4000-9000-000000000001', 'owner@notice.test'),
  ('d8100000-0000-4000-9000-000000000002', 'one@noticediesel.test'),
  ('d8100000-0000-4000-9000-000000000003', 'two@noticediesel.test'),
  ('d8100000-0000-4000-9000-000000000004', 'gone@noticediesel.test'),
  ('d8100000-0000-4000-9000-000000000005', 'quiet@noticediesel.test'),
  ('d8100000-0000-4000-9000-000000000006', 'other@otherdiesel.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('d8100000-0000-4000-9000-000000000001', 'd8000000-0000-4000-9000-000000000001', null, 'owner', 'Owner', 'owner@notice.test', true),
  ('d8100000-0000-4000-9000-000000000002', null, 'd8200000-0000-4000-9000-000000000001', 'workshop', 'One', 'one@noticediesel.test', true),
  ('d8100000-0000-4000-9000-000000000003', null, 'd8200000-0000-4000-9000-000000000001', 'workshop', 'Two', 'two@noticediesel.test', true),
  ('d8100000-0000-4000-9000-000000000004', null, 'd8200000-0000-4000-9000-000000000001', 'workshop', 'Gone', 'gone@noticediesel.test', false),
  ('d8100000-0000-4000-9000-000000000005', null, 'd8200000-0000-4000-9000-000000000001', 'workshop', 'Quiet', 'quiet@noticediesel.test', true),
  ('d8100000-0000-4000-9000-000000000006', null, 'd8200000-0000-4000-9000-000000000002', 'workshop', 'Other', 'other@otherdiesel.test', true);
update public.users set notify_inapp = false where id = 'd8100000-0000-4000-9000-000000000005';
insert into public.workshop_links (workshop_id, farm_id, status) values
  ('d8200000-0000-4000-9000-000000000001', 'd8000000-0000-4000-9000-000000000001', 'active'),
  ('d8200000-0000-4000-9000-000000000002', 'd8000000-0000-4000-9000-000000000001', 'active');
insert into public.machines (id, farm_id, name, type, meter_type, status, public_token) values
  ('d8300000-0000-4000-9000-000000000001', 'd8000000-0000-4000-9000-000000000001', 'Notice tractor', 'tractor', 'hours', 'active', 'd8900000-0000-4000-9000-000000000001');

-- (a) The trigger function is not callable from the API.
do $t$
begin
  if has_function_privilege('authenticated', 'app.work_request_notify_provider()', 'EXECUTE')
     or has_function_privilege('anon', 'app.work_request_notify_provider()', 'EXECUTE') then
    raise exception 'the work request notice trigger function is callable from the API';
  end if;
end $t$;

-- (b) Sent to a contractor when made: each active person there who takes notices, once.
insert into public.work_requests (id, farm_id, machine_id, workshop_id, title, kind, priority) values
  ('d8400000-0000-4000-9000-000000000001', 'd8000000-0000-4000-9000-000000000001', 'd8300000-0000-4000-9000-000000000001',
   'd8200000-0000-4000-9000-000000000001', 'Hydraulics leak', 'repair', 'urgent');
do $t$
declare n record;
begin
  if (select count(*) from public.notifications where template = 'work_request_new_partner'
        and payload->>'work_request_id' = 'd8400000-0000-4000-9000-000000000001') <> 2 then
    raise exception 'expected two notices (the two active people who take them), got %',
      (select count(*) from public.notifications where template = 'work_request_new_partner');
  end if;
  -- Scoped to this request: on CI every suite shares one database, and earlier suites send
  -- work to contractors of their own.
  if exists (select 1 from public.notifications where template = 'work_request_new_partner'
               and payload->>'work_request_id' = 'd8400000-0000-4000-9000-000000000001'
               and user_id not in ('d8100000-0000-4000-9000-000000000002', 'd8100000-0000-4000-9000-000000000003')) then
    raise exception 'someone outside the contractor''s active people was told';
  end if;
  select * into n from public.notifications where template = 'work_request_new_partner'
    and user_id = 'd8100000-0000-4000-9000-000000000002';
  if n.payload->>'customer' <> 'Notice Farm' or n.payload->>'machine_name' <> 'Notice tractor'
     or n.payload->>'kind' <> 'repair' or n.payload->>'priority' <> 'urgent'
     or n.farm_id is distinct from 'd8000000-0000-4000-9000-000000000001' or n.channel is distinct from 'inapp' then
    raise exception 'the notice does not describe the request: %', row_to_json(n);
  end if;
  if exists (select 1 from jsonb_object_keys(n.payload) k where k like '%\_cents' escape '\' or k in ('amount', 'cost', 'total')) then
    raise exception 'the notice carries money';
  end if;
end $t$;

-- (c) The contractor can read it under their own session, cost policy and all.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"d8100000-0000-4000-9000-000000000002","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if not exists (select 1 from public.notifications where template = 'work_request_new_partner') then
    raise exception 'the contractor cannot read the notice about their new work';
  end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);

-- (d) Made without a contractor: nobody is told until one is picked, then they are, once;
-- editing the request afterwards tells nobody again.
insert into public.work_requests (id, farm_id, machine_id, workshop_id, title) values
  ('d8400000-0000-4000-9000-000000000002', 'd8000000-0000-4000-9000-000000000001', 'd8300000-0000-4000-9000-000000000001',
   null, 'Service due');
do $t$
begin
  if exists (select 1 from public.notifications where payload->>'work_request_id' = 'd8400000-0000-4000-9000-000000000002') then
    raise exception 'a request with no contractor told someone';
  end if;
end $t$;
update public.work_requests set workshop_id = 'd8200000-0000-4000-9000-000000000002'
 where id = 'd8400000-0000-4000-9000-000000000002';
update public.work_requests set title = 'Service due, 500 hours' where id = 'd8400000-0000-4000-9000-000000000002';
update public.work_requests set workshop_id = 'd8200000-0000-4000-9000-000000000002'
 where id = 'd8400000-0000-4000-9000-000000000002';
do $t$
begin
  if (select count(*) from public.notifications where template = 'work_request_new_partner'
        and payload->>'work_request_id' = 'd8400000-0000-4000-9000-000000000002') <> 1
     or not exists (select 1 from public.notifications where template = 'work_request_new_partner'
        and payload->>'work_request_id' = 'd8400000-0000-4000-9000-000000000002'
        and user_id = 'd8100000-0000-4000-9000-000000000006') then
    raise exception 'picking a contractor later did not tell them exactly once';
  end if;
end $t$;

-- (e) Work that is no longer being asked for (closed) tells nobody.
insert into public.work_requests (id, farm_id, machine_id, workshop_id, title) values
  ('d8400000-0000-4000-9000-000000000003', 'd8000000-0000-4000-9000-000000000001', 'd8300000-0000-4000-9000-000000000001',
   null, 'Closed before sending');
update public.work_requests set status = 'closed' where id = 'd8400000-0000-4000-9000-000000000003';
update public.work_requests set workshop_id = 'd8200000-0000-4000-9000-000000000001'
 where id = 'd8400000-0000-4000-9000-000000000003';
do $t$
begin
  if exists (select 1 from public.notifications where payload->>'work_request_id' = 'd8400000-0000-4000-9000-000000000003'
               and template = 'work_request_new_partner') then
    raise exception 'a contractor was told about closed work';
  end if;
end $t$;

-- (f) The customer's own people are not sent the contractor's notice.
do $t$
begin
  if exists (select 1 from public.notifications where template = 'work_request_new_partner'
               and user_id = 'd8100000-0000-4000-9000-000000000001') then
    raise exception 'the customer was sent the contractor''s notice';
  end if;
end $t$;

rollback;
\echo 'work_request_partner_notice: PASS'
