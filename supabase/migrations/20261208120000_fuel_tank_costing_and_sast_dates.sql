-- Owner-side fixes from the 6 December 2026 test-farm run (founder: "go over everything and
-- see whats missing"). Three things a farm owner hit, in one file because they meet in the
-- same writers:
--
--   (1) Diesel drawn from the farm tank never reached a vehicle's costs. A delivery records
--       what the farm paid (and writes NO cost entry, `app_cost_from_fuel_delivery` only
--       retires legacy ones); a draw becomes a vehicle's fuel cost only through its own
--       `cost_cents` (`app_cost_from_fuel_issue`). Nobody types a price at the bowser, so
--       every ordinary draw was R0 on the vehicle and the farm's fuel spend sat on no vehicle
--       at all. A draw without a typed cost is now costed at what that tank's diesel cost:
--       the litres-weighted average ex-VAT price of the tank's deliveries in the 90 days up to
--       the draw, else the latest delivery before it, else the earliest after it. It is
--       marked `cost_estimated`, and re-priced when a delivery is added, changed or removed.
--       A cost a person typed is never touched.
--   (2) A fuel draw's meter reading did not count as a reading. It went into the driver's
--       usage log only, so the machine's hours or km, and every service due date computed
--       from them, stood still while the bowser log moved on. It now writes a meter reading
--       too (linked to the draw, voided with it), on every path: the Fuel page, offline
--       capture, the QR page and the assistant. The Fuel page refuses a reading lower than
--       the machine's current one, as the Readings page does; a path that cannot ask (an
--       offline queue) keeps the draw and skips only the backwards reading.
--   (3) "Today" was decided in UTC. `current_date` is the server's date and Supabase runs
--       UTC, so between 00:00 and 02:00 SAST it is still yesterday: a reading or draw entered
--       just after midnight was "in the future", and the service engine's due dates flipped
--       two hours late. The farm-facing functions below now run with the session time zone
--       set to Africa/Johannesburg, so `current_date`, `now()::date` and `date_trunc('day')`
--       inside them all mean the South African day. Billing, sign-up and closure functions are
--       deliberately NOT changed here: their calendar is the billing engine's and is pinned by
--       its own suites.

-- == (1) Costing a draw from its tank ===========================================

alter table public.fuel_issues
  add column if not exists cost_estimated boolean not null default false;

comment on column public.fuel_issues.cost_estimated is
  'True when cost_cents was not typed but priced from the tank''s deliveries '
  '(app.fuel_tank_price). Re-priced when the tank''s deliveries change.';

-- What a litre from this tank cost, ex VAT, for a draw on p_date. Invoker rights, callable
-- only from the triggers below (owner rights): a tank id alone must never read a price.
create or replace function app.fuel_tank_price(p_tank uuid, p_date date)
returns table (price_per_l_cents bigint, vat_rate_bps integer)
language sql
stable
set search_path = public, pg_temp
as $$
  with d as (
    select fd.date, fd.litres, fd.price_per_l_cents, fd.vat_rate_bps, fd.created_at
      from public.fuel_deliveries fd
     where fd.tank_id = p_tank
       and fd.deleted_at is null
       and fd.price_per_l_cents is not null
       and fd.price_per_l_cents > 0
  ),
  win as (
    select round(sum(d.price_per_l_cents * d.litres) / sum(d.litres))::bigint as p,
           (array_agg(d.vat_rate_bps order by d.date desc, d.created_at desc))[1] as v
      from d
     where d.date <= p_date
       and d.date > p_date - 90
       and d.litres is not null
       and d.litres > 0
    having coalesce(sum(d.litres), 0) > 0
  ),
  before_draw as (
    select d.price_per_l_cents as p, d.vat_rate_bps as v
      from d
     where d.date <= p_date
     order by d.date desc, d.created_at desc
     limit 1
  ),
  after_draw as (
    select d.price_per_l_cents as p, d.vat_rate_bps as v
      from d
     where d.date > p_date
     order by d.date asc, d.created_at asc
     limit 1
  )
  select x.p, x.v
    from (
      select p, v, 1 as k from win
      union all
      select p, v, 2 from before_draw
      union all
      select p, v, 3 from after_draw
    ) x
   order by x.k
   limit 1;
