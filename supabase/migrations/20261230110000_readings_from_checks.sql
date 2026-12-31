-- A meter reading typed on a checklist or with a tyre is a reading of that vehicle (30 Dec 2026, open request 48).
--
-- The daily check asks what the meter shows, and so do the forms that check, fit and take off a tyre. The number was kept
-- with the checklist or the tyre and nowhere else, so a vehicle checked every morning still showed the reading of its last
-- fuel draw, and a service due by hours never heard. 20261229100000 did the same for drives and trips; its
-- `app.road_meter_reading` decides here too: only forward, never on a sold vehicle, never for a day before the last
-- reading, and a jump that cannot be right is flagged by the check every reading passes.

-- == (1) A checklist, once it is finished ==========================================================================
create or replace function app.checklist_meter_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- `completed_at` is when it was filled in, also for one that was kept on a phone without signal.
  perform app.road_meter_reading(new.farm_id, new.machine_id, null, new.meter_reading, new.completed_at, new.performed_by);
  return null;
end
$$;
revoke all on function app.checklist_meter_reading() from public, anon, authenticated, service_role;

drop trigger if exists checklist_instances_reading on public.checklist_instances;
create trigger checklist_instances_reading
  after insert on public.checklist_instances
  for each row when (new.status = 'completed' and new.meter_reading is not null)
  execute function app.checklist_meter_reading();
-- One that was finished later.
drop trigger if exists checklist_instances_reading_done on public.checklist_instances;
create trigger checklist_instances_reading_done
  after update of status on public.checklist_instances
  for each row when (new.status = 'completed' and old.status is distinct from 'completed' and new.meter_reading is not null)
  execute function app.checklist_meter_reading();

-- == (2) A tyre checked, fitted or taken off =======================================================================
-- A day without a time: midday of that day, or now when it is today, so a reading taken this afternoon is not refused.
create or replace function app.tyre_reading_at(p_day date)
returns timestamptz
language sql
stable
set search_path = pg_catalog
as $$
  select case when p_day is null or p_day >= (now() at time zone 'Africa/Johannesburg')::date then now()
              else (p_day + time '12:00') at time zone 'Africa/Johannesburg' end;
$$;
revoke all on function app.tyre_reading_at(date) from public, anon, authenticated, service_role;

create or replace function app.tyre_check_meter_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- The vehicle the tyre was on that day. A tyre in the store has no meter to read.
  perform app.road_meter_reading(f.farm_id, f.machine_id, null, new.reading, app.tyre_reading_at(new.checked_on), new.checked_by)
    from public.tyre_fitments f
   where f.tyre_id = new.tyre_id and f.farm_id = new.farm_id and f.deleted_at is null
     and f.fitted_on <= coalesce(new.checked_on, current_date) and (f.removed_on is null or f.removed_on >= new.checked_on)
   order by f.fitted_on desc
   limit 1;
  return null;
end
$$;
revoke all on function app.tyre_check_meter_reading() from public, anon, authenticated, service_role;

drop trigger if exists tyre_checks_meter_reading on public.tyre_checks;
create trigger tyre_checks_meter_reading
  after insert on public.tyre_checks
  for each row when (new.reading is not null)
  execute function app.tyre_check_meter_reading();

create or replace function app.tyre_fitment_meter_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    perform app.road_meter_reading(new.farm_id, new.machine_id, null, new.fitted_reading, app.tyre_reading_at(new.fitted_on), auth.uid());
  elsif new.removed_reading is distinct from old.removed_reading then
    perform app.road_meter_reading(new.farm_id, new.machine_id, null, new.removed_reading, app.tyre_reading_at(new.removed_on), auth.uid());
  end if;
  return null;
end
$$;
revoke all on function app.tyre_fitment_meter_reading() from public, anon, authenticated, service_role;

drop trigger if exists tyre_fitments_meter_reading on public.tyre_fitments;
create trigger tyre_fitments_meter_reading
  after insert or update of removed_reading on public.tyre_fitments
  for each row execute function app.tyre_fitment_meter_reading();

-- == (3) A tyre moved in one go: the reading is the new vehicle's ==================================================
-- It was also written as the reading the tyre came off the OLD vehicle at, so a tyre moved from a bakkie to a truck ran
-- from the bakkie's kilometres to the truck's. Only a rotation on the same vehicle has one reading for both.
create or replace function app.fit_tyre(
  p_tyre uuid, p_machine uuid, p_axle tyre_axle, p_position text, p_on date default null, p_reading numeric default null
) returns uuid
language plpgsql
set search_path = public, pg_temp
set timezone = 'Africa/Johannesburg'
as $$
declare
  v_farm uuid;
  v_id   uuid;
begin
  select farm_id into v_farm from public.tyres
   where id = p_tyre and deleted_at is null;
  if v_farm is null then
    raise exception 'That tyre is not here.' using errcode = 'P0002';
  end if;

  -- Taking it off whatever it was on first. A rotation is a removal and a fitment, and
  -- doing them in one call is what stops a farm recording only half of it.
  update public.tyre_fitments
     set removed_on = coalesce(p_on, current_date),
         removed_reading = case when machine_id = p_machine then p_reading end,
         removal_reason = coalesce(removal_reason, 'moved')
   where tyre_id = p_tyre and removed_on is null and deleted_at is null;

  insert into public.tyre_fitments
    (farm_id, tyre_id, machine_id, axle, position_label, fitted_on, fitted_reading, created_by)
  values (v_farm, p_tyre, p_machine, coalesce(p_axle, 'other'), nullif(btrim(p_position), ''),
          coalesce(p_on, current_date), p_reading, auth.uid())
  returning id into v_id;

  update public.tyres set status = 'fitted' where id = p_tyre;
  return v_id;
end $$;
comment on function app.fit_tyre(uuid, uuid, tyre_axle, text, date, numeric) is
  'Fit a tyre, taking it off whatever it was on. p_reading is what the vehicle it goes ON shows (20261230110000).';
