-- A business is told when a contractor connects with the link it sent (8 Dec 2026).
--
-- An owner or manager makes an access link and sends it however they like; the contractor
-- proves their email on /join and the server connects them (lib/partner-invites.ts, through the
-- service role). Nobody at the business was told: the partners page says "Link used by ..."
-- only to someone who goes and looks, while the contractor may already be in their vehicles.
--
-- Now the business's owners and managers are told when a link to a contractor becomes active
-- through the server, which only connectContractor does (the contractor side only ever asks:
-- pending). A business connecting someone itself (approving a contractor's request,
-- or reopening a link from its own session) knows already and is not told.

create or replace function app.workshop_link_connected() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text;
  v_approved boolean;
begin
  if new.status <> 'active' or new.deleted_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'active' and old.deleted_at is null then
    return new;
  end if;
  -- Someone signed in did it: the business itself (or Rapid Rise working for it).
  if auth.uid() is not null then
    return new;
  end if;
  select coalesce(nullif(btrim(w.trading_name), ''), w.name), w.partner_approved_at is not null
    into v_name, v_approved
    from public.workshops w where w.id = new.workshop_id;
  perform app.notify_farm(new.farm_id, 'contractor_connected',
    jsonb_build_object(
      'workshop_id', new.workshop_id,
      'contractor', coalesce(v_name, ''),
      'access_until', new.access_until,
      'approved_partner', coalesce(v_approved, false)),
    now());
  return new;
end $$;
revoke all on function app.workshop_link_connected() from public, anon, authenticated;

drop trigger if exists workshop_links_connected on public.workshop_links;
create trigger workshop_links_connected
  after insert or update of status, deleted_at on public.workshop_links
  for each row execute function app.workshop_link_connected();
