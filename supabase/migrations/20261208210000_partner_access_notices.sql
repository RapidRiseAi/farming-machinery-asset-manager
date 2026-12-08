-- A contractor is warned before their access to a customer ends, and told when it has (8 Dec 2026).
--
-- Partner access can end (20261208150000): a contractor that is not an approved FLEETWISE
-- partner gets seven days at most, and the minute job revokes the link when the time is up.
-- Nobody was told. The contractor found out when the customer vanished from their list,
-- often mid-job, with no chance to ask for more time.
--
-- Now everyone active at the contractor's workshop gets:
--   * a warning once, about a day before the end, so they can ask the customer for more time;
--   * a notice when the access has ended, whether it ran out or the customer ended it.
-- A link whose end is already less than a day away when it is set (a one-day link, or one
-- cut short) is not warned: the person who set it knows, and the contractor sees the end on
-- their home page. Moving the end gives the new end its own warning.

alter table public.workshop_links add column if not exists access_warned_at timestamptz;
comment on column public.workshop_links.access_warned_at is
  'When the contractor was warned that this access ends within a day; reset when the end moves.';

-- == 1. Which end has been warned about =========================================
-- Runs after workshop_links_cap_access (triggers fire by name), so it sees the end that is
-- actually stored.
create or replace function app.workshop_link_access_warning() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT'
     or new.access_until is distinct from old.access_until
     or (new.status = 'active' and old.status <> 'active') then
    new.access_warned_at := case
      when new.access_until is not null and new.access_until <= now() + interval '1 day' then now()
      else null
    end;
  end if;
  return new;
end $$;
revoke all on function app.workshop_link_access_warning() from public, anon, authenticated;

drop trigger if exists workshop_links_zz_access_warning on public.workshop_links;
create trigger workshop_links_zz_access_warning
  before insert or update on public.workshop_links
  for each row execute function app.workshop_link_access_warning();

-- == 2. Told when it has ended ==================================================
create or replace function app.workshop_link_access_ended() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_customer text;
begin
  if old.status <> 'active' or new.status = 'active' or old.deleted_at is not null then
    return new;
  end if;
  -- The contractor leaving a customer themselves needs no notice about it.
  if auth.uid() is not null and exists (select 1 from public.users u
                                         where u.id = auth.uid() and u.workshop_id = new.workshop_id) then
    return new;
  end if;
  select f.name into v_customer from public.farms f where f.id = new.farm_id;
  perform app.notify_workshop(new.workshop_id, new.farm_id, 'access_ended_partner',
    jsonb_build_object(
      'farm_id', new.farm_id,
      'customer', coalesce(v_customer, ''),
      'ran_out', old.access_until is not null and old.access_until <= now()),
    now());
  return new;
end $$;
revoke all on function app.workshop_link_access_ended() from public, anon, authenticated;

drop trigger if exists workshop_links_access_ended on public.workshop_links;
create trigger workshop_links_access_ended
  after update of status on public.workshop_links
  for each row execute function app.workshop_link_access_ended();

-- == 3. Warned a day before, by the minute job ==================================
create or replace function app.expire_partner_access() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_count integer := 0;
  r record;
begin
  for r in
    update public.workshop_links l
       set access_warned_at = now()
      from public.farms f
     where f.id = l.farm_id
       and l.status = 'active'
       and l.deleted_at is null
       and l.access_warned_at is null
       and l.access_until is not null
       and l.access_until > now()
       and l.access_until <= now() + interval '1 day'
    returning l.workshop_id, l.farm_id, l.access_until, f.name as customer
  loop
    perform app.notify_workshop(r.workshop_id, r.farm_id, 'access_ending_partner',
      jsonb_build_object('farm_id', r.farm_id, 'customer', coalesce(r.customer, ''), 'ends_at', r.access_until),
      now());
  end loop;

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

-- Links already within a day of their end when this goes live are warned by the next run.
