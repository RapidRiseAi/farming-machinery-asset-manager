-- Two answers that were wrong for some of the people asking (30 Dec 2026, open request 48).
--
--   1. What a tyre has run, and what it cost.
--      A spare was given every kilometre of the vehicle it hangs on: a new one with all its tread read "24 879 km".
--      A tyre taken off without a reading went on running with its old vehicle for good.
--      A meter replaced while the tyre was on made it run nothing at all, and the tyre could not be taken off: the new
--      meter reads less than the old one did when it was fitted.
--      What a tyre cost was shown to a driver who may not see costs anywhere else.
--      And a tyre, or a measurement of one, written down wrong could not be removed.
--      A pressure on its own could not be written down: the form and the table both asked for the tread, and pressure is
--      what is checked every week.
--      Four new tyres for one bakkie took eight forms: each was added alone and then put on alone. A rotation was one
--      form for each tyre, and stopping half way left two of them at one place.
--   2. Which vehicles are out right now.
--      A driver who may see every vehicle (20261218130000) was told only about those assigned to them; any other vehicle
--      stood there as "Available" while somebody was driving it.

-- == (1) Tyres =====================================================================================================
create or replace function app.tyre_cost(p_tyre uuid)
returns bigint
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select t.purchase_cost_cents from public.tyres t where t.id = p_tyre and app.can_view_farm_costs(t.farm_id);
$$;
revoke all on function app.tyre_cost(uuid) from public, anon;
grant execute on function app.tyre_cost(uuid) to authenticated, service_role;
comment on function app.tyre_cost(uuid) is 'What a tyre cost, for those who may see costs; null for anybody else (20261230120000).';

create or replace function app.tyre_life(p_farm uuid)
returns table (
  tyre_id uuid, brand text, pattern text, size text, serial_no text, status tyre_status, purchase_cost_cents bigint,
  new_tread_mm numeric, latest_tread_mm numeric, latest_checked_on date, latest_pressure_kpa numeric, machine_id uuid,
  machine_name text, position_label text, axle tyre_axle, fitted_on date, units_run numeric, meter_type text,
  cost_per_unit_cents numeric
)
language sql
stable
set search_path = public, pg_temp
as $$
  with spans as (
    select f.tyre_id,
           m.meter_type::text as meter_type,
           sum(greatest(
             -- Where it stopped: the reading it came off at; else the last one its vehicle had by that day; still on, the
             -- vehicle's own. What a replaced meter had counted by then is added back.
             coalesce(f.removed_reading,
                      case when f.removed_on is null then m.current_reading else before.reading end,
                      f.fitted_reading)
               + coalesce(swapped.units, 0) - f.fitted_reading, 0)) as units
      from public.tyre_fitments f
      join public.machines m on m.id = f.machine_id
      left join lateral (
        -- The meters replaced while the tyre was on. On the day it went on or came off, which came first is told by the
        -- time it was written down and by which meter the number fits.
        select sum(coalesce(x.previous_reading, x.new_reading) - x.new_reading) as units,
               max(x.replaced_on) as last_on, max(x.created_at) as last_made
          from public.meter_replacements x
         where x.machine_id = f.machine_id and x.deleted_at is null
           and (x.replaced_on > f.fitted_on or (x.replaced_on = f.fitted_on and x.created_at > f.created_at))
           and (f.removed_on is null or x.replaced_on < f.removed_on
                or (x.replaced_on = f.removed_on and coalesce(f.removed_reading < x.previous_reading, true)))
      ) swapped on true
      left join lateral (
        select max(r.reading) as reading
          from public.meter_readings r
         where r.machine_id = f.machine_id and r.deleted_at is null and r.reading_date between f.fitted_on and f.removed_on
           and (swapped.last_on is null or r.reading_date > swapped.last_on
                or (r.reading_date = swapped.last_on and r.created_at >= swapped.last_made))
      ) before on f.removed_on is not null and f.removed_reading is null
     where f.farm_id = p_farm and f.deleted_at is null
       and f.fitted_reading is not null
       -- A spare hangs there; it does not run.
       and f.axle is distinct from 'spare'
     group by f.tyre_id, m.meter_type
  ),
  life as (
    select tyre_id,
           sum(units) as units,
           -- One unit or none. Two different meter types cannot be added.
           case when count(distinct meter_type) = 1 then min(meter_type) else null end as meter_type
      from spans group by tyre_id
  ),
  current_fit as (
    select distinct on (f.tyre_id)
           f.tyre_id, f.machine_id, m.name as machine_name,
           f.position_label, f.axle, f.fitted_on
      from public.tyre_fitments f
      join public.machines m on m.id = f.machine_id
     where f.farm_id = p_farm and f.deleted_at is null and f.removed_on is null
     order by f.tyre_id, f.fitted_on desc
  ),
  latest_tread as (
    select distinct on (c.tyre_id) c.tyre_id, c.tread_mm, c.checked_on
      from public.tyre_checks c
     where c.farm_id = p_farm and c.deleted_at is null and c.tread_mm is not null
     order by c.tyre_id, c.checked_on desc, c.created_at desc
  ),
  latest_pressure as (
    select distinct on (c.tyre_id) c.tyre_id, c.pressure_kpa
      from public.tyre_checks c
     where c.farm_id = p_farm and c.deleted_at is null and c.pressure_kpa is not null
     order by c.tyre_id, c.checked_on desc, c.created_at desc
  ),
  cost as (
    select t.id as tyre_id, app.tyre_cost(t.id) as cents
      from public.tyres t
     where t.farm_id = p_farm and t.deleted_at is null
  )
  select
    t.id, t.brand, t.pattern, t.size, t.serial_no, t.status,
    k.cents, t.new_tread_mm,
    lt.tread_mm, lt.checked_on, lp.pressure_kpa,
    cf.machine_id, cf.machine_name, cf.position_label, cf.axle, cf.fitted_on,
    l.units, l.meter_type,
    case
      when k.cents is null or l.units is null or l.units <= 0
        or l.meter_type is null then null
      else round(k.cents::numeric / l.units, 2)
    end
  from public.tyres t
  join cost k              on k.tyre_id = t.id
  left join life l         on l.tyre_id = t.id
  left join current_fit cf on cf.tyre_id = t.id
  left join latest_tread lt on lt.tyre_id = t.id
  left join latest_pressure lp on lp.tyre_id = t.id
  where t.farm_id = p_farm and t.deleted_at is null
  order by cf.machine_name nulls last, cf.position_label nulls last, t.created_at;
