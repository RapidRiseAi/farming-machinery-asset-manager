-- People choose how long WhatsApp may answer for them (16 December 2026, the founder: "can we have
-- the people choose themselves how long the whatsapp stays linked").
--
-- 20261216120000 fixed one OK at 30 days on a real account and 12 hours on a test one. Now the
-- person picks, when linking and at each OK: 12 hours, a day, a week or a month. Leaving it out
-- keeps the account's default (a month real, 12 hours test). What runs out is the ASSISTANT's
-- permission: the next message after it gets the existing "allow again in FLEETWISE" reply with the
-- link (worker.ts, whatsapp.needsAuthorize), never silence. The number stays linked for alerts and
-- for that reply; each OK carries the link at least 30 days on, and Disconnect, STOP or a phone
-- reported stolen end it at once. Only these four lengths are accepted (the choice is stored, so
-- the page shows it next time).
--
-- Both functions gain a defaulted p_hours: the deployed app's calls (p_action; p_challenge) resolve
-- to them unchanged (PostgREST resolves by argument name).

alter table public.whatsapp_links add column if not exists assistant_hours integer;
alter table public.whatsapp_links drop constraint if exists whatsapp_links_assistant_hours_ck;
alter table public.whatsapp_links add constraint whatsapp_links_assistant_hours_ck
  check (assistant_hours is null or assistant_hours in (12, 24, 168, 720));

create or replace function app.whatsapp_pick_span(p_hours integer, p_user uuid, p_farm uuid) returns interval
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_hours in (12, 24, 168, 720) then make_interval(hours => p_hours)
              else app.whatsapp_assistant_span(p_user, p_farm) end;
$$;
revoke all on function app.whatsapp_pick_span(integer, uuid, uuid) from public, anon, authenticated;
grant execute on function app.whatsapp_pick_span(integer, uuid, uuid) to service_role;
comment on function app.whatsapp_pick_span(integer, uuid, uuid) is
  'The assistant''s window the person chose (12, 24, 168 or 720 hours), else the account''s default '
  '(20261216140000).';

-- == Linking ==========================================================================================
drop function if exists public.whatsapp_finish_link(uuid);
create or replace function public.whatsapp_finish_link(p_challenge uuid, p_hours integer default null)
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
  v_span := app.whatsapp_pick_span(p_hours, c.user_id, c.farm_id);
  update public.whatsapp_links set revoked_at=now(),conversation=null where user_id=auth.uid() and revoked_at is null;
  insert into public.whatsapp_links(user_id,farm_id,phone,notifications_enabled,assistant_enabled,assistant_until,expires_at,assistant_hours)
    values(c.user_id,c.farm_id,c.phone,c.notifications_enabled,c.assistant_enabled,
           now()+v_span, greatest(now()+interval '30 days', now()+v_span),
           (extract(epoch from v_span)/3600)::integer) returning id into v_id;
  update public.whatsapp_link_challenges set consumed_at=now() where id=c.id;
  return v_id;
end $function$;
revoke all on function public.whatsapp_finish_link(uuid, integer) from public, anon;
grant execute on function public.whatsapp_finish_link(uuid, integer) to authenticated;
comment on function public.whatsapp_finish_link(uuid, integer) is
  'Links the verified number; the assistant may answer for the length the person chose '
  '(20261216140000).';

-- == An OK in the app, for the length chosen ===========================================================
drop function if exists public.whatsapp_manage_link(text);
create or replace function public.whatsapp_manage_link(p_action text, p_hours integer default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.jwt()->>'fw_channel'='whatsapp' or auth.uid() is null then
    raise exception 'Forbidden' using errcode='42501'; end if;
  if p_action='disconnect' then
    update public.whatsapp_links set revoked_at=now(),conversation=null where user_id=auth.uid() and revoked_at is null;
    update public.whatsapp_link_challenges set consumed_at=now() where user_id=auth.uid() and consumed_at is null;
  elsif p_action='authorize' then
    update public.whatsapp_links l
       set assistant_until=now()+app.whatsapp_pick_span(p_hours,l.user_id,l.farm_id),
           expires_at=greatest(l.expires_at, now()+interval '30 days', now()+app.whatsapp_pick_span(p_hours,l.user_id,l.farm_id)),
           assistant_hours=(extract(epoch from app.whatsapp_pick_span(p_hours,l.user_id,l.farm_id))/3600)::integer,
           conversation=null
     where l.user_id=auth.uid() and l.revoked_at is null and l.expires_at>now() and l.assistant_enabled
       and app.whatsapp_member(l.user_id,l.farm_id);
    if not found then raise exception 'Connection expired or unavailable' using errcode='42501'; end if;
  else raise exception 'Invalid action' using errcode='22023'; end if;
end $$;
revoke all on function public.whatsapp_manage_link(text, integer) from public, anon;
grant execute on function public.whatsapp_manage_link(text, integer) to authenticated;
comment on function public.whatsapp_manage_link(text, integer) is
  'Disconnects, or allows the assistant for the length the person chose (12 hours, a day, a week, '
  'a month; else the account''s default), carrying the link at least 30 days on (20261216140000).';

-- The status says what was chosen, so the page offers it again.
create or replace function public.whatsapp_link_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',l.id,'farmId',l.farm_id,'farmName',(select name from public.farms where id=l.farm_id),'phone',l.phone,
    'notifications',l.notifications_enabled,'assistant',l.assistant_enabled,
    'expiresAt',l.expires_at,'assistantUntil',l.assistant_until,
    'spanHours',extract(epoch from app.whatsapp_assistant_span(l.user_id,l.farm_id))::integer/3600,
    'assistantHours',l.assistant_hours)
  from public.whatsapp_links l where user_id=auth.uid() and revoked_at is null
    and auth.jwt()->>'fw_channel' is distinct from 'whatsapp';
$$;
