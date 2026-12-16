-- The WhatsApp assistant: 12 hours on a test account, a month on a real one; a phone reported lost or
-- stolen is blocked at once (20261216120000). Prefix 5ab. Every check is scoped to this suite's ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select set_config('request.jwt.claims','',true);

create function pg_temp.login(p_user uuid, p_session uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', p_user, 'role', 'authenticated',
    'session_id', p_session))::text, true);
$$;
create function pg_temp.raises(p_sql text, p_like text) returns boolean language plpgsql as $$
begin execute p_sql; return false; exception when others then return sqlerrm like p_like; end $$;
grant execute on function pg_temp.login(uuid, uuid) to authenticated;
grant execute on function pg_temp.raises(text, text) to authenticated;

-- A stand-in for Supabase's sign-in sessions where the test database has none.
do $$ begin
  if to_regclass('auth.sessions') is null then
    create table auth.sessions (id uuid primary key, user_id uuid not null);
  end if;
end $$;

insert into public.farms(id,name,plan,status) values
 ('5ab00000-0000-4000-8000-000000000001','Stolen phone farm','complete','active'),
 ('5ab00000-0000-4000-8000-000000000002','Farm next door','complete','active');
insert into public.farms(id,name,plan,status,is_test) values
 ('5ab00000-0000-4000-8000-000000000003','Stolen phone test farm','complete','active',true);
insert into auth.users(id,email) values
 ('5ab10000-0000-4000-8000-000000000001','5ab.owner@example.test'),
 ('5ab10000-0000-4000-8000-000000000002','5ab.manager@example.test'),
 ('5ab10000-0000-4000-8000-000000000003','5ab.driver@example.test'),
 ('5ab10000-0000-4000-8000-000000000004','5ab.neighbour@example.test'),
 ('5ab10000-0000-4000-8000-000000000005','5ab.test@example.test');
insert into public.users(id,farm_id,role,name,email,active) values
 ('5ab10000-0000-4000-8000-000000000001','5ab00000-0000-4000-8000-000000000001','owner','5ab owner','5ab.owner@example.test',true),
 ('5ab10000-0000-4000-8000-000000000002','5ab00000-0000-4000-8000-000000000001','manager','5ab manager','5ab.manager@example.test',true),
 ('5ab10000-0000-4000-8000-000000000003','5ab00000-0000-4000-8000-000000000001','operator','5ab driver','5ab.driver@example.test',true),
 ('5ab10000-0000-4000-8000-000000000004','5ab00000-0000-4000-8000-000000000002','owner','5ab neighbour','5ab.neighbour@example.test',true),
 ('5ab10000-0000-4000-8000-000000000005','5ab00000-0000-4000-8000-000000000003','owner','5ab test owner','5ab.test@example.test',true);

-- Link a number through the real flow: begin, the message arrives, finish.
create function pg_temp.link(p_user uuid, p_farm uuid, p_phone text, p_hash text) returns void language plpgsql as $$
declare c uuid;
begin
  perform pg_temp.login(p_user);
  execute 'set local role authenticated';
  c := public.whatsapp_begin_link(p_farm, p_phone, p_hash, true, true);
  execute 'reset role';
  perform public.whatsapp_verify_link(p_hash, p_phone);
  execute 'set local role authenticated';
  perform public.whatsapp_finish_link(c);
  execute 'reset role';
end $$;

select pg_temp.link('5ab10000-0000-4000-8000-000000000003','5ab00000-0000-4000-8000-000000000001','27825550003',repeat('3',64));
select pg_temp.link('5ab10000-0000-4000-8000-000000000005','5ab00000-0000-4000-8000-000000000003','27825550005',repeat('5',64));

-- (a) A real account's assistant is allowed for a month, a test account's for 12 hours.
do $$ begin
  if (select assistant_until between now() + interval '29 days' and now() + interval '31 days'
        and expires_at >= assistant_until
        from public.whatsapp_links where user_id = '5ab10000-0000-4000-8000-000000000003' and revoked_at is null) is not true then
    raise exception 'STOLEN PHONE FAIL: a real account''s WhatsApp assistant is not allowed for a month';
  end if;
  if (select assistant_until between now() + interval '11 hours' and now() + interval '13 hours'
        from public.whatsapp_links where user_id = '5ab10000-0000-4000-8000-000000000005' and revoked_at is null) is not true then
    raise exception 'STOLEN PHONE FAIL: a test account''s WhatsApp assistant is not 12 hours';
  end if;
