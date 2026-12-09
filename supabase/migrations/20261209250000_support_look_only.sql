-- "View as this customer": a support visit can be look-only, and the database holds it to that
-- (9 December 2026).
--
-- The founder asked for "view as customer". Support mode (20261028100700) already lets Rapid
-- Rise enter a farm with a reason, records each visit, and shows the owner the list in
-- Settings; staff could also change things while inside (onboarding needs it). What it lacked
-- is the safer default for simply looking: a visit in which nothing can be changed, so a
-- slip of the finger while reading a customer's records changes nothing.
--
--   * support_visits.mode: 'look' (see everything, change nothing) or 'help' (changes allowed,
--     each one attributed to the named admin by the audit trigger, as before). Existing visits
--     are 'help', which is what they were.
--   * support_visit_start takes p_mode; without it a visit is 'help', so an older build still
--     running during the release behaves as it did. The app now asks, and offers look-only first.
--   * While an admin has an open look-only visit to a farm, started within the last hour (the
--     support cookie's own life), the two places every write already passes refuse that admin's
--     writes to that farm: app.stopped_farm_ids(true), read by the pay-gate policies on every
--     farm table, and app.require_open_farm, called inside the definer functions. Reads are
--     untouched; ending the visit is untouched (support_visit_end checks neither).
--   * support_visit_mode(p_farm) lets the banner say which kind of visit this is.
-- The owner's list (my_farm_support_visits) now says whether a visit looked or helped.

alter table public.support_visits
  add column if not exists mode text not null default 'help' check (mode in ('look', 'help'));
comment on column public.support_visits.mode is
  'look: Rapid Rise could see but not change anything; help: changes allowed and attributed (20261209250000).';

drop function if exists public.support_visit_start(uuid, text, uuid);
create or replace function public.support_visit_start(
  p_farm uuid, p_reason text, p_ticket uuid default null, p_mode text default 'help'
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_id uuid;
begin
  if not app.is_rr_support() then
    raise exception 'Rapid Rise support only.' using errcode = '42501';
  end if;
  if coalesce(p_mode, 'help') not in ('look', 'help') then
    raise exception 'support-visit-mode' using errcode = '22023';
  end if;
  if p_farm is null or not exists (select 1 from public.farms f where f.id = p_farm and f.deleted_at is null) then
    raise exception 'support-visit-farm' using errcode = '22023';
  end if;
  if p_ticket is not null
     and not exists (select 1 from public.support_tickets t where t.id = p_ticket and t.farm_id = p_farm) then
    raise exception 'support-visit-ticket' using errcode = '22023';
  end if;
  if v_reason is null and p_ticket is null then
    raise exception 'support-visit-reason' using errcode = '22023';
  end if;
  if v_reason is not null and char_length(v_reason) > 300 then
    raise exception 'support-visit-reason' using errcode = '22023';
  end if;

  -- One visit at a time: entering a farm ends any visit this admin left open.
  update public.support_visits set ended_at = now()
   where admin_id = auth.uid() and ended_at is null;

  insert into public.support_visits (farm_id, admin_id, ticket_id, reason, mode)
  values (p_farm, auth.uid(), p_ticket, coalesce(v_reason, 'Support request'), coalesce(p_mode, 'help'))
  returning id into v_id;

  perform public.log_admin_farm_access(p_farm, 'impersonate');
  return v_id;
end $$;
revoke execute on function public.support_visit_start(uuid, text, uuid, text) from public, anon;
grant execute on function public.support_visit_start(uuid, text, uuid, text) to authenticated;
comment on function public.support_visit_start(uuid, text, uuid, text) is
  'Rapid Rise enters a farm with a reason (or a case): look (nothing can be changed) or help (20261209250000).';

-- The farms this admin may not change right now: an open look-only visit, within the hour.
create or replace function app.support_look_only_farm_ids()
returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select v.farm_id
    from public.support_visits v
   where v.admin_id = auth.uid() and v.ended_at is null and v.mode = 'look'
     and v.started_at > now() - interval '1 hour';
$$;
revoke all on function app.support_look_only_farm_ids() from public, anon;
grant execute on function app.support_look_only_farm_ids() to authenticated;

create or replace function app.stopped_farm_ids(p_writing boolean)
returns setof uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := app.billing_today();
begin
  if auth.uid() is null then
    return;
  end if;
  if app.is_rr_admin() then
    -- Rapid Rise reads every farm; it writes to none it is only looking at (20261209250000).
    if p_writing then
      return query select t.farm_id from app.support_look_only_farm_ids() as t(farm_id);
    end if;
    return;
  end if;
  if p_writing then
    return query
      select a.farm_id
        from app.accessible_farm_ids() as a(farm_id)
       where a.farm_id is not null
         and app.farm_billing_gate_on(a.farm_id, v_today) = any (array['pending', 'suspended', 'closed']);
  else
    return query
      select a.farm_id
        from app.accessible_farm_ids() as a(farm_id)
       where a.farm_id is not null
         and not app.farm_read_allowed(a.farm_id, v_today);
  end if;
end
$$;
revoke all on function app.stopped_farm_ids(boolean) from public, anon;
grant execute on function app.stopped_farm_ids(boolean) to authenticated;

create or replace function app.require_open_farm(p_farm uuid, p_writing boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_gate text;
begin
  if p_farm is null or auth.uid() is null then
    return true;
  end if;
  if app.is_rr_admin() then
    if p_writing and exists (select 1 from app.support_look_only_farm_ids() as t(farm_id) where t.farm_id = p_farm) then
      raise exception 'support-look-only'
        using errcode = '42501',
              detail = 'This support visit is look-only: nothing on this business can be changed.',
              hint = 'End the visit and enter again choosing to help with changes.';
    end if;
    return true;
  end if;
  if not app.has_farm_access(p_farm) then
    return true;
  end if;
  v_gate := app.farm_billing_gate(p_farm);
  if (p_writing and v_gate <> 'ok') or (not p_writing and not app.farm_read_allowed(p_farm, app.billing_today())) then
    raise exception 'farm-not-active'
      using errcode = '42501',
            detail = format('This business is %s, so its records cannot be %s by this person.',
                            v_gate, case when p_writing then 'changed' else 'read' end),
            hint = 'Pay on /activate or /suspended; the owner can read and export on /suspended or /closed.';
  end if;
  return true;
end
$$;
revoke all on function app.require_open_farm(uuid, boolean) from public, anon, authenticated, service_role;

-- The banner asks which kind of visit this is.
create or replace function public.support_visit_mode(p_farm uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select v.mode from public.support_visits v
   where app.is_rr_support() and v.admin_id = auth.uid() and v.farm_id = p_farm and v.ended_at is null
   order by v.started_at desc limit 1;
$$;
revoke execute on function public.support_visit_mode(uuid) from public, anon;
grant execute on function public.support_visit_mode(uuid) to authenticated;
comment on function public.support_visit_mode(uuid) is
  'The kind of this admin''s open support visit to a farm: look or help (20261209250000).';

-- The owner's list says whether a visit looked or helped.
drop function if exists public.my_farm_support_visits(uuid);
create function public.my_farm_support_visits(p_farm uuid)
returns table (
  id          uuid,
  started_at  timestamptz,
  ended_at    timestamptz,
  reason      text,
  admin_name  text,
  about_case  boolean,
  mode        text
)
language sql stable security definer set search_path = public, pg_temp as $$
  -- A visit nobody ended stops when the support cookie does, an hour in: that is when it ended
  -- (the privacy notice promises "at most an hour" and "when they left").
  select v.id, v.started_at,
         coalesce(v.ended_at, case when v.started_at < now() - interval '1 hour' then v.started_at + interval '1 hour' end),
         v.reason, u.name, v.ticket_id is not null, v.mode
    from public.support_visits v
    left join public.users u on u.id = v.admin_id
   where v.farm_id = p_farm
     and (app.effective_farm_role(auth.uid(), p_farm) = 'owner' or app.is_rr_support())
   order by v.started_at desc
   limit 50;
$$;
comment on function public.my_farm_support_visits(uuid) is
  'Rapid Rise support visits to one farm, for that farm''s owner (or Rapid Rise): when, how '
  'long, why, who, and whether they looked or helped (20261209250000).';
revoke execute on function public.my_farm_support_visits(uuid) from public, anon;
grant execute on function public.my_farm_support_visits(uuid) to authenticated;
