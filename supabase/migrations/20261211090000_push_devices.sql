-- Phone notifications that work (founder, 11 December 2026: "I WANT PUSH NOTIFICATIONS TO WORK").
--
-- Web Push has been built since 0262, but on 11 December 2026 production held no subscription at
-- all: the switch sat deep in Your account, the Android app (a WebView, which web push never
-- reaches) said "not available", and partners could not subscribe (0262 wants a farm). Alerts
-- reached only the bell. This migration:
--
--   1. lets a device be the Android app's Firebase Cloud Messaging token (`kind = 'fcm'`), beside
--      a browser's Web Push endpoint (`kind = 'web'`). An FCM token carries no keys of its own.
--   2. lets a person without a home business (a partner's staff) register a device.
--   3. registers a device through `public.register_push_device`, which hands an endpoint that
--      another login on the same phone or browser had over to the caller. Under row security the
--      app could not do that (it may only touch the caller's own rows), so the second person to
--      sign in on a shared phone got an error and the first kept receiving the alerts.
--   4. `public.send_test_notification`: "Send me a test notification", at most one a half minute.
--      In the app and as a push, never an email or a WhatsApp.
--   5. keeps tips from FLEETWISE and the test off WhatsApp (they would have gone out as the generic
--      "you have a new work notification" template).

-- == 1 and 2: the device table ====================================================================
alter table public.push_subscriptions add column if not exists kind text not null default 'web';
alter table public.push_subscriptions drop constraint if exists push_subscriptions_kind_ck;
alter table public.push_subscriptions add constraint push_subscriptions_kind_ck check (kind in ('web', 'fcm'));
alter table public.push_subscriptions alter column p256dh drop not null;
alter table public.push_subscriptions alter column auth drop not null;
alter table public.push_subscriptions alter column farm_id drop not null;
-- A browser's endpoint needs both of its keys; an FCM token has none.
alter table public.push_subscriptions drop constraint if exists push_subscriptions_keys_ck;
alter table public.push_subscriptions add constraint push_subscriptions_keys_ck check (
  (kind = 'web' and p256dh is not null and auth is not null and endpoint like 'https://%')
  or (kind = 'fcm' and p256dh is null and auth is null and endpoint !~ '^https?:')
) not valid;
alter table public.push_subscriptions validate constraint push_subscriptions_keys_ck;

-- Own rows only, as before; a device with no business is the person's own too.
alter policy "push_subs_ins" on public.push_subscriptions
  with check (((user_id = (select auth.uid())) and (farm_id is null or app.has_farm_access(farm_id))));

-- == 3: registering this device ===================================================================
create or replace function public.register_push_device(
  p_kind text, p_endpoint text, p_p256dh text default null, p_auth text default null, p_ua text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_farm uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select u.farm_id into v_farm from public.users u
   where u.id = v_uid and u.active and u.deleted_at is null;
  if not found then
    raise exception 'Not an active account' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('web', 'fcm') or p_endpoint is null
     or length(p_endpoint) < 20 or length(p_endpoint) > 4096 then
    raise exception 'Invalid device' using errcode = '22023';
  end if;
  if p_kind = 'web' and (p_endpoint !~ '^https://' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '') then
    raise exception 'Invalid device' using errcode = '22023';
  end if;
  if p_kind = 'fcm' and p_endpoint !~ '^[A-Za-z0-9:_-]+$' then
    raise exception 'Invalid device' using errcode = '22023';
  end if;

  -- Only the device itself can hand out its endpoint, so whoever signs in on it now owns it.
  update public.push_subscriptions
     set deleted_at = now(), deleted_by = v_uid
   where endpoint = p_endpoint and deleted_at is null;

  insert into public.push_subscriptions (farm_id, user_id, kind, endpoint, p256dh, auth, ua)
  values (v_farm, v_uid, p_kind, p_endpoint,
          case when p_kind = 'web' then p_p256dh end,
          case when p_kind = 'web' then p_auth end,
          left(nullif(p_ua, ''), 512))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.register_push_device(text, text, text, text, text) from public, anon;
grant execute on function public.register_push_device(text, text, text, text, text) to authenticated, service_role;

-- == 4: a test notification =======================================================================
create or replace function public.send_test_notification() returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_farm uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select u.farm_id into v_farm from public.users u
   where u.id = v_uid and u.active and u.deleted_at is null
   for update;  -- two presses at once wait here, so the half-minute rule below holds
  if not found then
    raise exception 'Not an active account' using errcode = '42501';
  end if;
  if exists (select 1 from public.notifications n
              where n.user_id = v_uid and n.template = 'push_test'
                and n.created_at > now() - interval '30 seconds') then
    raise exception 'push-test-too-soon' using errcode = 'P0001';
  end if;
  insert into public.notifications (farm_id, user_id, channel, template, payload, status)
  values (v_farm, v_uid, 'inapp', 'push_test', '{}'::jsonb, 'queued')
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.send_test_notification() from public, anon;
grant execute on function public.send_test_notification() to authenticated, service_role;

-- == 5: WhatsApp carries work, not tips or tests ==================================================
create or replace function public.whatsapp_enqueue_notifications() returns void
language sql security invoker set search_path = '' as $$
  insert into public.whatsapp_notification_delivery(notification_id,link_id)
  select n.id,l.id from public.notifications n join public.whatsapp_links l
    on l.user_id=n.user_id and l.farm_id=n.farm_id
  join public.users u on u.id=l.user_id join public.farms f on f.id=l.farm_id
  where l.revoked_at is null and l.notifications_enabled and l.expires_at>now()
    and app.whatsapp_member(l.user_id,l.farm_id)
    and n.created_at>=l.linked_at and n.created_at>now()-interval '1 day'
    and n.deleted_at is null and (n.deliver_after is null or n.deliver_after<=now())
    and (app.user_deliver_after(u.quiet_hours_start,u.quiet_hours_end,app.quiet_deliver_after(f.settings)) is null
      or app.user_deliver_after(u.quiet_hours_start,u.quiet_hours_end,app.quiet_deliver_after(f.settings))<=now())
    and n.channel='inapp'
    and n.template <> 'push_test' and n.template not like 'nudge\_%'
    and not exists(select 1 from public.whatsapp_notification_delivery d where d.notification_id=n.id)
  order by n.created_at limit 100
  on conflict(notification_id) do nothing;
$$;