end $$;

-- (b) An OK renews the month and carries the number's link to its end.
update public.whatsapp_links set assistant_until = now() + interval '1 hour', expires_at = now() + interval '2 days'
 where user_id = '5ab10000-0000-4000-8000-000000000003' and revoked_at is null;
select pg_temp.login('5ab10000-0000-4000-8000-000000000003');
set local role authenticated;
select public.whatsapp_manage_link('authorize');
do $$ begin
  if (public.whatsapp_link_status()->>'spanHours')::int <> 720 then
    raise exception 'STOLEN PHONE FAIL: the status does not say a month for a real account';
  end if;
end $$;
reset role;
do $$ begin
  if (select assistant_until > now() + interval '29 days' and expires_at >= assistant_until
        from public.whatsapp_links where user_id = '5ab10000-0000-4000-8000-000000000003' and revoked_at is null) is not true then
    raise exception 'STOLEN PHONE FAIL: an OK did not renew the month, or the link ends before it';
  end if;
end $$;

-- (b2) The person chooses how long (20261216140000): a week, then 12 hours; anything else is the default.
select pg_temp.login('5ab10000-0000-4000-8000-000000000003');
set local role authenticated;
select public.whatsapp_manage_link('authorize', 168);
do $$ begin
  if (public.whatsapp_link_status()->>'assistantHours')::int <> 168 then
    raise exception 'STOLEN PHONE FAIL: the chosen week is not remembered';
  end if;
end $$;
reset role;
do $$ begin
  if (select assistant_until between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour'
        and expires_at >= now() + interval '29 days'
        from public.whatsapp_links where user_id = '5ab10000-0000-4000-8000-000000000003' and revoked_at is null) is not true then
    raise exception 'STOLEN PHONE FAIL: a chosen week is not a week, or the link was cut short';
  end if;
end $$;
set local role authenticated;
select public.whatsapp_manage_link('authorize', 12);
select public.whatsapp_manage_link('authorize', 5);
reset role;
do $$ begin
  if (select assistant_hours = 720 and assistant_until > now() + interval '29 days'
        from public.whatsapp_links where user_id = '5ab10000-0000-4000-8000-000000000003' and revoked_at is null) is not true then
    raise exception 'STOLEN PHONE FAIL: a length that is not offered was not replaced by the account default';
  end if;
end $$;

-- The driver's phone and browser get notifications, and the driver is signed in on two devices.
insert into public.push_subscriptions(farm_id,user_id,endpoint,p256dh,auth) values
 ('5ab00000-0000-4000-8000-000000000001','5ab10000-0000-4000-8000-000000000003','https://push.example.test/5ab-phone','k','a'),
 ('5ab00000-0000-4000-8000-000000000001','5ab10000-0000-4000-8000-000000000003','https://push.example.test/5ab-pc','k','a'),
 ('5ab00000-0000-4000-8000-000000000001','5ab10000-0000-4000-8000-000000000001','https://push.example.test/5ab-owner','k','a');
insert into auth.sessions(id,user_id) values
 ('5ab20000-0000-4000-8000-000000000001','5ab10000-0000-4000-8000-000000000003'),
 ('5ab20000-0000-4000-8000-000000000002','5ab10000-0000-4000-8000-000000000003'),
 ('5ab20000-0000-4000-8000-000000000003','5ab10000-0000-4000-8000-000000000001');

-- (c) Not anybody may report someone's phone: not another business's owner, and not a driver
-- reporting the owner's.
set local role authenticated;
select pg_temp.login('5ab10000-0000-4000-8000-000000000004');
do $$ begin
  if not pg_temp.raises($q$select public.report_phone_stolen('5ab10000-0000-4000-8000-000000000003')$q$, '%forbidden%') then
    raise exception 'STOLEN PHONE FAIL: another business''s owner blocked our driver''s phone';
  end if;
