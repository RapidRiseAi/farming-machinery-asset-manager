-- What a driver reads off the dial on the road is a reading of that vehicle (29 Dec 2026, open request 48).
--
-- Until now the kilometres typed on a drive (start, a stop, finish) were kept with the drive and nowhere else, so a
-- service due by km never heard about them. A trip's closing reading did reach the vehicle, but from the app and as
-- the driver, whose own rules refuse a vehicle that is not assigned to him: exactly the driver a trip is planned for.
-- Both are now written here, whoever saves them and from wherever.
--
-- Only forward. A number at or below the vehicle's reading, or a drive written down for a day before its last
-- reading, leaves the vehicle alone (the drive itself is saved either way, as before); a jump that cannot be right is
-- flagged by the same check as every other reading (20261218130000).

-- == (1) One place that decides whether a reading taken on the road counts =========================================
create or replace function app.road_meter_reading(
  p_farm uuid, p_machine uuid, p_unit text, p_reading numeric, p_at timestamptz, p_by uuid
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_type    meter_type;
  v_current numeric;
  v_date    date;
  -- The South African day it was read on; a clock that runs ahead never dates a reading in the future.
  v_day     date := (least(coalesce(p_at, now()), now()) at time zone 'Africa/Johannesburg')::date;
begin
  if p_machine is null or p_reading is null then
    return;
  end if;
  select m.meter_type, m.current_reading, m.current_reading_date
    into v_type, v_current, v_date
    from public.machines m
   where m.id = p_machine
     and m.farm_id = p_farm
     and m.deleted_at is null
     and m.status not in ('retired', 'sold')
     for update;
  -- `p_unit` names what was typed when the form asks for one unit only (a drive asks for km); a trip's reading is in
  -- whatever the vehicle itself counts.
  if not found or v_type::text not in ('hours', 'km') or (p_unit is not null and v_type::text <> p_unit) then
    return;
  end if;
  if v_current is not null and p_reading <= v_current then
    return;
  end if;
  if v_date is not null and v_day < v_date then
    return;
  end if;
  -- 'app' ("In-app"), as a fuel draw's reading is; app_meter_reading_after moves the vehicle and its services.
  insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source, by_user)
    values (p_farm, p_machine, p_reading, v_day, 'app'::meter_source, p_by);
end
$$;
revoke all on function app.road_meter_reading(uuid, uuid, text, numeric, timestamptz, uuid)
  from public, anon, authenticated, service_role;
comment on function app.road_meter_reading(uuid, uuid, text, numeric, timestamptz, uuid) is
  'A reading typed on a drive or a trip, written to the vehicle when it moves the meter forward (20261229100000).';

-- == (2) A drive: the kilometres on any of its events ==============================================================
create or replace function app.driving_event_meter_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.odometer_km is null or (tg_op = 'UPDATE' and new.odometer_km is not distinct from old.odometer_km) then
    return null;
  end if;
  perform app.road_meter_reading(s.farm_id, s.machine_id, 'km', new.odometer_km, new.occurred_at, new.recorded_by)
    from public.driving_sessions s
   where s.id = new.session_id;
  return null;
end
$$;
revoke all on function app.driving_event_meter_reading() from public, anon, authenticated, service_role;

drop trigger if exists driving_events_meter_reading on public.driving_events;
create trigger driving_events_meter_reading
  after insert or update of odometer_km on public.driving_events
  for each row execute function app.driving_event_meter_reading();

-- == (3) A trip: its reading at the start and at the end ===========================================================
create or replace function app.trip_meter_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'underway' and old.status is distinct from 'underway' then
    perform app.road_meter_reading(new.farm_id, new.machine_id, null, new.opening_reading, new.started_at, auth.uid());
  elsif new.status = 'completed' and old.status is distinct from 'completed' then
    perform app.road_meter_reading(new.farm_id, new.machine_id, null, new.closing_reading, new.ended_at, auth.uid());
  end if;
  return null;
end
$$;
revoke all on function app.trip_meter_reading() from public, anon, authenticated, service_role;

drop trigger if exists trips_meter_reading on public.trips;
create trigger trips_meter_reading
  after update of status on public.trips
  for each row execute function app.trip_meter_reading();

-- == (4) The vehicles a driver may choose, with what their dials show ==============================================
-- So the form asks for kilometres only on a vehicle that counts them, and says what the last ones were. The same
-- vehicles as before; a wider answer needs the function dropped first.
drop function if exists public.driving_vehicles(uuid);
create function public.driving_vehicles(p_farm uuid)
 returns table(id uuid, name text, meter_type text, current_reading numeric, current_reading_date date)
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select m.id, m.name, m.meter_type::text, m.current_reading, m.current_reading_date
    from machines m
   where app.require_open_farm(p_farm, false) and m.farm_id = p_farm and m.deleted_at is null
     and m.status not in ('retired', 'sold') and m.profile = 'full' and app.driver_member(auth.uid(), p_farm)
   order by m.name;
$function$;
revoke all on function public.driving_vehicles(uuid) from public, anon;
grant execute on function public.driving_vehicles(uuid) to authenticated;
comment on function public.driving_vehicles(uuid) is
  'Vehicles a member may write a drive for, with their meter and last reading (20261229100000).';

comment on function public.record_manual_driving_event(uuid,uuid,uuid,uuid,text,uuid,timestamptz,text,text,numeric,text,text[],double precision,double precision,integer) is
  'Manual driving log on every plan. Optional kilometres also move the vehicle''s own reading forward (20261229100000). Ordered stops are written instructions, never a calculated route. Current permissions are checked before retries.';