$$;
comment on function app.tyre_life(uuid) is
  'Every tyre with what is left of it, where it is, what it has run (not as a spare, over a replaced meter too) and, for those who may see costs, what it cost (20261230120000).';

-- The column itself, for anybody who asks the table: withheld as a vehicle's price is (20260903074350). What a tyre cost
-- is read through tyre_life only; writing it down is not changed.
revoke select on table public.tyres from authenticated;
do $$
declare v_columns text;
begin
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_columns
    from pg_catalog.pg_attribute a
   where a.attrelid = 'public.tyres'::regclass and a.attnum > 0 and not a.attisdropped
     and a.attname <> 'purchase_cost_cents';
  execute format('grant select (%s) on table public.tyres to authenticated', v_columns);
end $$;

-- A tyre cannot come off at less than it went on at, unless the meter was replaced in between.
alter table public.tyre_fitments drop constraint if exists tyre_fitments_reading_ck;
create or replace function app.tyre_runs_forward()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.removed_reading >= new.fitted_reading or exists (
    select 1 from public.meter_replacements x
     where x.machine_id = new.machine_id and x.deleted_at is null and x.replaced_on >= new.fitted_on
       and (new.removed_on is null or x.replaced_on <= new.removed_on)
  ) then
    return new;
  end if;
  raise exception 'A tyre cannot come off at less than it went on at.' using errcode = 'check_violation';
end
$$;
revoke all on function app.tyre_runs_forward() from public, anon, authenticated, service_role;
drop trigger if exists tyre_fitments_run_forward on public.tyre_fitments;
create trigger tyre_fitments_run_forward
  before insert or update of fitted_reading, removed_reading on public.tyre_fitments
  for each row when (new.fitted_reading is not null and new.removed_reading is not null)
  execute function app.tyre_runs_forward();