end $$;
select pg_temp.login('5ab10000-0000-4000-8000-000000000003');
do $$ begin
  if not pg_temp.raises($q$select public.report_phone_stolen('5ab10000-0000-4000-8000-000000000001')$q$, '%forbidden%') then
    raise exception 'STOLEN PHONE FAIL: a driver blocked the owner''s phone';
  end if;
end $$;
reset role;

-- (d) The manager reports the driver's phone: WhatsApp, notifications and every sign-in end at once.
select pg_temp.login('5ab10000-0000-4000-8000-000000000002');
set local role authenticated;
do $$ declare r jsonb; begin
  r := public.report_phone_stolen('5ab10000-0000-4000-8000-000000000003');
  if (r->>'whatsapp')::int <> 1 or (r->>'devices')::int <> 2 or (r->>'sessions')::int <> 2 then
    raise exception 'STOLEN PHONE FAIL: the manager''s report did not end everything: %', r;
  end if;
end $$;
reset role;
do $$ begin
  if exists (select 1 from public.whatsapp_links where user_id = '5ab10000-0000-4000-8000-000000000003' and revoked_at is null)
     or (select stolen_reported_by from public.whatsapp_links where user_id = '5ab10000-0000-4000-8000-000000000003'
          order by linked_at desc limit 1) <> '5ab10000-0000-4000-8000-000000000002' then
    raise exception 'STOLEN PHONE FAIL: the WhatsApp link was not ended and marked as reported';
  end if;
  if exists (select 1 from public.push_subscriptions where user_id = '5ab10000-0000-4000-8000-000000000003' and deleted_at is null) then
    raise exception 'STOLEN PHONE FAIL: notifications still go to the reported person''s devices';
  end if;
  if exists (select 1 from auth.sessions where user_id = '5ab10000-0000-4000-8000-000000000003') then
    raise exception 'STOLEN PHONE FAIL: the reported person is still signed in';
  end if;
  if not exists (select 1 from auth.sessions where id = '5ab20000-0000-4000-8000-000000000003')
     or not exists (select 1 from public.push_subscriptions where endpoint = 'https://push.example.test/5ab-owner' and deleted_at is null) then
    raise exception 'STOLEN PHONE FAIL: someone else''s sign-in or device was touched';
  end if;
  if not exists (select 1 from public.audit_log where entity = 'phone_reported_stolen'
                  and entity_id = '5ab10000-0000-4000-8000-000000000003' and user_id = '5ab10000-0000-4000-8000-000000000002') then
    raise exception 'STOLEN PHONE FAIL: the report is not in the audit log';
  end if;
end $$;

-- (e) The owner reports their own phone from the computer: the computer stays signed in.
insert into auth.sessions(id,user_id) values ('5ab20000-0000-4000-8000-000000000004','5ab10000-0000-4000-8000-000000000001');
select pg_temp.login('5ab10000-0000-4000-8000-000000000001', '5ab20000-0000-4000-8000-000000000004');
set local role authenticated;
select public.report_phone_stolen();
reset role;
do $$ begin
  if exists (select 1 from auth.sessions where id = '5ab20000-0000-4000-8000-000000000003') then
    raise exception 'STOLEN PHONE FAIL: the stolen phone''s sign-in survived its owner''s report';
  end if;
  if not exists (select 1 from auth.sessions where id = '5ab20000-0000-4000-8000-000000000004') then
    raise exception 'STOLEN PHONE FAIL: reporting from the computer signed the computer out too';
  end if;
end $$;

-- (f) Not from WhatsApp itself, and not without signing in.
select set_config('request.jwt.claims', jsonb_build_object('sub','5ab10000-0000-4000-8000-000000000001','role','authenticated',
  'fw_channel','whatsapp')::text, true);
set local role authenticated;
do $$ begin
  if not pg_temp.raises($q$select public.report_phone_stolen()$q$, '%forbidden%') then
    raise exception 'STOLEN PHONE FAIL: WhatsApp itself could report a phone stolen';
  end if;
end $$;
reset role;
do $$ begin
  if has_function_privilege('anon', 'public.report_phone_stolen(uuid)', 'EXECUTE') then
    raise exception 'STOLEN PHONE FAIL: a signed-out caller may report a phone stolen';
  end if;
end $$;

\echo 'whatsapp_stolen_phone: PASS'
rollback;
