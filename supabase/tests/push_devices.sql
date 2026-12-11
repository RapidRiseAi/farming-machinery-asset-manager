-- Phone notifications that work (20261211090000). Prefix 3c. Every check is scoped to this suite's
-- own ids: CI runs every suite in one database.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._3c_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._3c_login(uuid) to authenticated;

-- == Fixtures =====================================================================================
--   farm 01 with owner 01 and driver 02; partner workshop 01 with its mechanic 03 (no farm);
--   04 is an account that was switched off.
insert into public.farms (id, name, plan, status, billing_period) values
  ('3c000000-0000-4000-8000-000000000001', '3C Farm', 'professional', 'active', 'monthly');
insert into public.workshops (id, name, kind) values
  ('3c200000-0000-4000-8000-000000000001', '3C Diesel', 'mechanic');
insert into auth.users (id, email) values
  ('3c100000-0000-4000-8000-000000000001', '3c.owner@example.test'),
  ('3c100000-0000-4000-8000-000000000002', '3c.driver@example.test'),
  ('3c100000-0000-4000-8000-000000000003', '3c.mech@example.test'),
  ('3c100000-0000-4000-8000-000000000004', '3c.gone@example.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('3c100000-0000-4000-8000-000000000001', '3c000000-0000-4000-8000-000000000001', null, 'owner', '3C Owner', '3c.owner@example.test', true),
  ('3c100000-0000-4000-8000-000000000002', '3c000000-0000-4000-8000-000000000001', null, 'operator', '3C Driver', '3c.driver@example.test', true),
  ('3c100000-0000-4000-8000-000000000003', null, '3c200000-0000-4000-8000-000000000001', 'workshop', '3C Mech', '3c.mech@example.test', true),
  ('3c100000-0000-4000-8000-000000000004', '3c000000-0000-4000-8000-000000000001', null, 'operator', '3C Gone', '3c.gone@example.test', false);

-- A Firebase token as the app hands it out (letters, digits, colon, underscore, hyphen).
create function pg_temp.tok(p text) returns text language sql as $$ select 'c3TokEn_' || p || ':APA91b-' || repeat('x', 40) $$;

-- == (a) The owner registers the Android app; a browser too ======================================
set local role authenticated;
select public._3c_login('3c100000-0000-4000-8000-000000000001');
do $$
declare v uuid;
begin
  v := public.register_push_device('fcm', pg_temp.tok('phone'), null, null, 'FLEETWISE Android');
  if v is null then raise exception '(a) no id for the app device'; end if;
  perform public.register_push_device('web', 'https://fcm.googleapis.com/fcm/send/3c-browser', 'p256', 'authsecret', 'Chrome');
end $$;
reset role;
do $$
begin
  if (select count(*) from public.push_subscriptions s
       where s.user_id = '3c100000-0000-4000-8000-000000000001' and s.deleted_at is null) <> 2 then
    raise exception '(a) expected two live devices for the owner';
  end if;
  if exists (select 1 from public.push_subscriptions s
              where s.endpoint = pg_temp.tok('phone') and (s.kind <> 'fcm' or s.p256dh is not null or s.auth is not null
                    or s.farm_id is distinct from '3c000000-0000-4000-8000-000000000001')) then
    raise exception '(a) the app device was stored wrong';
  end if;
  if not exists (select 1 from public.push_subscriptions s
                  where s.endpoint = 'https://fcm.googleapis.com/fcm/send/3c-browser' and s.kind = 'web' and s.auth = 'authsecret') then
    raise exception '(a) the browser was stored wrong';
  end if;
end $$;

-- == (b) The driver signs in on the same phone: the device is now theirs ==========================
set local role authenticated;
select public._3c_login('3c100000-0000-4000-8000-000000000002');
select public.register_push_device('fcm', pg_temp.tok('phone'));
reset role;
do $$
begin
  if exists (select 1 from public.push_subscriptions s
              where s.endpoint = pg_temp.tok('phone') and s.deleted_at is null
                and s.user_id = '3c100000-0000-4000-8000-000000000001') then
    raise exception '(b) the owner still receives on the phone the driver now uses';
  end if;
  if (select count(*) from public.push_subscriptions s
       where s.endpoint = pg_temp.tok('phone') and s.deleted_at is null
         and s.user_id = '3c100000-0000-4000-8000-000000000002') <> 1 then
    raise exception '(b) the driver does not have the phone';
  end if;
  if not exists (select 1 from public.push_subscriptions s
                  where s.endpoint = 'https://fcm.googleapis.com/fcm/send/3c-browser' and s.deleted_at is null
                    and s.user_id = '3c100000-0000-4000-8000-000000000001') then
    raise exception '(b) the owner lost the browser, which nobody else took';
  end if;
end $$;

-- == (c) A partner's mechanic, with no business of their own, registers a phone ===================
set local role authenticated;
select public._3c_login('3c100000-0000-4000-8000-000000000003');
select public.register_push_device('fcm', pg_temp.tok('mech'));
reset role;
do $$
begin
  if not exists (select 1 from public.push_subscriptions s
                  where s.endpoint = pg_temp.tok('mech') and s.farm_id is null and s.deleted_at is null
                    and s.user_id = '3c100000-0000-4000-8000-000000000003') then
    raise exception '(c) the partner could not register';
  end if;
end $$;

-- == (d) Refused: no sign-in, a switched-off account, a bad device ================================
set local role authenticated;
do $$
declare v_state text;
begin
  perform set_config('request.jwt.claims', '', true);
  begin perform public.register_push_device('fcm', pg_temp.tok('anon'));
    raise exception '(d) registered with nobody signed in';
  exception when insufficient_privilege then null; end;
  begin perform public.send_test_notification();
    raise exception '(d) a test went out with nobody signed in';
  exception when insufficient_privilege then null; end;

  perform public._3c_login('3c100000-0000-4000-8000-000000000004');
  begin perform public.register_push_device('fcm', pg_temp.tok('gone'));
    raise exception '(d) a switched-off account registered';
  exception when insufficient_privilege then null; end;

  perform public._3c_login('3c100000-0000-4000-8000-000000000001');
  foreach v_state in array array['web|http://push.example/plain|k|a', 'web|https://push.example/no-keys||',
                                 'fcm|https://not-a-token.example/abcdefghijklmnop||', 'fcm|short||', 'sms|' || pg_temp.tok('x') || '||'] loop
    begin
      perform public.register_push_device(split_part(v_state, '|', 1), split_part(v_state, '|', 2),
                                          nullif(split_part(v_state, '|', 3), ''), nullif(split_part(v_state, '|', 4), ''));
      raise exception '(d) accepted a bad device: %', v_state;
    exception when invalid_parameter_value then null; end;
  end loop;
end $$;
reset role;

-- The table itself refuses a web device without keys and a token with them, whoever writes.
do $$
begin
  begin
    insert into public.push_subscriptions (farm_id, user_id, kind, endpoint, p256dh, auth)
    values ('3c000000-0000-4000-8000-000000000001', '3c100000-0000-4000-8000-000000000001', 'fcm', pg_temp.tok('keys'), 'k', 'a');
    raise exception '(d) a token with keys was stored';
  exception when check_violation then null; end;
  begin
    insert into public.push_subscriptions (farm_id, user_id, kind, endpoint)
    values ('3c000000-0000-4000-8000-000000000001', '3c100000-0000-4000-8000-000000000001', 'web', 'https://push.example/3c-nokeys');
    raise exception '(d) a browser without keys was stored';
  exception when check_violation then null; end;
end $$;

-- == (e) A test notification: once per half minute, the caller's own ==============================
set local role authenticated;
select public._3c_login('3c100000-0000-4000-8000-000000000003');
select public.send_test_notification();
do $$
begin
  begin perform public.send_test_notification();
    raise exception '(e) a second test went out within half a minute';
  exception when raise_exception then
    if sqlerrm <> 'push-test-too-soon' then raise; end if;
  end;
end $$;
select public._3c_login('3c100000-0000-4000-8000-000000000001');
select public.send_test_notification();
reset role;
do $$
begin
  if (select count(*) from public.notifications n where n.template = 'push_test'
        and n.user_id in ('3c100000-0000-4000-8000-000000000001', '3c100000-0000-4000-8000-000000000003')) <> 2 then
    raise exception '(e) expected one test each for the owner and the mechanic';
  end if;
  if not exists (select 1 from public.notifications n where n.template = 'push_test'
                  and n.user_id = '3c100000-0000-4000-8000-000000000001'
                  and n.farm_id = '3c000000-0000-4000-8000-000000000001' and n.channel = 'inapp' and n.deliver_after is null) then
    raise exception '(e) the owner''s test is not an immediate in-app notice on their business';
  end if;
  -- Half a minute later the next one is allowed.
  update public.notifications set created_at = now() - interval '31 seconds'
   where template = 'push_test' and user_id = '3c100000-0000-4000-8000-000000000001';
end $$;
set local role authenticated;
select public._3c_login('3c100000-0000-4000-8000-000000000001');
select public.send_test_notification();
reset role;

-- == (f) WhatsApp never carries a test or a tip ===================================================
do $$
declare v_src text := (select p.prosrc from pg_proc p where p.oid = 'public.whatsapp_enqueue_notifications()'::regprocedure);
begin
  if strpos(v_src, 'push_test') = 0 or strpos(v_src, 'nudge\_') = 0 then
    raise exception '(f) the WhatsApp queue does not leave out tests and tips';
  end if;
end $$;

-- == (g) Grants ===================================================================================
do $$
begin
  if has_function_privilege('anon', 'public.register_push_device(text, text, text, text, text)', 'execute')
     or has_function_privilege('anon', 'public.send_test_notification()', 'execute') then
    raise exception '(g) anon may call a device function';
  end if;
  if not has_function_privilege('authenticated', 'public.register_push_device(text, text, text, text, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.send_test_notification()', 'execute') then
    raise exception '(g) a signed-in person cannot reach the device functions';
  end if;
end $$;

-- == (h) Turning a device off: the person's own, with a plain update (20261211120000) ============
set local role authenticated;
select public._3c_login('3c100000-0000-4000-8000-000000000001');
-- Not someone else's: the driver's phone is not the owner's to switch off.
update public.push_subscriptions set deleted_at = now() where endpoint = pg_temp.tok('phone');
update public.push_subscriptions set deleted_at = now() where endpoint = 'https://fcm.googleapis.com/fcm/send/3c-browser';
reset role;
do $$
begin
  if not exists (select 1 from public.push_subscriptions s where s.endpoint = 'https://fcm.googleapis.com/fcm/send/3c-browser'
                  and s.deleted_at is not null and s.deleted_by = '3c100000-0000-4000-8000-000000000001') then
    raise exception '(h) the owner could not turn their own browser off';
  end if;
  if not exists (select 1 from public.push_subscriptions s where s.endpoint = pg_temp.tok('phone') and s.deleted_at is null
                  and s.user_id = '3c100000-0000-4000-8000-000000000002') then
    raise exception '(h) the owner switched off the driver''s phone';
  end if;
end $$;

\echo 'push_devices: PASS'
rollback;
