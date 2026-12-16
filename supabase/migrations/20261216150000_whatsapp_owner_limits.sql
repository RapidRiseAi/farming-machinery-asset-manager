-- The owner decides how long WhatsApp may answer, for themselves and for their team (16 December
-- 2026, the founder): "make sure the options for setting how long the connections stay active can be
-- custom and indefinite if its the main user and then the main user must be able to decide what the
-- max is for the employee accounts ... some businesses may have good device security and not want to
-- deal with re connecting but it should only be at their own risk".
--
-- * Any length from 1 hour to a year (8760 hours), or 0 = no end.
-- * The owner of the business may choose any of them for their own number. No end needs the person
--   to accept the risk in so many words (p_accept_risk); the moment is kept on the link.
-- * Everyone else is held to the business's limit, farms.whatsapp_staff_max_hours: null = a month
--   (the default), N = at most N hours, 0 = no limit, which only an owner sets and only by accepting
--   the risk for the business (kept with who and when). A longer choice is cut to the limit.
-- * Lowering the limit shortens the team's current windows at once (never the owner's).
-- "No end" is stored as the year 9999, so every comparison (SQL and the app's Date.parse) still works.

alter table public.farms
  add column if not exists whatsapp_staff_max_hours integer,
  add column if not exists whatsapp_staff_risk_at timestamptz,
  add column if not exists whatsapp_staff_risk_by uuid references public.users(id);
alter table public.farms drop constraint if exists farms_whatsapp_staff_max_ck;
alter table public.farms add constraint farms_whatsapp_staff_max_ck
  check (whatsapp_staff_max_hours is null or whatsapp_staff_max_hours between 0 and 8760);
alter table public.farms drop constraint if exists farms_whatsapp_staff_risk_ck;
alter table public.farms add constraint farms_whatsapp_staff_risk_ck
  check (whatsapp_staff_max_hours is distinct from 0 or whatsapp_staff_risk_at is not null);

alter table public.whatsapp_links drop constraint if exists whatsapp_links_assistant_hours_ck;
alter table public.whatsapp_links add constraint whatsapp_links_assistant_hours_ck
  check (assistant_hours is null or assistant_hours between 0 and 8760);
alter table public.whatsapp_links add column if not exists risk_accepted_at timestamptz;

-- Is this person an owner of this business? For any person (the limit applies to links of others).
create or replace function app.whatsapp_is_owner(p_user uuid, p_farm uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.user_farm_memberships m
                  where m.user_id = p_user and m.farm_id = p_farm and m.active and m.deleted_at is null
                    and m.role = 'owner')
      or (not exists (select 1 from public.user_farm_memberships m
                       where m.user_id = p_user and m.farm_id = p_farm and m.deleted_at is null)
          and exists (select 1 from public.users u
                       where u.id = p_user and u.farm_id = p_farm and u.role = 'owner' and u.active and u.deleted_at is null));
$$;
revoke all on function app.whatsapp_is_owner(uuid, uuid) from public, anon, authenticated;
grant execute on function app.whatsapp_is_owner(uuid, uuid) to service_role;

-- The hours a person may have: what they asked for, within what they are allowed. 0 = no end.
create or replace function app.whatsapp_allowed_hours(p_user uuid, p_farm uuid, p_hours integer, p_accept_risk boolean)
returns integer
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_default integer := (extract(epoch from app.whatsapp_assistant_span(p_user, p_farm)) / 3600)::integer;
  v_h integer := coalesce(p_hours, v_default);
  v_max integer;
begin
  if v_h < 0 or v_h > 8760 then v_h := v_default; end if;
  if not app.whatsapp_is_owner(p_user, p_farm) then
    v_max := coalesce((select whatsapp_staff_max_hours from public.farms where id = p_farm), 720);
    if v_max > 0 and (v_h = 0 or v_h > v_max) then v_h := v_max; end if;
  end if;
  if v_h = 0 and not coalesce(p_accept_risk, false) then
    raise exception 'whatsapp-risk-not-accepted' using errcode = '22023',
      detail = 'No end means anyone holding the phone can use FLEETWISE through WhatsApp until it is disconnected or reported stolen.';
  end if;
  return v_h;
end $$;
revoke all on function app.whatsapp_allowed_hours(uuid, uuid, integer, boolean) from public, anon, authenticated;
grant execute on function app.whatsapp_allowed_hours(uuid, uuid, integer, boolean) to service_role;

create or replace function app.whatsapp_until(p_hours integer) returns timestamptz
language sql stable set search_path = public, pg_temp as $$
  select case when p_hours = 0 then timestamptz '9999-12-31 00:00:00+00' else now() + make_interval(hours => p_hours) end;
$$;
revoke all on function app.whatsapp_until(integer) from public, anon, authenticated;
grant execute on function app.whatsapp_until(integer) to service_role;

-- == Linking ==========================================================================================
drop function if exists public.whatsapp_finish_link(uuid, integer);
create or replace function public.whatsapp_finish_link(p_challenge uuid, p_hours integer default null, p_accept_risk boolean default false)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare c public.whatsapp_link_challenges%rowtype; v_id uuid; v_h integer; v_until timestamptz;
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
  v_h := app.whatsapp_allowed_hours(c.user_id, c.farm_id, p_hours, p_accept_risk);
  v_until := app.whatsapp_until(v_h);
  update public.whatsapp_links set revoked_at=now(),conversation=null where user_id=auth.uid() and revoked_at is null;
  insert into public.whatsapp_links(user_id,farm_id,phone,notifications_enabled,assistant_enabled,assistant_until,expires_at,assistant_hours,risk_accepted_at)
    values(c.user_id,c.farm_id,c.phone,c.notifications_enabled,c.assistant_enabled,
           v_until, greatest(now()+interval '30 days', v_until), v_h, case when v_h = 0 then now() end) returning id into v_id;
  update public.whatsapp_link_challenges set consumed_at=now() where id=c.id;
  return v_id;
end $function$;
revoke all on function public.whatsapp_finish_link(uuid, integer, boolean) from public, anon;
grant execute on function public.whatsapp_finish_link(uuid, integer, boolean) to authenticated;
comment on function public.whatsapp_finish_link(uuid, integer, boolean) is
  'Links the verified number for the length chosen, within the business''s limit; no end needs the '
  'risk accepted (20261216150000).';

-- == An OK in the app ==================================================================================
drop function if exists public.whatsapp_manage_link(text, integer);
create or replace function public.whatsapp_manage_link(p_action text, p_hours integer default null, p_accept_risk boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
declare l public.whatsapp_links%rowtype; v_h integer; v_until timestamptz;
begin
  if auth.jwt()->>'fw_channel'='whatsapp' or auth.uid() is null then
    raise exception 'Forbidden' using errcode='42501'; end if;
  if p_action='disconnect' then
    update public.whatsapp_links set revoked_at=now(),conversation=null where user_id=auth.uid() and revoked_at is null;
    update public.whatsapp_link_challenges set consumed_at=now() where user_id=auth.uid() and consumed_at is null;
  elsif p_action='authorize' then
    select * into l from public.whatsapp_links x
     where x.user_id=auth.uid() and x.revoked_at is null and x.expires_at>now() and x.assistant_enabled
       and app.whatsapp_member(x.user_id,x.farm_id)
     for update;
    if not found then raise exception 'Connection expired or unavailable' using errcode='42501'; end if;
    v_h := app.whatsapp_allowed_hours(l.user_id, l.farm_id, p_hours, p_accept_risk);
    v_until := app.whatsapp_until(v_h);
    update public.whatsapp_links
       set assistant_until=v_until,
           expires_at=greatest(expires_at, now()+interval '30 days', v_until),
           assistant_hours=v_h,
           risk_accepted_at=case when v_h = 0 then now() end,
           conversation=null
     where id=l.id;
  else raise exception 'Invalid action' using errcode='22023'; end if;
end $$;
revoke all on function public.whatsapp_manage_link(text, integer, boolean) from public, anon;
grant execute on function public.whatsapp_manage_link(text, integer, boolean) to authenticated;
comment on function public.whatsapp_manage_link(text, integer, boolean) is
  'Disconnects, or allows the assistant for the length chosen within the business''s limit; no end '
  'needs the risk accepted (20261216150000).';

-- == The business's limit for its team ================================================================
create or replace function public.set_whatsapp_staff_limit(p_farm uuid, p_hours integer, p_accept_risk boolean default false)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or auth.jwt()->>'fw_channel' = 'whatsapp' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not app.is_rr_admin() and coalesce(app.effective_farm_role(auth.uid(), p_farm)::text, '') <> 'owner' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform app.require_open_farm(p_farm, true);
  if p_hours is not null and (p_hours < 0 or p_hours > 8760) then
    raise exception 'whatsapp-limit-invalid' using errcode = '22023';
  end if;
  if p_hours = 0 and not coalesce(p_accept_risk, false) then
    raise exception 'whatsapp-risk-not-accepted' using errcode = '22023';
  end if;
  update public.farms
     set whatsapp_staff_max_hours = p_hours,
         whatsapp_staff_risk_at = case when p_hours = 0 then now() end,
         whatsapp_staff_risk_by = case when p_hours = 0 then auth.uid() end
   where id = p_farm;
  -- A lower limit applies at once to the team's current windows (never to an owner's own).
  if p_hours is distinct from 0 then
    update public.whatsapp_links l
       set assistant_until = least(l.assistant_until, now() + make_interval(hours => coalesce(p_hours, 720))),
           assistant_hours = least(case when l.assistant_hours = 0 then 8760 else coalesce(l.assistant_hours, 8760) end, coalesce(p_hours, 720)),
           risk_accepted_at = null
     where l.farm_id = p_farm and l.revoked_at is null and not app.whatsapp_is_owner(l.user_id, l.farm_id)
       and l.assistant_until > now() + make_interval(hours => coalesce(p_hours, 720));
  end if;
  insert into public.audit_log (farm_id, user_id, entity, entity_id, action, diff)
  values (p_farm, auth.uid(), 'whatsapp_staff_limit', p_farm, 'update',
          jsonb_build_object('hours', p_hours, 'risk_accepted', p_hours = 0, 'at', now()));
end $$;
revoke all on function public.set_whatsapp_staff_limit(uuid, integer, boolean) from public, anon;
grant execute on function public.set_whatsapp_staff_limit(uuid, integer, boolean) to authenticated;
comment on function public.set_whatsapp_staff_limit(uuid, integer, boolean) is
  'An owner sets the longest a team member''s WhatsApp may answer: null a month, N hours, 0 no limit '
  '(the business''s own risk, accepted and kept) (20261216150000).';

-- What the page needs to offer the right choices: the limit, and whether the person is an owner.
create or replace function public.whatsapp_policy(p_farm uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
           'isOwner', app.whatsapp_is_owner(auth.uid(), f.id),
           'staffMaxHours', f.whatsapp_staff_max_hours,
           'staffRiskAt', f.whatsapp_staff_risk_at,
           'defaultHours', (extract(epoch from app.whatsapp_assistant_span(auth.uid(), f.id)) / 3600)::integer)
    from public.farms f
   where f.id = p_farm and app.has_farm_access(p_farm) and auth.jwt()->>'fw_channel' is distinct from 'whatsapp';
$$;
revoke all on function public.whatsapp_policy(uuid) from public, anon;
grant execute on function public.whatsapp_policy(uuid) to authenticated;

-- The status carries the risk moment too.
create or replace function public.whatsapp_link_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',l.id,'farmId',l.farm_id,'farmName',(select name from public.farms where id=l.farm_id),'phone',l.phone,
    'notifications',l.notifications_enabled,'assistant',l.assistant_enabled,
    'expiresAt',l.expires_at,'assistantUntil',l.assistant_until,
    'spanHours',extract(epoch from app.whatsapp_assistant_span(l.user_id,l.farm_id))::integer/3600,
    'assistantHours',l.assistant_hours,'riskAcceptedAt',l.risk_accepted_at)
  from public.whatsapp_links l where user_id=auth.uid() and revoked_at is null
    and auth.jwt()->>'fw_channel' is distinct from 'whatsapp';
$$;

-- app.whatsapp_pick_span (20261216140000) is left in place, unused: its probe names it.