-- A tyre or a measurement written down wrong can be removed (20261206140000 explains the two halves of a soft delete).
do $$
declare v_table text;
begin
  foreach v_table in array array['tyres', 'tyre_checks'] loop
    execute format('drop trigger if exists soft_delete_stamp on public.%I', v_table);
    execute format('create trigger soft_delete_stamp before update of deleted_at on public.%I
                      for each row execute function app_soft_delete_stamp()', v_table);
    execute format('drop policy if exists soft_delete_own on public.%I', v_table);
    execute format('create policy soft_delete_own on public.%I as permissive for select to authenticated
                      using (deleted_at = now() and deleted_by = (select auth.uid()))', v_table);
  end loop;
end $$;

-- The weekly check is the pressure; the tread is measured now and then. Either says something, nothing does not.
alter table public.tyre_checks alter column tread_mm drop not null;
alter table public.tyre_checks drop constraint if exists tyre_checks_says_something_ck;
alter table public.tyre_checks add constraint tyre_checks_says_something_ck check (tread_mm is not null or pressure_kpa is not null);
-- A flat tyre reads nothing at all, and that is worth writing down.
alter table public.tyre_checks drop constraint if exists tyre_checks_pressure_ck;
alter table public.tyre_checks add constraint tyre_checks_pressure_ck check (pressure_kpa is null or pressure_kpa >= 0);

-- Tyres put where they go, all of it or nothing. New ones (p_tyre has no id) are written down first, one for each place,
-- or p_count of them for the store when there is no vehicle: a set is bought and fitted together. What stood at those
-- places (p_off) comes off in the same step; replacing four worn tyres was twelve forms.
create or replace function app.put_tyres(
  p_farm uuid, p_tyre jsonb, p_count integer default 1, p_machine uuid default null, p_places jsonb default null,
  p_on date default null, p_reading numeric default null, p_off uuid[] default null, p_scrap boolean default false
) returns integer
language plpgsql
set search_path = public, pg_temp
set timezone = 'Africa/Johannesburg'
as $$
declare
  v_places jsonb := case when p_machine is null then null else coalesce(p_places, '[{}]'::jsonb) end;
  v_count  integer := coalesce(jsonb_array_length(v_places), p_count);
  v_id     uuid;
begin
  if v_count is null or v_count not between 1 and 40 or (p_tyre ? 'id' and v_count <> 1) then
    raise exception 'Between one and forty tyres at a time.' using errcode = 'check_violation';
  end if;
  foreach v_id in array coalesce(p_off, '{}') loop
    perform app.remove_tyre(v_id, 'replaced', p_on, p_reading, p_scrap);
  end loop;
  for i in 0 .. v_count - 1 loop
    if p_tyre ? 'id' then
      v_id := (p_tyre->>'id')::uuid;
    else
      insert into public.tyres
        (farm_id, brand, pattern, size, serial_no, purchase_date, purchase_cost_cents, supplier, new_tread_mm, notes, created_by)
      values (p_farm, p_tyre->>'brand', p_tyre->>'pattern', p_tyre->>'size',
              -- Of a set each has its own number: they are typed with commas between them, in the order of the places.
              case when v_count = 1 then p_tyre->>'serial_no' else nullif(btrim(split_part(p_tyre->>'serial_no', ',', i + 1)), '') end,
              (p_tyre->>'purchase_date')::date,
              (p_tyre->>'purchase_cost_cents')::bigint, p_tyre->>'supplier', (p_tyre->>'new_tread_mm')::numeric, p_tyre->>'notes', auth.uid())
      returning id into v_id;
    end if;
    if v_places is not null then
      perform app.fit_tyre(v_id, p_machine, coalesce(v_places->i->>'axle', 'other')::tyre_axle, v_places->i->>'position', p_on, p_reading);
    end if;
  end loop;
  return v_count;
end $$;
revoke all on function app.put_tyres(uuid, jsonb, integer, uuid, jsonb, date, numeric, uuid[], boolean) from public, anon;
grant execute on function app.put_tyres(uuid, jsonb, integer, uuid, jsonb, date, numeric, uuid[], boolean) to authenticated, service_role;
create or replace function public.put_tyres(
  p_farm uuid, p_tyre jsonb, p_count integer default 1, p_machine uuid default null, p_places jsonb default null,
  p_on date default null, p_reading numeric default null, p_off uuid[] default null, p_scrap boolean default false
) returns integer
language sql set search_path = public, app, pg_temp as $$
  select app.put_tyres(p_farm, p_tyre, p_count, p_machine, p_places, p_on, p_reading, p_off, p_scrap);
$$;
revoke all on function public.put_tyres(uuid, jsonb, integer, uuid, jsonb, date, numeric, uuid[], boolean) from public, anon;
grant execute on function public.put_tyres(uuid, jsonb, integer, uuid, jsonb, date, numeric, uuid[], boolean) to authenticated, service_role;
comment on function public.put_tyres(uuid, jsonb, integer, uuid, jsonb, date, numeric, uuid[], boolean) is
  'Put tyres where they go, writing new ones down first and taking off what stood there, all or nothing (20261230120000).';

-- Tyres that change places on one vehicle, all of them or none. p_moves: [{"id", "axle", "position"}, ...].
create or replace function app.swap_tyres(p_machine uuid, p_moves jsonb, p_on date default null, p_reading numeric default null)
returns integer
language plpgsql
set search_path = public, pg_temp
set timezone = 'Africa/Johannesburg'
as $$
declare v_move jsonb;
begin
  for v_move in select * from jsonb_array_elements(p_moves) loop
    -- Somebody may have taken it off since the form was opened: then nothing changes places.
    if not exists (
      select 1 from public.tyre_fitments f
       where f.tyre_id = (v_move->>'id')::uuid and f.machine_id = p_machine and f.removed_on is null and f.deleted_at is null
    ) then
      raise exception 'That tyre is not fitted to anything.' using errcode = 'P0002';
    end if;
    perform app.fit_tyre((v_move->>'id')::uuid, p_machine, coalesce(v_move->>'axle', 'other')::tyre_axle, v_move->>'position', p_on, p_reading);
  end loop;
  return jsonb_array_length(p_moves);
end $$;
revoke all on function app.swap_tyres(uuid, jsonb, date, numeric) from public, anon;
grant execute on function app.swap_tyres(uuid, jsonb, date, numeric) to authenticated, service_role;
create or replace function public.swap_tyres(p_machine uuid, p_moves jsonb, p_on date default null, p_reading numeric default null)
returns integer
language sql set search_path = public, app, pg_temp as $$
  select app.swap_tyres(p_machine, p_moves, p_on, p_reading);
$$;
revoke all on function public.swap_tyres(uuid, jsonb, date, numeric) from public, anon;
grant execute on function public.swap_tyres(uuid, jsonb, date, numeric) to authenticated, service_role;
comment on function public.swap_tyres(uuid, jsonb, date, numeric) is 'Tyres that change places on one vehicle, all of them or none (20261230120000).';

-- == (2) Vehicles in use ===========================================================================================
-- The same as 20261211100000, but the vehicles are those the person's own rule shows them.
create or replace function public.machines_in_use(p_farm uuid)
returns table (machine_id uuid, driver_name text, started_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role public.user_role;
begin
  if v_uid is null or p_farm is null or not app.has_farm_access(p_farm) then
    return;
  end if;
  perform app.require_open_farm(p_farm, false);
  v_role := app.effective_farm_role(v_uid, p_farm);
  return query
    select s.machine_id,
           case when app.is_rr_admin() or v_role in ('owner', 'manager', 'mechanic') or s.driver_id = v_uid
                then u.name end,
           s.started_at
      from public.driving_sessions s
      join public.machines m on m.id = s.machine_id and m.farm_id = s.farm_id
      left join public.users u on u.id = s.driver_id
     where s.farm_id = p_farm
       and s.ended_at is null
       and m.deleted_at is null
       and (app.is_rr_admin() or app.row_visible_to_role(m.farm_id, m.id));
end $$;
revoke all on function public.machines_in_use(uuid) from public, anon;
grant execute on function public.machines_in_use(uuid) to authenticated;
comment on function public.machines_in_use(uuid) is
  'Which of the vehicles the caller may see are being driven right now, since when, and by whom for those who may know (20261230120000).';
