-- The WhatsApp assistant stays allowed for a month on a real account, and a phone reported lost
-- or stolen is blocked at once (16 December 2026, the founder's decision).
--
-- "you can keep the whatsapp test assistant at 12 hours but for acctual accounts set it as monthly
-- but have an option for report phone as stolen so it can be blocked as soon as a phone is
-- reported stolen".
--
-- Until now an OK in the app allowed the assistant for 12 hours (20261015175415), for everybody.
-- A test account keeps 12 hours; a real one gets 30 days. The number's link itself ran out after
-- 30 days from linking, so a month of assistant would have died with the link: an OK now carries
-- the link along to at least the end of the assistant's month (it never shortens it).
--
-- Because a month is a long time for a phone to answer for its owner, public.report_phone_stolen
-- blocks it in one step: the WhatsApp link ends (assistant and alerts), every sign-in of that
-- person ends except the one reporting from another device (auth.sessions; the app checks the
-- session on every page, so the phone is out on its next tap), and phone notifications to that
-- person's devices stop. The person reports their own phone; an owner or manager of a business the
-- person works in may report it for them (a worker who lost a phone tells the boss). Logged.

create or replace function app.whatsapp_assistant_span(p_user uuid, p_farm uuid) returns interval
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when coalesce((select u.is_test from public.users u where u.id = p_user), false)
      or coalesce((select f.is_test from public.farms f where f.id = p_farm), false)
    then interval '12 hours'
    else interval '30 days'
  end;
$$;
-- Only the owner-run WhatsApp functions below ask it; nobody calls it directly (it would tell anyone
-- whether some other person or business is a test account).
revoke all on function app.whatsapp_assistant_span(uuid, uuid) from public, anon, authenticated;
grant execute on function app.whatsapp_assistant_span(uuid, uuid) to service_role;
comment on function app.whatsapp_assistant_span(uuid, uuid) is
  'How long one OK allows the WhatsApp assistant: 12 hours for a test account, 30 days for a real '
  'one (20261216120000).';

alter table public.whatsapp_links
  add column if not exists stolen_reported_at timestamptz,
  add column if not exists stolen_reported_by uuid references public.users(id);

-- == Linking: the assistant's first window is the account's span ======================================
create or replace function public.whatsapp_finish_link(p_challenge uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare c public.whatsapp_link_challenges%rowtype; v_id uuid; v_span interval;
begin
  if auth.jwt()->>'fw_channel'='whatsapp' then raise exception 'Forbidden' using errcode='42501'; end if;
  perform 1 from public.users where id=auth.uid() for update;
  select * into c from public.whatsapp_link_challenges where id=p_challenge and user_id=auth.uid() for update;
  if not found or c.consumed_at is not null or c.expires_at<=now() or c.verified_at is null
     or not app.whatsapp_member(auth.uid(),c.farm_id) then
    raise exception 'Link not verified or expired' using errcode='42501';
  end if;
  perform app.require_open_farm(c.farm_id, true);
  -- A number cannot be silently stolen from another account, even after expiry.
  if exists(select 1 from public.whatsapp_links where phone=c.phone and user_id<>auth.uid() and revoked_at is null) then
    raise exception 'Number unavailable' using errcode='23505';
  end if;
  v_span := app.whatsapp_assistant_span(c.user_id, c.farm_id);
  update public.whatsapp_links set revoked_at=now(),conversation=null where user_id=auth.uid() and revoked_at is null;
  insert into public.whatsapp_links(user_id,farm_id,phone,notifications_enabled,assistant_enabled,assistant_until,expires_at)
    values(c.user_id,c.farm_id,c.phone,c.notifications_enabled,c.assistant_enabled,
           now()+v_span, greatest(now()+interval '30 days', now()+v_span)) returning id into v_id;
  update public.whatsapp_link_challenges set consumed_at=now() where id=c.id;
  return v_id;
end $function$;
comment on function public.whatsapp_finish_link(uuid) is
  'Links the verified number; the assistant is allowed for the account''s span (20261216120000).';

-- == An OK in the app: 12 hours on a test account, a month on a real one ===============================
create or replace function public.whatsapp_manage_link(p_action text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.jwt()->>'fw_channel'='whatsapp' or auth.uid() is null then
    raise exception 'Forbidden' using errcode='42501'; end if;
  if p_action='disconnect' then
    update public.whatsapp_links set revoked_at=now(),conversation=null where user_id=auth.uid() and revoked_at is null;
    update public.whatsapp_link_challenges set consumed_at=now() where user_id=auth.uid() and consumed_at is null;
  elsif p_action='authorize' then
    update public.whatsapp_links l
       set assistant_until=now()+app.whatsapp_assistant_span(l.user_id,l.farm_id),
           expires_at=greatest(l.expires_at, now()+app.whatsapp_assistant_span(l.user_id,l.farm_id)),
           conversation=null
     where l.user_id=auth.uid() and l.revoked_at is null and l.expires_at>now() and l.assistant_enabled
       and app.whatsapp_member(l.user_id,l.farm_id);
    if not found then raise exception 'Connection expired or unavailable' using errcode='42501'; end if;
  else raise exception 'Invalid action' using errcode='22023'; end if;
end $$;
comment on function public.whatsapp_manage_link(text) is
  'Disconnects, or allows the assistant for the account''s span: 12 hours test, 30 days real '
  '(20261216120000).';

-- The status the account page reads says which span applies, so the button can say it.
create or replace function public.whatsapp_link_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',l.id,'farmId',l.farm_id,'farmName',(select name from public.farms where id=l.farm_id),'phone',l.phone,
    'notifications',l.notifications_enabled,'assistant',l.assistant_enabled,
    'expiresAt',l.expires_at,'assistantUntil',l.assistant_until,
    'spanHours',extract(epoch from app.whatsapp_assistant_span(l.user_id,l.farm_id))::integer/3600)
  from public.whatsapp_links l where user_id=auth.uid() and revoked_at is null
    and auth.jwt()->>'fw_channel' is distinct from 'whatsapp';
$$;

-- == A phone reported lost or stolen ================================================================
create or replace function public.report_phone_stolen(p_user uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := auth.uid();
  v_target uuid := coalesce(p_user, auth.uid());
  v_session uuid;
  v_links integer := 0;
  v_devices integer := 0;
  v_sessions integer := 0;
begin
  if v_me is null or auth.jwt()->>'fw_channel' = 'whatsapp' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.users where id = v_target and deleted_at is null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Someone else's phone: an owner or manager of a business that person works in, or Rapid Rise.
  if v_target <> v_me and not app.is_rr_admin() and not exists (
       select 1 from (
         select u.farm_id as farm from public.users u where u.id = v_target and u.farm_id is not null
         union
         select m.farm_id from public.user_farm_memberships m
          where m.user_id = v_target and m.active and m.deleted_at is null
       ) f
        where app.effective_farm_role(v_me, f.farm)::text in ('owner', 'manager')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- WhatsApp: the number stops answering for this person, at once.
  update public.whatsapp_links
     set revoked_at = now(), conversation = null, stolen_reported_at = now(), stolen_reported_by = v_me
   where user_id = v_target and revoked_at is null;
  get diagnostics v_links = row_count;
  update public.whatsapp_link_challenges set consumed_at = now() where user_id = v_target and consumed_at is null;

  -- Phone notifications (browser and app) stop going to that person's devices.
  update public.push_subscriptions set deleted_at = now(), deleted_by = v_me
   where user_id = v_target and deleted_at is null;
  get diagnostics v_devices = row_count;

  -- Every sign-in ends, except the one the person is reporting from (another phone or a computer).
  if to_regclass('auth.sessions') is not null then
    begin
      v_session := nullif(auth.jwt()->>'session_id', '')::uuid;
    exception when others then v_session := null;
    end;
    execute 'delete from auth.sessions where user_id = $1 and ($2 is null or $1 <> $3 or id <> $2)'
      using v_target, v_session, v_me;
    get diagnostics v_sessions = row_count;
  end if;

  insert into public.audit_log (farm_id, user_id, entity, entity_id, action, diff)
  values ((select farm_id from public.users where id = v_target), v_me, 'phone_reported_stolen', v_target, 'update',
          jsonb_build_object('whatsapp', v_links, 'devices', v_devices, 'sessions', v_sessions,
                             'by', v_me, 'own', v_target = v_me, 'at', now()));
  return jsonb_build_object('whatsapp', v_links, 'devices', v_devices, 'sessions', v_sessions);
end $$;
revoke all on function public.report_phone_stolen(uuid) from public, anon;
grant execute on function public.report_phone_stolen(uuid) to authenticated;
comment on function public.report_phone_stolen(uuid) is
  'Blocks a lost or stolen phone at once: ends the person''s WhatsApp link, their phone notifications '
  'and every sign-in but the reporting one. The person, or an owner or manager of their business '
  '(20261216120000).';