$$;

revoke execute on function app.fuel_tank_price(uuid, date) from public, anon, authenticated;

-- BEFORE INSERT OR UPDATE on fuel_issues: price a draw nobody priced. Every writer goes
-- through this, so the Fuel page, offline capture, the QR page and the assistant agree.
--
-- Which rows are priced here:
--   INSERT: cost_cents is null.
--   UPDATE: cost_cents is null (a re-price asks for one by nulling it), or the row was
--           estimated and this update did not change the cost (an edit of litres or date
--           re-prices it).
-- Anything else carries a cost a person typed: it is kept and marked not estimated. A
-- client cannot mark a typed cost as estimated, or an estimate as typed, through this flag.
create or replace function app.fuel_issue_price_from_tank()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_estimate boolean;
  v_price bigint;
  v_vat integer;
begin
  -- A deleted draw keeps what it had: restoring it must bring the same numbers back.
  if new.deleted_at is not null then
    if tg_op = 'UPDATE' then new.cost_estimated := old.cost_estimated; end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_estimate := new.cost_cents is null;
  else
    v_estimate := new.cost_cents is null
      or (old.cost_estimated and new.cost_cents is not distinct from old.cost_cents);
  end if;

  if not v_estimate then
    new.cost_estimated := false;
    -- A cost corrected by hand brings its price per litre with it, unless the edit set one.
    if tg_op = 'UPDATE'
       and new.cost_cents is distinct from old.cost_cents
       and new.price_per_l_cents is not distinct from old.price_per_l_cents
       and new.litres is not null and new.litres > 0 then
      new.price_per_l_cents := round(new.cost_cents::numeric / new.litres)::bigint;
    end if;
    return new;
  end if;

  if new.litres is not null and new.litres > 0 then
    select fp.price_per_l_cents, fp.vat_rate_bps
      into v_price, v_vat
      from app.fuel_tank_price(new.tank_id, new.date) fp;
  end if;

  if v_price is null then
    new.cost_cents := null;
    new.price_per_l_cents := null;
    new.vat_rate_bps := null;
    new.cost_estimated := false;
  else
    new.price_per_l_cents := v_price;
    new.cost_cents := round(v_price * new.litres)::bigint;
    new.vat_rate_bps := coalesce(v_vat, app.farm_vat_rate_bps(new.farm_id), 1500);
    new.cost_estimated := true;
  end if;
  return new;
end
$$;

revoke execute on function app.fuel_issue_price_from_tank() from public, anon, authenticated;

drop trigger if exists fuel_issues_price_from_tank on public.fuel_issues;
create trigger fuel_issues_price_from_tank
  before insert or update on public.fuel_issues
  for each row execute function app.fuel_issue_price_from_tank();

-- AFTER a delivery changes: re-price that tank's estimated (or unpriced) draws whose price
-- actually moves. Only those rows are touched, so a delivery's note edit writes no audit
-- rows, and a typed cost is never in the set.
create or replace function app.fuel_delivery_reprice_draws()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tanks uuid[];
begin
  v_tanks := array_remove(array[
    case when tg_op <> 'INSERT' then old.tank_id end,
    case when tg_op <> 'DELETE' then new.tank_id end
  ], null);

  update public.fuel_issues i
     set cost_cents = null
   where i.tank_id = any (v_tanks)
     and i.deleted_at is null
     and (i.cost_estimated or i.cost_cents is null)
     and i.litres is not null
     and i.litres > 0
     and i.price_per_l_cents is distinct from (
       select fp.price_per_l_cents from app.fuel_tank_price(i.tank_id, i.date) fp
     );
  return null;
end
$$;

revoke execute on function app.fuel_delivery_reprice_draws() from public, anon, authenticated;

drop trigger if exists fuel_deliveries_reprice_draws on public.fuel_deliveries;
create trigger fuel_deliveries_reprice_draws
  after insert or update or delete on public.fuel_deliveries
  for each row execute function app.fuel_delivery_reprice_draws();

