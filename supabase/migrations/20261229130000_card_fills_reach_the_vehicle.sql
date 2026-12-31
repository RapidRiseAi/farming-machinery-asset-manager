-- 20261229130000_card_fills_reach_the_vehicle.sql
-- Fuel bought on a card is fuel a vehicle used (29 Dec 2026, open request 48).
--
-- A statement's fills were matched to a vehicle by registration as they came in, booked a cost,
-- and went no further:
--   1. a fill whose registration matched nothing could only be "marked as checked". Nobody could
--      say which vehicle it was, and its cost, booked on the insert only, would not have followed;
--   2. its litres reached neither the vehicle's fuel use, the reports, the dashboard nor the
--      assistant, so a fleet that fills up on cards read "no fuel" beside its own statements;
--   3. the kilometres on the statement never reached the vehicle or its services.

-- == (1) The cost follows the fill's vehicle, whenever that is known ==========================
create or replace function public.app_cost_from_fuel_card() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.machine_id is null then
    update cost_entries set deleted_at = coalesce(deleted_at, now())
      where source_type = 'fuel_card' and source_id = new.id and deleted_at is null;
  elsif exists (select 1 from cost_entries where source_type = 'fuel_card' and source_id = new.id) then
    update cost_entries
       set machine_id = new.machine_id, amount_cents = new.amount_cents,
           occurred_on = (new.occurred_at at time zone 'Africa/Johannesburg')::date,
           note = new.merchant, deleted_at = null, deleted_by = null
     where source_type = 'fuel_card' and source_id = new.id;
  else
    insert into cost_entries (farm_id, machine_id, type, amount_cents, source_type, source_id, occurred_on, note)
    values (new.farm_id, new.machine_id, 'fuel', new.amount_cents, 'fuel_card', new.id,
            (new.occurred_at at time zone 'Africa/Johannesburg')::date, new.merchant);
  end if;
  return new;
end $$;
revoke execute on function public.app_cost_from_fuel_card() from public, anon, authenticated;

drop trigger if exists fuel_card_transactions_cost on public.fuel_card_transactions;
create trigger fuel_card_transactions_cost
  after insert or update of machine_id on public.fuel_card_transactions
  for each row execute function public.app_cost_from_fuel_card();

-- == (2) The kilometres on a statement move the vehicle and its services ======================
-- What is keyed in at a pump is often a guess, or has a digit too many, and a reading makes
-- services due. src/lib/fuel-cards.ts flags those ("odometer_back", "odometer_jump") and a
-- flagged one stays on the fill only; so does one that would have the vehicle do more than
-- 1 500 km a day (`KM_A_DAY` there) since it was last read, whoever wrote the row. Otherwise the
-- rules of `app.road_meter_reading` (20261229100000): a km meter, and only ever forwards.
--
-- The reading knows its fill, as a fuel draw's does, so a fill that turns out to be another
-- vehicle's takes its reading away again (`meter_readings_voided` puts the vehicle back).
alter table public.meter_readings
  add column if not exists source_fuel_card_id uuid
    references public.fuel_card_transactions(id) on delete set null;
comment on column public.meter_readings.source_fuel_card_id is
  'The fuel card fill this reading was keyed in at (20261229130000). Voided when the fill moves to another vehicle.';
create index if not exists meter_readings_source_fuel_card_idx
  on public.meter_readings (source_fuel_card_id)
  where source_fuel_card_id is not null;

create or replace function app.fuel_card_meter_reading() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_current numeric;
  v_date    date;
  -- A statement with a date still to come never dates a reading in the future.
  v_day     date := (least(new.occurred_at, now()) at time zone 'Africa/Johannesburg')::date;
begin
  if tg_op = 'UPDATE' then
    if new.machine_id is not distinct from old.machine_id then
      return null;
    end if;
    update public.meter_readings
       set deleted_at = now(), deleted_by = auth.uid(), voided_reason = 'Fuel card fill moved to another vehicle'
     where source_fuel_card_id = new.id and deleted_at is null;
  end if;
  if new.machine_id is null or new.odometer is null or new.odometer <= 0
     or new.flags && array['odometer_back', 'odometer_jump'] then
    return null;
  end if;
  select m.current_reading, m.current_reading_date into v_current, v_date
    from public.machines m
   where m.id = new.machine_id and m.farm_id = new.farm_id and m.deleted_at is null
     and m.status not in ('retired', 'sold') and m.meter_type::text = 'km'
     for update;
  if not found or (v_date is not null and v_day < v_date)
     or (v_current is not null
         and (new.odometer <= v_current or new.odometer > v_current + 1500 * (v_day - coalesce(v_date, v_day) + 1))) then
    return null;
  end if;
  insert into public.meter_readings (farm_id, machine_id, reading, reading_date, source, by_user, source_fuel_card_id)
    values (new.farm_id, new.machine_id, new.odometer, v_day, 'app'::meter_source, auth.uid(), new.id);
  return null;
