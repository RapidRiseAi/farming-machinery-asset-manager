-- Partner access that ends (8 Dec 2026, founder request).
--
-- A farm chooses how long a contractor keeps access: a few days, a month, or until the farm
-- ends it. A contractor WITHOUT a FLEETWISE partner account gets at most seven days at a time
-- (the farm can renew whenever it likes); an approved FLEETWISE partner can be given access
-- with no end date, to keep watching the equipment it looks after.
--
-- 1. workshops.partner_approved_at: set when Rapid Rise approves a partner application. Only
--    Rapid Rise (or the server) may change it; a partner editing its own workshop cannot.
-- 2. workshop_links.access_until: null means no end. A BEFORE trigger caps every active link
--    of a workshop that is not an approved partner at seven days from now.
-- 3. partner_invites.access_days: the farm's choice on the link it sends; the app turns it
--    into access_until when the contractor claims the link.
-- 4. The access helpers count a link only until its end, so access stops at that moment even
--    if the scheduler is late; a job every minute then marks such links revoked, which also
--    closes their open invites (workshop_links_close_invites).

-- == 1. Approved FLEETWISE partners ==========================================
alter table public.workshops add column if not exists partner_approved_at timestamptz;

create or replace function app.workshop_guard_partner_approval() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.partner_approved_at is null then return new; end if;
  elsif new.partner_approved_at is not distinct from old.partner_approved_at then
    return new;
  end if;
  -- auth.uid() is null for the server (service role), the scheduler and migrations.
  if auth.uid() is not null and not app.is_rr_admin() then
    raise exception 'Only Rapid Rise approves a FLEETWISE partner.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function app.workshop_guard_partner_approval() from public, anon, authenticated;

drop trigger if exists workshops_guard_partner_approval on public.workshops;
create trigger workshops_guard_partner_approval
  before insert or update on public.workshops
  for each row execute function app.workshop_guard_partner_approval();

-- Partners approved before this column existed.
update public.workshops w
   set partner_approved_at = coalesce(a.reviewed_at, a.updated_at, now())
  from public.partner_applications a
 where a.workshop_id = w.id
   and a.status = 'approved'
   and w.partner_approved_at is null;

-- == 2. How long a link lasts ================================================
alter table public.workshop_links add column if not exists access_until timestamptz;

create or replace function app.workshop_link_cap_access() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_cap constant timestamptz := now() + interval '7 days';
  v_changed boolean;
  v_reopened boolean;
begin
  if new.status <> 'active' or new.deleted_at is not null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_changed := true;
    v_reopened := true;
  else
    v_changed := new.access_until is distinct from old.access_until;
    v_reopened := old.status <> 'active' or old.deleted_at is not null;
  end if;

  if new.access_until is not null and new.access_until <= now() then
    if v_changed then
      raise exception 'Access must end in the future.' using errcode = '22023';
    elsif v_reopened then
      -- The end of an earlier connection, left on a link that is being opened again.
      new.access_until := null;
    end if;
  end if;

  if exists (select 1 from public.workshops w
              where w.id = new.workshop_id and w.partner_approved_at is not null) then
    return new;
  end if;

  if new.access_until is null or new.access_until > v_cap then
    new.access_until := v_cap;
  end if;
  return new;
end $$;
revoke all on function app.workshop_link_cap_access() from public, anon, authenticated;

drop trigger if exists workshop_links_cap_access on public.workshop_links;
create trigger workshop_links_cap_access
  before insert or update on public.workshop_links
  for each row execute function app.workshop_link_cap_access();

-- A workshop that stops being an approved partner keeps at most seven more days anywhere.
create or replace function app.workshop_partner_approval_withdrawn() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.workshop_links
     set access_until = least(coalesce(access_until, 'infinity'::timestamptz), now() + interval '7 days')
   where workshop_id = new.id
     and status = 'active'
     and deleted_at is null;
  return new;
end $$;
revoke all on function app.workshop_partner_approval_withdrawn() from public, anon, authenticated;

drop trigger if exists workshops_partner_approval_withdrawn on public.workshops;
create trigger workshops_partner_approval_withdrawn
  after update of partner_approved_at on public.workshops
  for each row
  when (old.partner_approved_at is not null and new.partner_approved_at is null)
  execute function app.workshop_partner_approval_withdrawn();

-- Links already open for a contractor that is not an approved partner: seven days from now.
update public.workshop_links l
   set access_until = now() + interval '7 days'
 where l.status = 'active'
   and l.deleted_at is null
   and l.access_until is null
   and not exists (select 1 from public.workshops w
                    where w.id = l.workshop_id and w.partner_approved_at is not null);

