-- Services as a farm records them (28 Dec 2026, open request 47: "make sure the system is full
-- proof for each scenario ... go over the service plans and parts and reminders systems").
--
-- 1. A vehicle that goes by kilometres has its own "due soon" window. recalc_machine_service used
--    due_soon_hours (25 unless changed) for every meter, so a truck serviced every 15 000 km read
--    OK at 14 976 km and Overdue at 15 000: a lorry covers 25 km in twenty minutes, and nobody was
--    warned before it was late. due_soon_km (1 000 km unless the owner chooses) is the window for a
--    km meter; an hours meter keeps due_soon_hours, a date keeps due_soon_days.
--
-- 2. An interval is more than nothing. A plan line saved with 0 hours (the form allowed min 0) was
--    due the moment it was done and overdue for ever. No line on the live database has one
--    (checked 28 Dec 2026: 20 lines, none at or below 0).
--
-- 3. "Mark done" leaves a record. It rewrote the plan line's last-done date and reading and nothing
--    else: the service was in no history, on no job card, and the bill and the parts had nowhere
--    to go. public.record_service_done records it as a workshop would: one scheduled-service job
--    card covering the tasks that were done, completed on the day given. Completion
--    (app_jobcard_completed) resets each task, logs the reading and moves the meter exactly as for
--    a card worked through the screens, and the card then waits for review like any other, so the
--    invoice and the parts can still be added before it is approved.

-- == 1. The km window ==========================================================================
create or replace function app.recalc_machine_service(p_machine uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set "TimeZone" to 'Africa/Johannesburg'
as $$
declare
  v_reading   numeric;
  v_meter     meter_type;
  v_settings  jsonb;
  v_due_hours numeric;
  v_due_km    numeric;
  v_due_meter numeric;
  v_due_days  int;
  r           record;
  v_next_reading numeric;
  v_next_date    date;
  v_status    service_line_status;
begin
  select m.current_reading, m.meter_type, f.settings
    into v_reading, v_meter, v_settings
  from machines m join farms f on f.id = m.farm_id
  where m.id = p_machine;
  if not found then return; end if;

  -- A number the owner typed, or the default: a stray value in the settings blob must not stop
  -- every service on the farm from being worked out.
  v_due_hours := case when coalesce(v_settings->>'due_soon_hours', '') ~ '^[0-9]+([.][0-9]+)?$'
                      then (v_settings->>'due_soon_hours')::numeric else 25 end;
  v_due_km    := case when coalesce(v_settings->>'due_soon_km', '') ~ '^[0-9]+([.][0-9]+)?$'
                      then (v_settings->>'due_soon_km')::numeric else 1000 end;
  v_due_days  := case when coalesce(v_settings->>'due_soon_days', '') ~ '^[0-9]{1,5}$'
                      then (v_settings->>'due_soon_days')::int else 14 end;
  v_due_meter := case when v_meter = 'km' then v_due_km else v_due_hours end;

  for r in select * from service_plan_lines where machine_id = p_machine and deleted_at is null loop
    v_next_reading := case when r.interval_hours is not null and r.last_done_reading is not null
                           then r.last_done_reading + r.interval_hours else r.next_due_reading end;
    v_next_date := case when r.interval_months is not null and r.last_done_date is not null
                        then (r.last_done_date + (r.interval_months || ' months')::interval)::date else r.next_due_date end;

    if (v_next_reading is not null and v_meter in ('hours','km') and v_reading is not null and v_reading >= v_next_reading)
       or (v_next_date is not null and current_date >= v_next_date) then
      v_status := 'overdue';
    elsif (v_next_reading is not null and v_meter in ('hours','km') and v_reading is not null and v_reading >= v_next_reading - v_due_meter)
       or (v_next_date is not null and current_date >= v_next_date - v_due_days) then
      v_status := 'due_soon';
    else
      v_status := 'ok';
    end if;

    update service_plan_lines
      set next_due_reading = v_next_reading, next_due_date = v_next_date, status = v_status
      where id = r.id;
  end loop;
end $$;
revoke execute on function app.recalc_machine_service(uuid) from public, anon, authenticated;
comment on function app.recalc_machine_service(uuid) is
  'A plan line''s next due point and status; km meters use due_soon_km (20261228100000).';

-- Every km vehicle's lines read their new window now, not at the next reading or overnight.
do $$
declare v uuid;
begin
  for v in select m.id from public.machines m where m.meter_type = 'km' and m.deleted_at is null
             and exists (select 1 from public.service_plan_lines l where l.machine_id = m.id and l.deleted_at is null) loop
    perform app.recalc_machine_service(v);
  end loop;
end $$;

-- == 2. An interval is more than nothing ========================================================
alter table public.service_plan_lines drop constraint if exists service_plan_lines_interval_positive_ck;
alter table public.service_plan_lines add constraint service_plan_lines_interval_positive_ck
  check ((interval_hours is null or interval_hours > 0) and (interval_months is null or interval_months > 0));

-- == 3. A service done, on record ===============================================================
create or replace function public.record_service_done(
  p_machine uuid,
  p_lines   uuid[],
  p_reading numeric,
  p_date    date,
  p_note    text default null,
  p_capture uuid default null
)
returns uuid
language plpgsql
set search_path = public, pg_temp
set "TimeZone" to 'Africa/Johannesburg'
as $$
declare
  v_farm   uuid;
  v_meter  meter_type;
  v_role   user_role;
  v_id     uuid;
  v_tasks  text;
  v_found  int;
  v_asked  int;
  v_vat_text text;
  v_vat    integer := 1500;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select m.farm_id, m.meter_type into v_farm, v_meter
    from public.machines m
   where m.id = p_machine and m.deleted_at is null;
  if v_farm is null or not app.has_farm_access(v_farm) then
    raise exception 'not-found' using errcode = '22023';
  end if;
  -- The people who keep the plan: the same as change it (service_plan_refresh). They see every
  -- vehicle, so asking row_visible_to_role after this only matters for a future narrower role.
  v_role := app.effective_farm_role(auth.uid(), v_farm);
  if coalesce(v_role::text, '') not in ('rr_admin', 'owner', 'manager') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not app.row_visible_to_role(v_farm, p_machine) then
    raise exception 'not-found' using errcode = '22023';
  end if;
  -- A stopped business is refused by job_cards' own pay gate (20261112090000) on the insert below.

  -- The same request again (a double tap, a save replayed from the phone): the card it made.
  if p_capture is not null then
    select j.id into v_id from public.job_cards j where j.id = p_capture and j.farm_id = v_farm;
    if found then return v_id; end if;
  end if;

  if p_date is null or p_date > current_date then
    raise exception 'service-done-future' using errcode = '22023';
  end if;
  if v_meter <> 'none' and (p_reading is null or p_reading < 0 or p_reading > 99999999999.9) then
    raise exception 'job-meter-required' using errcode = '22023';
  end if;
  if char_length(coalesce(p_note, '')) > 2000 then
    raise exception 'bad-request' using errcode = '22023';
  end if;

  v_asked := coalesce(cardinality(array(select distinct x from unnest(p_lines) x where x is not null)), 0);
  select count(*), string_agg(l.task, ', ' order by l.task)
    into v_found, v_tasks
    from public.service_plan_lines l
   where l.id = any(coalesce(p_lines, '{}'::uuid[]))
     and l.machine_id = p_machine and l.farm_id = v_farm and l.deleted_at is null;
  if v_asked = 0 then
    raise exception 'service-done-no-task' using errcode = '22023';
  end if;
  if v_found <> v_asked then
    raise exception 'not-found' using errcode = '22023';
  end if;

  select f.settings ->> 'vat_rate_bps' into v_vat_text from public.farms f where f.id = v_farm;
  if v_vat_text ~ '^[0-9]{1,5}$' and v_vat_text::numeric between 0 and 10000 then
    v_vat := v_vat_text::integer;
  end if;

  insert into public.job_cards (
    id, farm_id, machine_id, type, status, date_in, meter_reading,
    reported_problem, work_performed, mechanic_user_id, vat_rate_bps
  ) values (
    coalesce(p_capture, gen_random_uuid()), v_farm, p_machine, 'scheduled_service', 'open', p_date,
    case when v_meter <> 'none' then p_reading end,
    left(v_tasks, 2000), coalesce(nullif(btrim(p_note), ''), left(v_tasks, 2000)), auth.uid(), v_vat
  ) returning id into v_id;

  insert into public.job_card_service_lines (job_card_id, service_plan_line_id, farm_id, machine_id)
    select v_id, l.id, v_farm, p_machine
      from public.service_plan_lines l
     where l.id = any(p_lines) and l.machine_id = p_machine and l.farm_id = v_farm and l.deleted_at is null;

  -- Through the same steps a card worked on the screens takes, so every check and every effect of
  -- completion (the tasks reset, the reading logged, the meter moved) is the workflow's own.
  update public.job_cards set status = 'in_progress' where id = v_id and farm_id = v_farm;
  update public.job_cards set status = 'completed', date_out = p_date where id = v_id and farm_id = v_farm;
  return v_id;
end $$;
revoke execute on function public.record_service_done(uuid, uuid[], numeric, date, text, uuid) from public, anon;
grant execute on function public.record_service_done(uuid, uuid[], numeric, date, text, uuid) to authenticated;
-- The release probe reads this comment (scripts/apply_pending.mjs).
comment on function public.record_service_done(uuid, uuid[], numeric, date, text, uuid) is
  'Mark done as a completed scheduled-service job card covering the tasks done (20261228100000).';

-- == 4. A window changed reads at once ===========================================================
-- Changing "due soon" in Settings waited for the nightly pass to show: an owner who widened the
-- window saw every service still OK until 05:00. The whole business's plan, worked out now, by the
-- people who may change the settings (update_farm_settings).
create or replace function public.service_plan_refresh_farm(p_farm uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v uuid; n int := 0;
begin
  if not app.has_farm_access(p_farm)
     or coalesce(app.effective_farm_role((select auth.uid()), p_farm)::text, '') not in ('rr_admin', 'owner', 'manager') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Like every change a person makes: not on a business that is suspended or closed.
  perform app.require_open_farm(p_farm, true);
  for v in select m.id from public.machines m
            where m.farm_id = p_farm and m.deleted_at is null
              and exists (select 1 from public.service_plan_lines l where l.machine_id = m.id and l.deleted_at is null) loop
    perform app.recalc_machine_service(v);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.service_plan_refresh_farm(uuid) from public, anon;
grant execute on function public.service_plan_refresh_farm(uuid) to authenticated;