end $$;
revoke execute on function app.fuel_card_meter_reading() from public, anon, authenticated;

drop trigger if exists fuel_card_transactions_reading on public.fuel_card_transactions;
create trigger fuel_card_transactions_reading
  after insert or update of machine_id on public.fuel_card_transactions
  for each row execute function app.fuel_card_meter_reading();

-- == (3) Every litre a vehicle took, wherever it was filled ===================================
-- Draws from the business's own tanks and fills bought on a card, in one shape, for everything
-- that asks what a vehicle uses. The table itself (card numbers, what was spent) stays with
-- owners and managers; through this view whoever may see the vehicle sees the litres, and the
-- amount and the garage only if they may see costs, exactly as `fuel_issues_visible` does.
-- A statement's odometer is kilometres: it measures the use of a vehicle that counts them, and
-- never when it was flagged as wrong.
-- A fill that uses far more than the vehicle usually does is said once, as a tank draw's is.
alter table public.fuel_card_transactions add column if not exists anomaly_notified_at timestamptz;

drop policy if exists fuel_card_transactions_use on public.fuel_card_transactions;
create policy fuel_card_transactions_use on public.fuel_card_transactions
  for select to fleetwise_cost_reader
  using (machine_id is not null
         and app.row_visible_to_role(farm_id, machine_id)
         and app.partner_scope(farm_id, 'costs')
         and app.whatsapp_scope(farm_id));
grant select on table public.fuel_card_transactions to fleetwise_cost_reader;

create or replace view public.vehicle_fuel
with (security_barrier = true) as
select i.id, i.farm_id, i.tank_id, i.machine_id, i.date, i.litres, i.meter_reading, i.cost_cents, i.cost_estimated,
       i.activity, i.anomaly_notified_at, i.by_user, i.driver_name, 'tank'::text as source, null::text as place, i.created_at
  from public.fuel_issues_visible i
 where i.deleted_at is null
union all
select c.id, c.farm_id, null::uuid, c.machine_id, (c.occurred_at at time zone 'Africa/Johannesburg')::date, c.litres,
       case when not (c.flags && array['odometer_back', 'odometer_jump'])
             and (select m.meter_type::text from public.machines m where m.id = c.machine_id) = 'km' then c.odometer end,
       case when app.can_view_farm_costs(c.farm_id) then c.amount_cents end, false,
       null::text, c.anomaly_notified_at, null::uuid, c.driver_ref, 'card'::text,
       case when app.can_view_farm_costs(c.farm_id) then c.merchant end, c.created_at
  from public.fuel_card_transactions c
 where c.machine_id is not null;

comment on view public.vehicle_fuel is
  'What a vehicle was filled with: draws from own tanks and matched card fills (20261229130000).';

grant create on schema public to fleetwise_cost_reader;
alter view public.vehicle_fuel owner to fleetwise_cost_reader;
revoke create on schema public from fleetwise_cost_reader;
revoke all on public.vehicle_fuel from public, anon, authenticated;
grant select on public.vehicle_fuel to authenticated, service_role;

-- == (4) What asks how much fuel a vehicle uses, asks that ====================================
-- The same functions as before (0242, 20261005130000), reading `vehicle_fuel`, and right about a
-- fill whose meter nobody wrote down (often so at a garage). Its litres were left out while the
-- distance they covered was counted, so use read too low, and the next ordinary fill looked like
-- far too much. They now belong to the next fill that does have a reading: `loose` is what was
-- taken without one up to and including that day. `computeConsumption` in src/lib/fuel.ts is the
-- same sum.
create or replace function app.machine_fuel_consumption(p_machine uuid)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with mt as (select meter_type from public.machines where id = p_machine),
  taken as (
    select fi.id, fi.date, fi.litres, fi.meter_reading,
           coalesce(sum(fi.litres) filter (where fi.meter_reading is null) over (order by fi.date), 0) as loose
    from public.vehicle_fuel fi
    where fi.machine_id = p_machine and fi.litres is not null and fi.litres > 0
  ),
  ordered as (
    select litres, meter_reading, loose,
           lag(meter_reading) over w as prev_meter, lag(loose) over w as prev_loose
    from taken
    where meter_reading is not null
    window w as (order by meter_reading, date, id)
  ),
  intervals as (
    select litres + greatest(loose - prev_loose, 0) as litres, (meter_reading - prev_meter) as md
    from ordered
    where prev_meter is not null and meter_reading - prev_meter > 0
  ),
  agg as (
    select coalesce(sum(litres), 0)::numeric as litres,
           coalesce(sum(md), 0)::numeric     as span,
           count(*)::int                     as n
    from intervals
  )
  select jsonb_build_object(
    'unit',        (select meter_type from mt),
    'litres',      a.litres,
    'meter_span',  a.span,
    'intervals',   a.n,
    'consumption', case when a.span > 0 then round(a.litres / a.span, 4) else null end,
    'per_100km',   case when (select meter_type from mt) = 'km' and a.span > 0
                        then round(a.litres / a.span * 100, 2) else null end
  ) from agg a;
