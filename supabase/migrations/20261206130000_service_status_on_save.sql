-- A service line's status is right the moment it is saved (6 December 2026).
--
-- Adding a line, editing its "last done" or applying a template wrote status 'ok' and left the
-- truth to the next meter reading or the nightly pass (app.recalc_all_due). So a plan entered
-- for a tractor already past its oil change said "OK" on the machine, on the dashboard and in
-- the service list until the next night: on a populated test farm, JD 6155M was 127 hours past
-- its oil change and a bakkie a fortnight past its six-month service, and both read OK.
--
-- One rule, in one place: app.service_due_status is the comparison app.recalc_machine_service
-- made inline, and a BEFORE trigger on service_plan_lines applies it (and the next-due
-- arithmetic) to every insert and update. The engine keeps its loop and now calls the helper,
-- so the two cannot disagree. Its own update of a line passes through the trigger and
-- computes the same values.
--
-- "Today" is the date in South Africa, not the server's UTC date: between midnight and 02:00
-- SAST the two differ, and a date-based service would be a day late.

create or replace function app.service_due_status(
  p_next_reading numeric, p_next_date date, p_reading numeric, p_meter meter_type, p_settings jsonb
) returns service_line_status
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Africa/Johannesburg')::date;
  v_due_hours numeric := coalesce((p_settings->>'due_soon_hours')::numeric, 25);
  v_due_days int := coalesce((p_settings->>'due_soon_days')::int, 14);
  v_metered boolean := p_next_reading is not null and p_meter in ('hours', 'km') and p_reading is not null;
begin
  if (v_metered and p_reading >= p_next_reading) or (p_next_date is not null and v_today >= p_next_date) then
    return 'overdue';
  elsif (v_metered and p_reading >= p_next_reading - v_due_hours) or (p_next_date is not null and v_today >= p_next_date - v_due_days) then
    return 'due_soon';
  end if;
  return 'ok';
end $$;
revoke all on function app.service_due_status(numeric, date, numeric, meter_type, jsonb) from public, anon, authenticated;

create or replace function app_service_line_due() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_reading numeric;
  v_meter meter_type;
  v_settings jsonb;
begin
  if new.deleted_at is not null then return new; end if;
  new.next_due_reading := case when new.interval_hours is not null and new.last_done_reading is not null
                               then new.last_done_reading + new.interval_hours else new.next_due_reading end;
  new.next_due_date := case when new.interval_months is not null and new.last_done_date is not null
                            then (new.last_done_date + (new.interval_months || ' months')::interval)::date else new.next_due_date end;
  select m.current_reading, m.meter_type, f.settings into v_reading, v_meter, v_settings
    from machines m join farms f on f.id = m.farm_id
   where m.id = new.machine_id;
  if found then
    new.status := app.service_due_status(new.next_due_reading, new.next_due_date, v_reading, v_meter, v_settings);
  end if;
  return new;
end $$;
revoke all on function app_service_line_due() from public, anon, authenticated;

drop trigger if exists service_plan_lines_due on public.service_plan_lines;
create trigger service_plan_lines_due
  before insert or update on public.service_plan_lines
  for each row execute function app_service_line_due();

create or replace function app.recalc_machine_service(p_machine uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_reading   numeric;
  v_meter     meter_type;
  v_settings  jsonb;
  r           record;
  v_next_reading numeric;
  v_next_date    date;
begin
  select m.current_reading, m.meter_type, f.settings
    into v_reading, v_meter, v_settings
  from machines m join farms f on f.id = m.farm_id
  where m.id = p_machine;
  if not found then return; end if;

  for r in select * from service_plan_lines where machine_id = p_machine and deleted_at is null loop
    v_next_reading := case when r.interval_hours is not null and r.last_done_reading is not null
                           then r.last_done_reading + r.interval_hours else r.next_due_reading end;
    v_next_date := case when r.interval_months is not null and r.last_done_date is not null
                        then (r.last_done_date + (r.interval_months || ' months')::interval)::date else r.next_due_date end;
    update service_plan_lines
      set next_due_reading = v_next_reading, next_due_date = v_next_date,
          status = app.service_due_status(v_next_reading, v_next_date, v_reading, v_meter, v_settings)
      where id = r.id;
  end loop;
end $$;
revoke execute on function app.recalc_machine_service(uuid) from public, anon, authenticated;

-- The lines saved before this, with whatever status they were given, set right now.
select app.recalc_all_due();
