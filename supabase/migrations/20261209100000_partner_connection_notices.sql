-- A business hears when a contractor asks to connect, and a contractor it already lists is
-- the one that connects (9 Dec 2026, both found driving the live test partner).
--
-- 1. ASKED. A contractor asking to connect writes a pending link (contractor/clients
--    requestClientLink is the only writer of 'pending'). Nobody at the business was told:
--    the request sat on /partners until someone happened to open it, while the contractor
--    waited. Now its owners and managers get a 'contractor_asked' notice, once per request.
--
-- 2. LISTED ONCE. A business lists the contractors it uses (`partners`, no workshop) long
--    before any of them is on FLEETWISE. When one of them connects, /partners showed it
--    twice: the directory row, and again under "Connected contractors", because nothing tied
--    the row to the workshop. When a link becomes active the business's own unbound row for
--    that contractor is bound to the workshop, if exactly one row matches by name or trading
--    name (case and spacing ignored), phone or WhatsApp digits (+27 read as 0) or email. Two
--    or more candidates bind nothing: guessing between two of a business's contacts is worse
--    than showing one twice. Nothing is created; a contractor the business never listed
--    still shows under "Connected contractors" as before. Links already active are bound
--    once, below.

create or replace function app.partner_name_key(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select nullif(lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g')), '')
$$;
revoke execute on function app.partner_name_key(text) from public, anon;
grant execute on function app.partner_name_key(text) to authenticated, service_role;

-- The same number however it was written: digits only, +27 82 ... read as 082 ...
create or replace function app.partner_phone_key(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select nullif(case when d ~ '^27[0-9]{9}$' then '0' || substr(d, 3) else d end, '')
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;
revoke execute on function app.partner_phone_key(text) from public, anon;
grant execute on function app.partner_phone_key(text) to authenticated, service_role;

-- Bind the business's own listing of this contractor to the workshop, if exactly one fits.
create or replace function app.bind_partner_listing(p_farm uuid, p_workshop uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  w       record;
  v_count integer;
  v_id    uuid;
begin
  if exists (select 1 from public.partners p
              where p.farm_id = p_farm and p.workshop_id = p_workshop and p.deleted_at is null) then
    return;
  end if;
  select ws.name, ws.trading_name, ws.phone, ws.email into w
    from public.workshops ws where ws.id = p_workshop;
  if not found then
    return;
  end if;
  select count(*), min(p.id::text)::uuid into v_count, v_id
    from public.partners p
   where p.farm_id = p_farm
     and p.workshop_id is null
     and p.deleted_at is null
     and (
       app.partner_name_key(p.name) = app.partner_name_key(w.name)
       or app.partner_name_key(p.name) = app.partner_name_key(w.trading_name)
       or app.partner_phone_key(p.phone) = app.partner_phone_key(w.phone)
       or app.partner_phone_key(p.whatsapp) = app.partner_phone_key(w.phone)
       or nullif(lower(btrim(p.email)), '') = nullif(lower(btrim(w.email)), '')
     );
  if v_count = 1 then
    update public.partners set workshop_id = p_workshop where id = v_id;
  end if;
end $$;
revoke all on function app.bind_partner_listing(uuid, uuid) from public, anon, authenticated;

create or replace function app.workshop_link_listing() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status <> 'active' or new.deleted_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'active' and old.deleted_at is null then
    return new;
  end if;
  perform app.bind_partner_listing(new.farm_id, new.workshop_id);
  return new;
end $$;
revoke all on function app.workshop_link_listing() from public, anon, authenticated;

drop trigger if exists workshop_links_listing on public.workshop_links;
create trigger workshop_links_listing
  after insert or update of status, deleted_at on public.workshop_links
  for each row execute function app.workshop_link_listing();

create or replace function app.workshop_link_requested() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text;
begin
  if new.status <> 'pending' or new.deleted_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'pending' and old.deleted_at is null then
    return new;
  end if;
  select coalesce(nullif(btrim(w.trading_name), ''), w.name) into v_name
    from public.workshops w where w.id = new.workshop_id;
  perform app.notify_farm(new.farm_id, 'contractor_asked',
    jsonb_build_object('workshop_id', new.workshop_id, 'contractor', coalesce(v_name, '')),
    now());
  return new;
end $$;
revoke all on function app.workshop_link_requested() from public, anon, authenticated;

drop trigger if exists workshop_links_requested on public.workshop_links;
create trigger workshop_links_requested
  after insert or update of status, deleted_at on public.workshop_links
  for each row execute function app.workshop_link_requested();

-- Links already active when this shipped get the same binding once.
do $$
declare
  l record;
begin
  for l in select farm_id, workshop_id from public.workshop_links
            where status = 'active' and deleted_at is null loop
    perform app.bind_partner_listing(l.farm_id, l.workshop_id);
  end loop;
end $$;