$$;

create or replace function public.assistant_fuel_summary(
  p_farm uuid, p_from date, p_to date, p_by text default 'machine', p_machine uuid default null
) returns table (machine_id uuid, month date, litres numeric, cost_cents bigint, draws integer, priced_draws integer)
language plpgsql stable
set search_path = public, pg_temp
as $$
begin
  if p_farm is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 1100
     or p_by is null or p_by not in ('machine', 'month') then
    raise exception 'A farm, a period of at most three years and machine or month are required.'
      using errcode = '22023';
  end if;
  return query
    select case when p_by = 'machine' then fi.machine_id else p_machine end,
           case when p_by = 'month' then date_trunc('month', fi.date)::date end,
           coalesce(sum(fi.litres), 0)::numeric,
           sum(fi.cost_cents)::bigint,
           count(*)::integer,
           count(fi.cost_cents)::integer
      from public.vehicle_fuel fi
     where fi.farm_id = p_farm
       and fi.date between p_from and p_to
       and (p_machine is null or fi.machine_id = p_machine)
     group by 1, 2;
end $$;

create or replace function public.assistant_fuel_consumption(
  p_farm uuid, p_from date, p_to date, p_machine uuid default null
) returns table (machine_id uuid, interval_litres numeric, meter_span numeric, intervals integer)
language plpgsql stable
set search_path = public, pg_temp
as $$
begin
  if p_farm is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 1100 then
    raise exception 'A farm and a period of at most three years are required.' using errcode = '22023';
  end if;
  return query
    with taken as (
      select fi.id, fi.machine_id, fi.date, fi.litres, fi.meter_reading,
             coalesce(sum(fi.litres) filter (where fi.meter_reading is null)
               over (partition by fi.machine_id order by fi.date), 0) as loose
        from public.vehicle_fuel fi
       where fi.farm_id = p_farm
         and fi.machine_id is not null
         and fi.litres > 0
         and fi.date between p_from and p_to
         and (p_machine is null or fi.machine_id = p_machine)
    ),
    metered as (
      select tk.machine_id, tk.meter_reading,
             lag(tk.meter_reading) over w as previous,
             tk.litres + greatest(tk.loose - lag(tk.loose) over w, 0) as litres
        from taken tk
       where tk.meter_reading is not null
      window w as (partition by tk.machine_id order by tk.meter_reading, tk.date, tk.id)
    )
    select m.machine_id,
           coalesce(sum(m.litres) filter (where m.meter_reading - m.previous > 0), 0)::numeric,
           coalesce(sum(m.meter_reading - m.previous) filter (where m.meter_reading - m.previous > 0), 0)::numeric,
           (count(*) filter (where m.meter_reading - m.previous > 0))::integer
      from metered m
     group by m.machine_id;
end $$;

-- == (5) "Used far more than usual" looks at card fills too ===================================
-- 0242's nightly check, over both kinds. A statement comes in a month late, so a card fill is
-- judged for two months; an older one brought in for the record raises nothing.
create or replace function app.enqueue_fuel_anomalies()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r               record;
  v_payload       jsonb;
  v_deliver_after timestamptz;