-- == 3. The farm's choice on the link it sends ===============================
alter table public.partner_invites add column if not exists access_days integer;
alter table public.partner_invites drop constraint if exists partner_invites_access_days_check;
alter table public.partner_invites
  add constraint partner_invites_access_days_check
  check (access_days is null or access_days between 1 and 3650);

-- == 4. Access stops at the end ==============================================
create or replace function app.accessible_farm_ids()
 returns setof uuid
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select f.id from public.farms f
    where app.is_rr_admin() and f.deleted_at is null
  union
  select u.farm_id from public.users u
    where u.id = auth.uid() and u.farm_id is not null and u.active and u.deleted_at is null
  union
  select m.farm_id
    from public.user_farm_memberships m
    join public.users u on u.id = auth.uid() and u.active and u.deleted_at is null
    where m.user_id = auth.uid() and m.active and m.deleted_at is null
  union
  select wl.farm_id
    from public.workshop_links wl
    join public.users u on u.id = auth.uid() and u.active and u.deleted_at is null
    where wl.workshop_id = u.workshop_id and wl.status = 'active' and wl.deleted_at is null
      and (wl.access_until is null or wl.access_until > now());
$function$;

create or replace function app.has_farm_access(fid uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select app.whatsapp_scope(fid) and (
    app.is_rr_admin()
    or exists(select 1 from public.users u where u.id=auth.uid() and u.active and u.deleted_at is null and u.farm_id=fid)
    or exists(select 1 from public.user_farm_memberships m
      join public.users u on u.id=auth.uid() and u.active and u.deleted_at is null
      where m.user_id=auth.uid() and m.farm_id=fid and m.active and m.deleted_at is null)
    or exists(select 1 from public.workshop_links wl
      join public.users u on u.id=auth.uid() and u.active and u.deleted_at is null
      where wl.farm_id=fid and wl.workshop_id=u.workshop_id and wl.status='active' and wl.deleted_at is null
        and (wl.access_until is null or wl.access_until > now()))
  );
$function$;

create or replace function app.partner_scope(p_farm uuid, p_key text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select
    app.is_rr_admin()
    or app.current_app_role() is distinct from 'workshop'
    or exists (
      select 1 from public.workshop_links wl
      where wl.workshop_id = app.user_workshop_id()
        and wl.farm_id = p_farm
        and wl.status = 'active'
        and wl.deleted_at is null
        and (wl.access_until is null or wl.access_until > now())
        and case p_key
              when 'vehicles' then wl.see_all_vehicles
              when 'history'  then wl.see_service_history
              when 'costs'    then wl.see_costs
              when 'team'     then wl.see_team
              else false
            end
    );
$function$;

create or replace function app.job_card_worker(p_actor uuid, p_card uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select exists (select 1 from public.job_cards j
    join public.users actor on actor.id = p_actor and actor.active and actor.deleted_at is null
    left join public.user_farm_memberships membership on membership.user_id = actor.id
      and membership.farm_id = j.farm_id and membership.active and membership.deleted_at is null
    where j.id = p_card and j.deleted_at is null
      and (auth.uid() = p_actor or current_setting('role',true) = 'service_role') and (
      (actor.role = 'rr_admin' and not actor.is_test and (app.rr_admin_unlocked() or current_setting('role',true) = 'service_role'))
      or (actor.role <> 'workshop' and j.workshop_id is null
          and coalesce(membership.role, case when actor.farm_id = j.farm_id then actor.role end)
            in ('owner','manager','mechanic') and
          (j.work_mode = 'internal' or coalesce(membership.role,
            case when actor.farm_id = j.farm_id then actor.role end) in ('owner','manager')))
      or exists (select 1 from public.users u join public.workshop_links l
          on l.workshop_id = u.workshop_id and l.farm_id = j.farm_id
        where u.id = p_actor and u.active and u.deleted_at is null and u.role = 'workshop'
          and u.workshop_id = j.workshop_id and l.status = 'active' and l.deleted_at is null
          and (l.access_until is null or l.access_until > pg_catalog.now()))
    ));
$function$;

-- Marks ended links revoked. Access already stopped at access_until (above); this keeps the
-- status honest for every other reader and closes the contractor's open invites.
create or replace function app.expire_partner_access() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_count integer := 0;
begin
  update public.workshop_links
     set status = 'revoked'
   where status = 'active'
     and deleted_at is null
     and access_until is not null
     and access_until <= now();
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function app.expire_partner_access() from public, anon, authenticated, service_role;

do $install$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'partner access expiry needs hosted pg_cron; not scheduled';
    return;
  end if;
  perform cron.schedule('fleetwise-partner-access-expiry', '* * * * *', 'select app.expire_partner_access()');
end
$install$;