-- The view the app reads draws through gains the flag, at the END (create or replace view
-- may only append). The flag says nothing about the amount, so it is not cost-gated.
create or replace view public.fuel_issues_visible
with (security_barrier = true) as
select t.id,
       t.farm_id,
       t.tank_id,
       t.machine_id,
       t.date,
       t.litres,
       t.meter_reading,
       t.activity,
       t.by_user,
       t.created_at,
       t.deleted_at,
       t.deleted_by,
       case when app.can_view_farm_costs(t.farm_id) then t.cost_cents else null::bigint end as cost_cents,
       case when app.can_view_farm_costs(t.farm_id) then t.price_per_l_cents else null::bigint end as price_per_l_cents,
       t.vat_rate_bps,
       t.driver_name,
       t.anomaly_notified_at,
       t.cost_estimated
  from public.fuel_issues t;

-- == (2) A draw's meter reading is a reading ====================================

alter table public.meter_readings
  add column if not exists source_fuel_issue_id uuid
    references public.fuel_issues(id) on delete set null;

comment on column public.meter_readings.source_fuel_issue_id is
  'The fuel draw this reading was taken at (fuel_issues_meter_reading). Voided with it.';

create index if not exists meter_readings_source_fuel_issue_idx
  on public.meter_readings (source_fuel_issue_id)
  where source_fuel_issue_id is not null;

-- AFTER INSERT on fuel_issues: the reading, when there is one and it does not run the
-- machine's meter backwards. AFTER UPDATE: a deleted draw voids its reading, and
-- app_meter_reading_voided puts the machine's reading and due dates back.
create or replace function app.fuel_issue_meter_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_type meter_type;
  v_current numeric;
  v_current_date date;
begin
  if tg_op = 'UPDATE' then
    if new.deleted_at is not null and old.deleted_at is null then
      update public.meter_readings r
         set deleted_at = new.deleted_at,
             deleted_by = new.deleted_by,
             voided_reason = coalesce(r.voided_reason, 'Fuel draw deleted')
       where r.source_fuel_issue_id = new.id
         and r.deleted_at is null;
    end if;
    return null;
  end if;

  if new.machine_id is null or new.meter_reading is null or new.deleted_at is not null then
    return null;
  end if;

  select m.meter_type, m.current_reading, m.current_reading_date
    into v_type, v_current, v_current_date
    from public.machines m
   where m.id = new.machine_id
     and m.farm_id = new.farm_id
     and m.deleted_at is null;
  if not found or v_type = 'none' then
    return null;
  end if;
  if v_current is not null and v_current_date is not null
     and new.date >= v_current_date and new.meter_reading < v_current then
    return null;
  end if;

  insert into public.meter_readings (
    farm_id, machine_id, reading, reading_date, source, by_user, source_fuel_issue_id
  ) values (
    new.farm_id, new.machine_id, new.meter_reading, new.date,
    -- 'app' ("In-app"), never 'qr': the public QR page limits QR readings to 30 in ten
    -- minutes, and a draw has its own limit, so a draw's reading must not use up the other.
    'app'::meter_source,
    new.by_user, new.id
  );
  return null;
end
$$;

revoke execute on function app.fuel_issue_meter_reading() from public, anon, authenticated;

drop trigger if exists fuel_issues_meter_reading on public.fuel_issues;
create trigger fuel_issues_meter_reading
  after insert or update of deleted_at on public.fuel_issues
  for each row execute function app.fuel_issue_meter_reading();

