-- A contractor can ask a business for more time in one tap (8 Dec 2026).
--
-- A contractor's access to a business ends when the business chose (20261208150000), and the
-- day before, the contractor is told "Ask them for more time if the work is not done"
-- (20261208210000). Asking meant finding a phone number. Now the contractor's access card has
-- a button: the business's owners and managers are told who is asking and when access ends,
-- and the business answers with "How long they have access" on /partners, as before.
--
-- public.partner_ask_more_time(farm): only for the caller's own workshop's active link to that
-- business, only while it has an end still to come (an approved partner with no end has
-- nothing to ask for), at most once in twelve hours per link. The business moving the end, or
-- the link stopping, settles the ask (more_time_asked_at back to null), so the contractor can
-- ask again later and the business's screen stops saying they asked. The function writes the
-- business's link and tells its people, so it checks the pay gate like every other writer.
-- Answers: ok, recent, no-end, no-link, not-allowed.

alter table public.workshop_links add column if not exists more_time_asked_at timestamptz;

create or replace function public.partner_ask_more_time(p_farm uuid) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_workshop uuid;
  v_link_id uuid;
  v_until timestamptz;
  v_asked timestamptz;
  v_name text;
begin
  if auth.uid() is null or app.current_app_role() is distinct from 'workshop' then
    return 'not-allowed';
  end if;
  v_workshop := app.user_workshop_id();
  if v_workshop is null or p_farm is null then
    return 'not-allowed';
  end if;

  select l.id, l.access_until, l.more_time_asked_at
    into v_link_id, v_until, v_asked
    from public.workshop_links l
   where l.workshop_id = v_workshop and l.farm_id = p_farm
     and l.status = 'active' and l.deleted_at is null
   for update;
  if v_link_id is null or (v_until is not null and v_until <= now()) then
    return 'no-link';
  end if;
  if v_until is null then
    return 'no-end';
  end if;
  if v_asked is not null and v_asked > now() - interval '12 hours' then
    return 'recent';
  end if;

  perform app.require_open_farm(p_farm, true);

  update public.workshop_links set more_time_asked_at = now() where id = v_link_id;

  select coalesce(nullif(btrim(w.trading_name), ''), w.name) into v_name
    from public.workshops w where w.id = v_workshop;
  perform app.notify_farm(p_farm, 'contractor_more_time',
    jsonb_build_object('workshop_id', v_workshop, 'contractor', coalesce(v_name, ''), 'access_until', v_until),
    now());
  return 'ok';
end $$;
revoke all on function public.partner_ask_more_time(uuid) from public, anon;
grant execute on function public.partner_ask_more_time(uuid) to authenticated;

-- The business answered (moved the end) or the link stopped: the ask is settled.
create or replace function app.workshop_link_more_time_settled() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.access_until is distinct from old.access_until or new.status <> 'active' or new.deleted_at is not null then
    new.more_time_asked_at := null;
  end if;
  return new;
end $$;
revoke all on function app.workshop_link_more_time_settled() from public, anon, authenticated;

drop trigger if exists workshop_links_zz_more_time_settled on public.workshop_links;
create trigger workshop_links_zz_more_time_settled
  before update of access_until, status, deleted_at on public.workshop_links
  for each row execute function app.workshop_link_more_time_settled();