begin
  for r in
    with taken as (
      select fi.id, 'tank'::text as source, fi.farm_id, fi.machine_id, fi.date, fi.litres, fi.meter_reading, fi.anomaly_notified_at
        from fuel_issues fi
       where fi.deleted_at is null
      union all
      select c.id, 'card', c.farm_id, c.machine_id, (c.occurred_at at time zone 'Africa/Johannesburg')::date, c.litres,
             case when km.meter_type = 'km' and not (c.flags && array['odometer_back', 'odometer_jump']) then c.odometer end,
             c.anomaly_notified_at
        from fuel_card_transactions c
        join machines km on km.id = c.machine_id
    ),
    watched as (
      select fi.*, m.name as machine_name, m.meter_type, f.settings,
             coalesce(sum(fi.litres) filter (where fi.meter_reading is null)
               over (partition by fi.machine_id order by fi.date), 0) as loose
      from taken fi
      join machines m on m.id = fi.machine_id
      join farms    f on f.id = fi.farm_id
      where fi.machine_id is not null and fi.litres is not null and fi.litres > 0
        and m.deleted_at is null and m.status not in ('retired','sold')
        and m.meter_type in ('hours','km')
        and f.deleted_at is null and f.status in ('trial','active')
    ),
    base as (
      select id, source, farm_id, machine_id, date, meter_reading, anomaly_notified_at, machine_name, meter_type, settings,
             litres + greatest(loose - coalesce(lag(loose) over w, loose), 0) as litres,
             lag(meter_reading) over w as prev_meter
      from watched
      where meter_reading is not null
      window w as (partition by machine_id order by meter_reading, date, id)
    ),
    intervals as (
      select *, litres / (meter_reading - prev_meter) as consumption
      from base
      where prev_meter is not null and meter_reading - prev_meter > 0
    ),
    ranked as (
      select *,
        -- What it usually uses: every litre before over all the hours or kilometres before, as the screens say it
        -- (latestInterval in src/lib/fuel.ts). It was the average of each fill's own rate, where one fill after a single
        -- hour weighed as much as three hundred hours of work: 310 L in an hour put "usual" at four times the truth for
        -- good, and diesel stolen after that stayed under it.
        sum(litres) over earlier / nullif(sum(meter_reading - prev_meter) over earlier, 0) as baseline,
        count(*) over earlier as prior_n
      from intervals
      window earlier as (partition by machine_id order by meter_reading, date, id rows between unbounded preceding and 1 preceding)
    )
    select id, source, farm_id, machine_id, machine_name, meter_type, date, litres, settings,
           consumption, baseline, prior_n
    from ranked
    where anomaly_notified_at is null
      and (source = 'tank' or date >= current_date - 62)
      and baseline is not null and baseline > 0
      and prior_n >= coalesce((settings->>'fuel_anomaly_min_history')::int, 3)
      and consumption > baseline * (1 + coalesce((settings->>'fuel_anomaly_pct')::numeric, 50) / 100.0)
  loop
    v_payload := jsonb_build_object(
      'issue_id',    r.id,
      'machine_id',  r.machine_id,
      'machine_name', r.machine_name,
      'unit',        r.meter_type,
      'date',        r.date,
      'litres',      r.litres,
      'consumption', round(r.consumption, 4),
      'baseline',    round(r.baseline, 4),
      'delta_pct',   round((r.consumption / r.baseline - 1) * 100, 0)
    );
    v_deliver_after := app.quiet_deliver_after(r.settings);
    perform app.notify_farm(r.farm_id, 'fuel_anomaly', v_payload, v_deliver_after);
    if r.source = 'card' then
      update fuel_card_transactions set anomaly_notified_at = now() where id = r.id;
    else
      update fuel_issues set anomaly_notified_at = now() where id = r.id;
    end if;
  end loop;
end $$;

-- == (6) Said once, remembered ================================================================
-- Which vehicle each registration and each card was, by the latest fill on it. The next statement
-- is read with it, so a registration somebody has explained is never asked about again
-- (`rememberedVehicles` in src/lib/fuel-cards.ts). The caller's own rights: owners and managers.
create or replace function public.fuel_card_memory(p_farm uuid)
returns table (id uuid, vehicle_ref text, card_ref text, machine_id uuid, occurred_at timestamptz)
language sql stable
set search_path = public, pg_temp
as $$
  select distinct on (upper(regexp_replace(coalesce(f.vehicle_ref, ''), '[^A-Za-z0-9]', '', 'g')), f.card_ref, f.machine_id)
         f.id, f.vehicle_ref, f.card_ref, f.machine_id, f.occurred_at
    from public.fuel_card_transactions f
   where f.farm_id = p_farm and f.machine_id is not null
   order by upper(regexp_replace(coalesce(f.vehicle_ref, ''), '[^A-Za-z0-9]', '', 'g')), f.card_ref, f.machine_id, f.occurred_at desc;
$$;
revoke all on function public.fuel_card_memory(uuid) from public, anon;
grant execute on function public.fuel_card_memory(uuid) to authenticated;