-- The Fuel page's writer: the same body as before, plus the South African day (its default
-- and its bound) and the Readings page's refusal of a backwards meter, so a typo at the
-- bowser is caught while the person is still there.
create or replace function public.record_fuel_issue(
  p_farm uuid,
  p_tank uuid,
  p_machine uuid default null::uuid,
  p_date date default ((now() at time zone 'Africa/Johannesburg')::date),
  p_litres numeric default null::numeric,
  p_meter numeric default null::numeric,
  p_cost_incl_cents bigint default null::bigint,
  p_activity text default null::text,
  p_driver_user uuid default null::uuid
)
returns uuid
language plpgsql
set search_path = public, app, pg_temp
set timezone = 'Africa/Johannesburg'
as $$
declare
  v_id uuid;
  v_role user_role;
  v_driver uuid := auth.uid();
  v_plan farm_plan;
  v_vat_rate_bps integer;
  v_activity text := nullif(btrim(coalesce(p_activity, '')), '');
  v_meter_type meter_type;
  v_current_reading numeric;
  v_current_date date;
  v_cost_ex_cents bigint;
  v_price_per_l_cents bigint;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  v_role := app.effective_farm_role(auth.uid(), p_farm);
  if v_role is null
     or v_role not in ('rr_admin','owner','manager','mechanic','operator') then
    raise exception 'This person may not record a fuel draw.' using errcode = '42501';
  end if;
  if not app.has_farm_access(p_farm) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;

  if p_litres is null or p_litres <= 0 or p_litres > 99999999999.9 then
    raise exception 'A valid number of litres is required.' using errcode = '22023';
  end if;
  -- current_date is the South African day here (the function's time zone).
  if p_date is null or p_date > current_date then
    raise exception 'A fuel draw cannot be dated in the future.' using errcode = '22023';
  end if;
  if p_meter is not null and (p_meter < 0 or p_meter > 99999999999.9) then
    raise exception 'A valid non-negative meter reading is required.' using errcode = '22023';
  end if;
  if p_cost_incl_cents is not null
     and (p_cost_incl_cents < 0 or p_cost_incl_cents > 900000000000000000) then
    raise exception 'A valid cost is required.' using errcode = '22023';
  end if;
  if v_activity is not null and v_activity not in (
       'ploughing', 'planting', 'spraying', 'harvesting', 'transport',
       'irrigation', 'generator', 'loading', 'other'
     ) then
    raise exception 'That is not a fuel activity.' using errcode = '22023';
  end if;

  select f.plan into v_plan
    from public.farms f
   where f.id = p_farm
     and f.deleted_at is null;
  if not found then
    raise exception 'Farm not found.' using errcode = '42501';
  end if;
  if app.plan_rank(v_plan) < app.feature_min_rank('fuel') then
    raise exception 'This farm''s plan does not include fuel.' using errcode = '42501';
  end if;

  perform 1
     from public.fuel_tanks t
    where t.id = p_tank
      and t.farm_id = p_farm
      and t.deleted_at is null;
  if not found then
    raise exception 'Fuel tank not found.' using errcode = '42501';
  end if;

  if p_machine is not null then
    select m.meter_type, m.current_reading, m.current_reading_date
      into v_meter_type, v_current_reading, v_current_date
      from public.machines m
     where m.id = p_machine
       and m.farm_id = p_farm
       and m.deleted_at is null
       and app.row_visible_to_role(p_farm, p_machine);
    if not found then
      raise exception 'Machine not found or not visible to this person.'
        using errcode = '42501';
    end if;
    if p_meter is not null and v_meter_type = 'none' then
      raise exception 'That machine does not keep a meter reading.' using errcode = '22023';
    end if;
    -- The draw's reading becomes the machine's reading (fuel_issues_meter_reading), so it
    -- answers to the Readings page's rule: today's or a newer reading may not go backwards.
    if p_meter is not null
       and v_current_reading is not null
       and v_current_date is not null
       and p_date >= v_current_date
       and p_meter < v_current_reading then
      raise exception 'A current/newer meter reading cannot decrease the machine''s reading.'
        using errcode = '22023';
    end if;
  elsif p_meter is not null then
    raise exception 'A meter reading needs a machine.' using errcode = '22023';
  end if;

  if p_driver_user is not null and app.user_belongs_to_farm(p_driver_user, p_farm) then
    v_driver := p_driver_user;
  end if;

  -- Null only if the row is unreadable, which the access checks above have ruled out.
  v_vat_rate_bps := coalesce(app.farm_vat_rate_bps(p_farm), 1500);
  v_cost_ex_cents := app.ex_vat_cents(p_cost_incl_cents, v_vat_rate_bps);
  if v_cost_ex_cents is not null then
    v_price_per_l_cents := round(v_cost_ex_cents::numeric / p_litres)::bigint;
  end if;

  -- With no cost typed, fuel_issues_price_from_tank prices it from the tank's deliveries.
  insert into public.fuel_issues(
    farm_id, tank_id, machine_id, date, litres, meter_reading,
    cost_cents, price_per_l_cents, vat_rate_bps, activity, by_user
  ) values (
    p_farm, p_tank, p_machine, p_date, p_litres, p_meter,
    v_cost_ex_cents, v_price_per_l_cents,
    case when p_cost_incl_cents is null then null else v_vat_rate_bps end,
    v_activity, auth.uid()
  ) returning id into v_id;

  if p_machine is not null and p_meter is not null then
    insert into public.usage_logs(
      farm_id, machine_id, driver_user_id, occurred_on, meter_reading, source, note
    ) values (
      p_farm, p_machine, v_driver, p_date, p_meter, 'app',
      case when v_activity is null then 'Fuel draw'
           else format('Fuel draw (%s)', v_activity) end
    );
  end if;

  return v_id;
end $$;

-- The Readings page's writer: unchanged but for the South African day.
create or replace function public.record_meter_reading(
  p_farm uuid,
  p_machine uuid,
  p_reading numeric,
  p_reading_date date default ((now() at time zone 'Africa/Johannesburg')::date),
  p_driver_user uuid default null::uuid
)
returns uuid
language plpgsql
set search_path = public, app, pg_temp
set timezone = 'Africa/Johannesburg'
as $$
declare
  v_id uuid;
  v_role user_role;
  v_driver uuid := auth.uid();
  v_current_reading numeric;
  v_current_date date;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  v_role := app.effective_farm_role(auth.uid(), p_farm);
  if v_role is null
     or v_role not in ('rr_admin','owner','manager','mechanic','operator') then
    raise exception 'This person may not record a meter reading.' using errcode = '42501';
  end if;
  if not app.has_farm_access(p_farm) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;
  if p_reading is null or p_reading < 0 or p_reading > 99999999999.9
     or p_reading_date is null then
    raise exception 'A valid non-negative reading and date are required.'
      using errcode = '22023';
  end if;
  -- current_date is the South African day here (the function's time zone).
  if p_reading_date > current_date then
    raise exception 'A meter reading cannot be dated in the future.'
      using errcode = '22023';
  end if;

  select m.current_reading, m.current_reading_date
    into v_current_reading, v_current_date
    from public.machines m
   where m.id = p_machine
     and m.farm_id = p_farm
     and m.deleted_at is null
     and app.row_visible_to_role(p_farm, p_machine)
   for update;
  if not found then
    raise exception 'Machine not found or not visible to this person.'
      using errcode = '42501';
  end if;
  if v_current_reading is not null
     and v_current_date is not null
     and p_reading_date >= v_current_date
     and p_reading < v_current_reading then
    raise exception 'A current/newer meter reading cannot decrease the machine''s reading.'
      using errcode = '22023';
  end if;

  -- The helper installed by active_farm_member_resolution returns only an access-
  -- scoped boolean. A caller may not SELECT another teammate's membership row.
  if p_driver_user is not null and app.user_belongs_to_farm(p_driver_user, p_farm) then
    v_driver := p_driver_user;
  end if;

  insert into public.meter_readings(
    farm_id, machine_id, reading, reading_date, source, by_user
  ) values (
    p_farm, p_machine, p_reading, p_reading_date, 'manual', auth.uid()
  ) returning id into v_id;

  insert into public.usage_logs(
    farm_id, machine_id, driver_user_id, occurred_on, meter_reading, source
  ) values (
    p_farm, p_machine, v_driver, p_reading_date, p_reading, 'app'
  );

  return v_id;
end $$;

-- == (3) The South African day in the farm-facing functions ======================
-- A function-level setting, so the bodies stay as they are and `current_date` inside them
-- simply means today in South Africa. `CREATE OR REPLACE` of any of these WITHOUT the
-- setting drops it again: `sast_dates.sql` lists them and fails if one loses it.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where p.prokind = 'f'
       and (n.nspname::text, p.proname::text) in (
         ('app', 'recalc_machine_service'),
         ('public', 'record_completed_service'),
         ('public', 'record_meter_replacement'),
         ('public', 'record_public_qr_fuel'),
         ('public', 'record_public_qr_reading'),
         ('public', 'apply_assistant_proposal_internal'),
         ('public', 'app_cost_from_fuel_issue'),
         ('public', 'app_cost_from_job_card_line'),
         ('public', 'app_cost_from_machine'),
         ('public', 'app_cost_from_work_request'),
         ('public', 'record_job_card_media'),
         ('app', 'farm_calendar'),
         ('app', 'expiry_status_of'),
         ('app', 'book_value_cents'),
         ('public', 'farm_book_values'),
         ('app', 'fit_tyre'),
         ('app', 'remove_tyre'),
         ('app', 'stock_commitment'),
         ('app', 'enqueue_document_reminders'),
         ('app', 'enqueue_stale_meter_nudges'),
         ('app', 'enqueue_incident_claim_chases'),
         ('app', 'enqueue_warranty_claim_chases'),
         ('app', 'driver_credential_lapses'),
         ('app', 'generate_recurring_expenses'),
         ('app', 'generate_recurring_invoices'),
         ('app', 'expire_partner_quotes'),
         ('app', 'partner_ageing'),
         ('app', 'partner_cashflow'),
         ('app', 'partner_cashflow_items'),
         ('app', 'partner_client_exposure'),
         ('app', 'partner_creditors'),
         ('app', 'partner_debtors'),
         ('app', 'partner_over_limit'),
         ('app', 'partner_quote_conversion'),
         ('app', 'supplier_ageing'),
         ('app', 'run_due_report_schedules')
       )
  loop
    execute format('alter function %s set timezone = %L', r.sig, 'Africa/Johannesburg');
  end loop;
end $$;

-- == Backfill: price the draws already recorded without a cost ====================
-- Only draws whose tank has a priced delivery are touched (the rest would be an UPDATE that
-- changes nothing but still writes an audit row). Machine ids do not change, so the
-- equipment refusal trigger passes them through.
update public.fuel_issues i
   set cost_cents = null
 where i.deleted_at is null
   and i.cost_cents is null
   and i.litres is not null
   and i.litres > 0
   and exists (
     select 1 from public.fuel_deliveries d
      where d.tank_id = i.tank_id
        and d.deleted_at is null
        and d.price_per_l_cents is not null
        and d.price_per_l_cents > 0
   );

-- == (4) The shared service library ===============================================
-- The "Bakkie / LDV" template counted months only, so a bakkie applied from it never fell
-- due by kilometres however far it drove (a km vehicle's distance interval lives in
-- interval_hours). Common bakkie intervals, which a farm's own copy can change: oil and
-- filter every 10 000 km, the major service every 20 000 km. A line that already has a
-- distance keeps it.
update public.service_templates t
   set lines = (
     select jsonb_agg(
              case
                when e.l ->> 'task' = 'Engine oil + filter' and (e.l ->> 'interval_hours') is null
                  then e.l || '{"interval_hours": 10000}'::jsonb
                when e.l ->> 'task' = 'Major service' and (e.l ->> 'interval_hours') is null
                  then e.l || '{"interval_hours": 20000}'::jsonb
                else e.l
              end
              order by e.ord)
       from jsonb_array_elements(t.lines) with ordinality as e(l, ord)
   )
 where t.farm_id is null
   and t.machine_type = 'bakkie'
   and jsonb_typeof(t.lines) = 'array';

-- The tractor template's name carried an em dash, which the product does not use.
update public.service_templates
   set name = 'Tractor (standard)'
 where farm_id is null
   and name = 'Tractor ' || chr(8212) || ' standard';
