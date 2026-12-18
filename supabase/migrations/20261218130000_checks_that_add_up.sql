-- Checks that add up (18 Dec 2026, the founder, after testing two and three phones offline:
-- "it took both readings from both phones and now we are in a minus which shouldnt be possible and
-- should be flagged as an anomaly").
--
-- Two things, found by that test.
--
-- 1. A driver given "See every vehicle" could open every vehicle but log on none but their own.
--    The grant (0507) opened the READS on the machine tables; every write a driver makes in the
--    field (a reading, a problem, a fuel draw) still asked `app.row_visible_to_role`, which knew
--    only the assignment. Online the save was refused; offline it was kept and refused later as
--    "your access changed", which it had not. The grant's own reason was "the stand-in driver
--    covering the whole shed on a Saturday": a person trusted with the yard. So the rule now
--    knows the grant, and the offline capture asks the same question. A driver's own roles do not
--    change: job cards, work requests and every office write keep their role lists (none of them
--    admits a driver), and the grant stays one person on one business.
--
-- 2. A record that is right on its own can be wrong beside the others. Three phones offline each
--    saw the bowser with 280 litres and each moved diesel out of it; all three moves are real
--    records made by real people, so none can be refused as a clash (nothing was edited: each is a
--    new record, 20261217090000 reviews EDITS). What is wrong is the SUM: the bowser at -76 litres.
--    The database is the one place every save path meets (a screen, a save kept on a phone, the
--    offline capture, the assistant, WhatsApp, an import), so the checks live here, after each
--    record lands, and never refuse it: the diesel moved, the reading was read. They raise a FLAG
--    an owner or a manager looks at (`record_flags`, shown beside the clashes on /conflicts), and
--    tell them.
--
--      tank_below_zero ........ this draw or move took a tank's book below zero
--      tank_over_capacity ..... this delivery or move put more in a tank than it holds
--      possible_duplicate ..... the same thing recorded twice: two moves between the same tanks,
--                               two fills for one vehicle, one delivery twice, one breakdown
--                               reported by two people, close together in time
--      reading_jump ........... a meter rose more than the vehicle could have run since the last
--                               reading (24 hours a day; 1 500 km a day)
--      draw_over_machine_tank . more litres than the vehicle's own tank holds
--      dip_variance ........... the stick in the tank disagrees with the book
--
-- A tank's book is only checked when the business keeps one (a delivery or a move into it was
-- recorded); a tank used only to record draws from would be "below zero" on every draw. A tank is
-- flagged when it CROSSES zero or its capacity, not on every record while it stays there: one look
-- per problem, not one per tractor.
--
-- "Close together in time" is when the records were MADE, not when they arrived: a save kept on a
-- phone arrives hours later. The offline capture passes the phone's time (`capture.made_at`), a save
-- kept on a phone sends `x-fleetwise-made` (20261217090000); either is kept in `app.record_made`
-- for records made more than a minute before they arrived.

-- == 1. "See every vehicle" lets a driver work on every vehicle ==================================
create or replace function app.row_visible_to_role(p_farm uuid, p_machine uuid)
returns boolean
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  select app.has_farm_access(p_farm)
     and (
       app.effective_farm_role(auth.uid(), p_farm) is distinct from 'operator'
       or (
         p_machine is not null
         and exists (
           select 1
             from public.machines m
            where m.id = p_machine
              and m.farm_id = p_farm
              and m.deleted_at is null
              and m.assigned_operator_id = auth.uid()
         )
       )
       -- A driver trusted with the yard (20261218130000): every vehicle is theirs to work on.
       or app.has_permission(p_farm, 'see_all_vehicles')
     )
     and app.partner_machine_visible(p_farm, p_machine);
$function$;

-- The offline capture runs with no session of its own (it is given the person), so it asks the
-- grant by name. Rewritten in place, as 20261014120000 did, so every later change to it is kept;
-- it stops if a line it changes has moved.
do $$
declare
  v_definition text;
  v_old text;
begin
  v_definition := pg_get_functiondef('public.apply_offline_capture(uuid,timestamp with time zone,text,text,uuid,jsonb)'::regprocedure);
  if position('(20261218130000)' in v_definition) > 0 then
    return;  -- already rewritten by an earlier run of this migration
  end if;
  v_old := $old$        or v_machine.assigned_operator_id is distinct from p_actor)) then$old$;
  if position(v_old in v_definition) = 0 then
    raise exception 'Offline capture operator rule changed: review before applying';
  end if;
  v_definition := replace(v_definition, v_old, $new$        or (v_machine.assigned_operator_id is distinct from p_actor
          -- Trusted with the yard (20261218130000): the same rule as a save made online.
          and not exists (
            select 1 from public.user_permission_grants g
             where g.user_id = p_actor and g.farm_id = v_machine.farm_id
               and g.permission = 'see_all_vehicles' and g.deleted_at is null)))) then$new$);
  v_old := $old$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_client::text, 0));$old$;
  if position(v_old in v_definition) = 0 then
    raise exception 'Offline capture lock line changed: review before applying';
  end if;
  v_definition := replace(v_definition, v_old, v_old || $new$
  -- When the person made it on the phone, for the checks that follow each record (20261218130000).
  perform pg_catalog.set_config('capture.made_at', p_client_ts::text, true);$new$);
  execute v_definition;
end $$;

-- == 2. When a record was made ====================================================================
-- The phone's time for an offline capture, the page's for a save kept on a phone, else now. Never
-- later than now, never more than 30 days back (a phone keeps a save for at most 14).
create or replace function app.capture_made_at() returns timestamptz
language plpgsql volatile set search_path = public, pg_temp as $$
declare
  v_raw text := nullif(btrim(coalesce(current_setting('capture.made_at', true), '')), '');
  v timestamptz;
begin
  if v_raw is not null then
    begin
      v := v_raw::timestamptz;
    exception when others then
      v := null;
    end;
    if v is not null and v >= now() - interval '30 days' then
      return least(v, now());
    end if;
  end if;
  return least(app.request_made_at(), now());
end $$;
revoke all on function app.capture_made_at() from public, anon, authenticated;

create table if not exists app.record_made (
  entity     text not null,
  entity_id  uuid not null,
  made_at    timestamptz not null,
  primary key (entity, entity_id)
);
revoke all on app.record_made from public, anon, authenticated;

create or replace function app.note_made(p_entity text, p_id uuid, p_made timestamptz) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into app.record_made (entity, entity_id, made_at)
  select p_entity, p_id, p_made where p_made < now() - interval '60 seconds'
  on conflict do nothing;
$$;
revoke all on function app.note_made(text, uuid, timestamptz) from public, anon, authenticated;

create or replace function app.made_time(p_entity text, p_id uuid, p_created timestamptz) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select r.made_at from app.record_made r where r.entity = p_entity and r.entity_id = p_id), p_created);
$$;
revoke all on function app.made_time(text, uuid, timestamptz) from public, anon, authenticated;

-- == 3. The flags ===================================================================================
create table if not exists public.record_flags (
  id          uuid primary key default gen_random_uuid(),
  farm_id     uuid not null references public.farms(id),
  kind        text not null check (kind in ('tank_below_zero', 'tank_over_capacity', 'possible_duplicate',
                                            'reading_jump', 'draw_over_machine_tank', 'dip_variance')),
  -- The record that raised it, and for a possible duplicate the one it may repeat.
  entity      text not null check (entity in ('fuel_issues', 'fuel_transfers', 'fuel_deliveries', 'fuel_dips',
                                              'meter_readings', 'faults')),
  entity_id   uuid not null,
  other_id    uuid,
  machine_id  uuid,
  tank_id     uuid,
  by_user     uuid references public.users(id),
  -- The numbers the sentence needs, as they were when it was raised.
  detail      jsonb not null default '{}'::jsonb,
  made_at     timestamptz not null default now(),
  status      text not null default 'open' check (status in ('open', 'checked')),
  note        text check (note is null or length(note) <= 500),
  checked_by  uuid references public.users(id),
  checked_at  timestamptz,
  created_at  timestamptz not null default now(),
  constraint record_flags_once unique (kind, entity, entity_id),
  constraint record_flags_machine_fk foreign key (machine_id, farm_id) references public.machines(id, farm_id),
  constraint record_flags_tank_fk foreign key (tank_id, farm_id) references public.fuel_tanks(id, farm_id)
);
create index if not exists record_flags_farm_idx on public.record_flags (farm_id, status, created_at desc);

alter table public.record_flags enable row level security;
alter table public.record_flags force row level security;
-- The owner and managers see every flag of their business (they decide, as for a clash); the person
-- whose record raised one sees that one.
drop policy if exists record_flags_read on public.record_flags;
create policy record_flags_read on public.record_flags for select to authenticated
  using (app.can_decide_edit_conflict(farm_id, null) or by_user = (select auth.uid()));
-- Written only by the checks and by check_record_flag (both run as the owner).
revoke all on public.record_flags from public, anon, authenticated;
grant select on public.record_flags to authenticated;
grant all on public.record_flags to service_role;
-- A stopped business pays first (20261112090000).
select app.pay_gate_apply('record_flags');

-- Raise one (once per record and kind) and tell the people who decide. A burst, an import of old
-- readings say, is one look: past three in a quarter of an hour the flags wait on the list quietly.
create or replace function app.raise_record_flag(
  p_farm uuid, p_kind text, p_entity text, p_entity_id uuid, p_by uuid, p_made timestamptz,
  p_detail jsonb, p_machine uuid default null, p_tank uuid default null, p_other uuid default null)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_recent integer;
begin
  insert into public.record_flags (farm_id, kind, entity, entity_id, other_id, machine_id, tank_id, by_user, detail, made_at)
  values (p_farm, p_kind, p_entity, p_entity_id, p_other, p_machine, p_tank, p_by,
          coalesce(p_detail, '{}'::jsonb), coalesce(p_made, now()))
  on conflict (kind, entity, entity_id) do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;
  select count(*) into v_recent from public.record_flags f
   where f.farm_id = p_farm and f.id <> v_id and f.created_at > now() - interval '15 minutes';
  if v_recent >= 3 then
    return v_id;
  end if;
  insert into public.notifications (farm_id, user_id, channel, template, payload, status, deliver_after)
  select p_farm, u.id, 'inapp', 'record_flag',
         coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('flag_id', v_id, 'kind', p_kind, 'entity', p_entity),
         'queued', app.user_deliver_after(u.quiet_hours_start, u.quiet_hours_end, now())
    from app.edit_conflict_deciders(p_farm, null) d(id)
    join public.users u on u.id = d.id
   where coalesce(u.notify_inapp, true);
  return v_id;
end $$;
revoke all on function app.raise_record_flag(uuid, text, text, uuid, uuid, timestamptz, jsonb, uuid, uuid, uuid)
  from public, anon, authenticated;

-- == 4. A tank's book =============================================================================
-- Litres in (bought, moved in) less litres out (drawn, moved out): fuel_tank_balances' sum, for one
-- tank, read by the checks whoever saved the record.
create or replace function app.tank_book_litres(p_tank uuid) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select sum(d.litres) from public.fuel_deliveries d where d.tank_id = p_tank and d.deleted_at is null), 0)
       + coalesce((select sum(x.litres) from public.fuel_transfers x where x.to_tank_id = p_tank and x.deleted_at is null), 0)
       - coalesce((select sum(i.litres) from public.fuel_issues i where i.tank_id = p_tank and i.deleted_at is null), 0)
       - coalesce((select sum(x.litres) from public.fuel_transfers x where x.from_tank_id = p_tank and x.deleted_at is null), 0);
$$;
revoke all on function app.tank_book_litres(uuid) from public, anon, authenticated;

-- Does the business keep this tank's book? Only then can its balance be wrong.
create or replace function app.tank_keeps_book(p_tank uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.fuel_deliveries d where d.tank_id = p_tank and d.deleted_at is null)
      or exists (select 1 from public.fuel_transfers x where x.to_tank_id = p_tank and x.deleted_at is null);
$$;
revoke all on function app.tank_keeps_book(uuid) from public, anon, authenticated;

-- == 5. The checks, after each record lands =========================================================
-- None of them refuses a record: what happened in the yard is kept, and a person looks.

-- A fuel draw: the tank crossed zero; more than the vehicle's tank holds; the same fill twice.
create or replace function app.check_fuel_issue() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_made  timestamptz := app.capture_made_at();
  v_after numeric;
  v_tank  public.fuel_tanks;
  v_m     public.machines;
  o       record;
begin
  if new.deleted_at is not null then
    return null;
  end if;
  perform app.note_made('fuel_issues', new.id, v_made);
  if new.machine_id is not null then
    select * into v_m from public.machines where id = new.machine_id;
  end if;

  if new.tank_id is not null and coalesce(new.litres, 0) > 0 and app.tank_keeps_book(new.tank_id) then
    v_after := app.tank_book_litres(new.tank_id);
    if v_after < 0 and v_after + new.litres >= 0 then
      select * into v_tank from public.fuel_tanks where id = new.tank_id;
      perform app.raise_record_flag(new.farm_id, 'tank_below_zero', 'fuel_issues', new.id, new.by_user, v_made,
        jsonb_build_object('tank_name', v_tank.name, 'litres', new.litres, 'balance', v_after,
                           'machine_name', v_m.name, 'action', 'draw'),
        new.machine_id, new.tank_id);
    end if;
  end if;

  if v_m.id is not null and coalesce(v_m.fuel_tank_litres, 0) > 0 and new.litres > v_m.fuel_tank_litres * 1.1 then
    perform app.raise_record_flag(new.farm_id, 'draw_over_machine_tank', 'fuel_issues', new.id, new.by_user, v_made,
      jsonb_build_object('machine_name', v_m.name, 'litres', new.litres, 'tank_litres', v_m.fuel_tank_litres),
      new.machine_id, new.tank_id);
  end if;

  if v_m.id is not null then
    select i.id, i.litres, i.by_user, app.made_time('fuel_issues', i.id, i.created_at) as made into o
      from public.fuel_issues i
     where i.machine_id = new.machine_id and i.farm_id = new.farm_id and i.id <> new.id
       and i.deleted_at is null and i.date between new.date - 1 and new.date + 1
       and abs(extract(epoch from app.made_time('fuel_issues', i.id, i.created_at) - v_made)) <= 1800
     order by abs(extract(epoch from app.made_time('fuel_issues', i.id, i.created_at) - v_made))
     limit 1;
    if found then
      perform app.raise_record_flag(new.farm_id, 'possible_duplicate', 'fuel_issues', new.id, new.by_user, v_made,
        jsonb_build_object('machine_name', v_m.name, 'litres', new.litres, 'other_litres', o.litres,
                           'other_by', o.by_user, 'minutes', round(abs(extract(epoch from o.made - v_made)) / 60)),
        new.machine_id, new.tank_id, o.id);
    end if;
  end if;
  return null;
end $$;
revoke all on function app.check_fuel_issue() from public, anon, authenticated;
drop trigger if exists record_flags_check on public.fuel_issues;
create trigger record_flags_check after insert on public.fuel_issues
  for each row execute function app.check_fuel_issue();

-- Diesel moved between tanks: the source crossed zero; the destination went over what it holds;
-- another move between the same two tanks close by (one fill recorded by two people).
create or replace function app.check_fuel_transfer() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_made  timestamptz := app.capture_made_at();
  v_after numeric;
  v_from  public.fuel_tanks;
  v_to    public.fuel_tanks;
  o       record;
begin
  if new.deleted_at is not null then
    return null;
  end if;
  perform app.note_made('fuel_transfers', new.id, v_made);
  select * into v_from from public.fuel_tanks where id = new.from_tank_id;
  select * into v_to from public.fuel_tanks where id = new.to_tank_id;

  if app.tank_keeps_book(new.from_tank_id) then
    v_after := app.tank_book_litres(new.from_tank_id);
    if v_after < 0 and v_after + new.litres >= 0 then
      perform app.raise_record_flag(new.farm_id, 'tank_below_zero', 'fuel_transfers', new.id, new.by_user, v_made,
        jsonb_build_object('tank_name', v_from.name, 'to_tank_name', v_to.name, 'litres', new.litres,
                           'balance', v_after, 'action', 'move'),
        null, new.from_tank_id);
    end if;
  end if;

  if coalesce(v_to.capacity_l, 0) > 0 then
    v_after := app.tank_book_litres(new.to_tank_id);
    if v_after > v_to.capacity_l * 1.01 and v_after - new.litres <= v_to.capacity_l * 1.01 then
      perform app.raise_record_flag(new.farm_id, 'tank_over_capacity', 'fuel_transfers', new.id, new.by_user, v_made,
        jsonb_build_object('tank_name', v_to.name, 'litres', new.litres, 'balance', v_after,
                           'capacity', v_to.capacity_l, 'action', 'move'),
        null, new.to_tank_id);
    end if;
  end if;

  select x.id, x.litres, x.by_user, app.made_time('fuel_transfers', x.id, x.created_at) as made into o
    from public.fuel_transfers x
   where x.from_tank_id = new.from_tank_id and x.to_tank_id = new.to_tank_id and x.farm_id = new.farm_id
     and x.id <> new.id and x.deleted_at is null and x.date between new.date - 1 and new.date + 1
     and abs(extract(epoch from app.made_time('fuel_transfers', x.id, x.created_at) - v_made)) <= 1800
   order by abs(extract(epoch from app.made_time('fuel_transfers', x.id, x.created_at) - v_made))
   limit 1;
  if found then
    perform app.raise_record_flag(new.farm_id, 'possible_duplicate', 'fuel_transfers', new.id, new.by_user, v_made,
      jsonb_build_object('tank_name', v_from.name, 'to_tank_name', v_to.name, 'litres', new.litres,
                         'other_litres', o.litres, 'other_by', o.by_user,
                         'minutes', round(abs(extract(epoch from o.made - v_made)) / 60)),
      null, new.from_tank_id, o.id);
  end if;
  return null;
end $$;
revoke all on function app.check_fuel_transfer() from public, anon, authenticated;
drop trigger if exists record_flags_check on public.fuel_transfers;
create trigger record_flags_check after insert on public.fuel_transfers
  for each row execute function app.check_fuel_transfer();

-- A delivery: the tank went over what it holds; the same delivery entered twice (same tank and day,
-- and the same litres or the same invoice).
create or replace function app.check_fuel_delivery() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_made  timestamptz := app.capture_made_at();
  v_after numeric;
  v_tank  public.fuel_tanks;
  o       record;
begin
  if new.deleted_at is not null then
    return null;
  end if;
  perform app.note_made('fuel_deliveries', new.id, v_made);
  select * into v_tank from public.fuel_tanks where id = new.tank_id;

  if coalesce(v_tank.capacity_l, 0) > 0 then
    v_after := app.tank_book_litres(new.tank_id);
    if v_after > v_tank.capacity_l * 1.01 and v_after - new.litres <= v_tank.capacity_l * 1.01 then
      perform app.raise_record_flag(new.farm_id, 'tank_over_capacity', 'fuel_deliveries', new.id, new.by_user, v_made,
        jsonb_build_object('tank_name', v_tank.name, 'litres', new.litres, 'balance', v_after,
                           'capacity', v_tank.capacity_l, 'action', 'delivery'),
        null, new.tank_id);
    end if;
  end if;

  select d.id, d.litres, d.by_user into o
    from public.fuel_deliveries d
   where d.tank_id = new.tank_id and d.farm_id = new.farm_id and d.id <> new.id and d.deleted_at is null
     and d.date = new.date
     and (d.litres = new.litres or (new.invoice_no is not null and d.invoice_no = new.invoice_no))
   order by d.created_at desc
   limit 1;
  if found then
    perform app.raise_record_flag(new.farm_id, 'possible_duplicate', 'fuel_deliveries', new.id, new.by_user, v_made,
      jsonb_build_object('tank_name', v_tank.name, 'litres', new.litres, 'other_litres', o.litres,
                         'other_by', o.by_user, 'date', new.date),
      null, new.tank_id, o.id);
  end if;
  return null;
end $$;
revoke all on function app.check_fuel_delivery() from public, anon, authenticated;
drop trigger if exists record_flags_check on public.fuel_deliveries;
create trigger record_flags_check after insert on public.fuel_deliveries
  for each row execute function app.check_fuel_delivery();

-- A dip: the stick disagrees with the book on that day by more than 50 litres and 5 % of the tank.
create or replace function app.check_fuel_dip() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tank public.fuel_tanks;
  v_book numeric;
  v_off  numeric;
begin
  if new.deleted_at is not null or not app.tank_keeps_book(new.tank_id) then
    return null;
  end if;
  select * into v_tank from public.fuel_tanks where id = new.tank_id;
  v_book := coalesce((select sum(d.litres) from public.fuel_deliveries d
                       where d.tank_id = new.tank_id and d.deleted_at is null and d.date <= new.dipped_on), 0)
          + coalesce((select sum(x.litres) from public.fuel_transfers x
                       where x.to_tank_id = new.tank_id and x.deleted_at is null and x.date <= new.dipped_on), 0)
          - coalesce((select sum(i.litres) from public.fuel_issues i
                       where i.tank_id = new.tank_id and i.deleted_at is null and i.date <= new.dipped_on), 0)
          - coalesce((select sum(x.litres) from public.fuel_transfers x
                       where x.from_tank_id = new.tank_id and x.deleted_at is null and x.date <= new.dipped_on), 0);
  v_off := new.litres - v_book;
  if abs(v_off) > greatest(50, 0.05 * coalesce(nullif(v_tank.capacity_l, 0), abs(v_book))) then
    perform app.raise_record_flag(new.farm_id, 'dip_variance', 'fuel_dips', new.id, new.by_user, app.capture_made_at(),
      jsonb_build_object('tank_name', v_tank.name, 'dip', new.litres, 'book', v_book, 'off', v_off, 'date', new.dipped_on),
      null, new.tank_id);
  end if;
  return null;
end $$;
revoke all on function app.check_fuel_dip() from public, anon, authenticated;
drop trigger if exists record_flags_check on public.fuel_dips;
create trigger record_flags_check after insert on public.fuel_dips
  for each row execute function app.check_fuel_dip();

-- A reading: more than the vehicle could have run since the reading before it.
create or replace function app.check_meter_reading() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_m    public.machines;
  v_made timestamptz := app.capture_made_at();
  v_prev numeric;
  v_date date;
  v_days integer;
  v_max  numeric;
begin
  if new.deleted_at is not null or new.voided_reason is not null then
    return null;
  end if;
  perform app.note_made('meter_readings', new.id, v_made);
  select * into v_m from public.machines where id = new.machine_id;
  if v_m.meter_type::text not in ('hours', 'km') then
    return null;
  end if;
  select r.reading, r.reading_date into v_prev, v_date
    from public.meter_readings r
   where r.machine_id = new.machine_id and r.id <> new.id and r.deleted_at is null and r.voided_reason is null
     and (r.reading_date < new.reading_date or (r.reading_date = new.reading_date and r.created_at <= new.created_at))
   order by r.reading_date desc, r.created_at desc
   limit 1;
  if v_prev is null or new.reading <= v_prev then
    return null;
  end if;
  v_days := new.reading_date - v_date;
  v_max := (v_days + 1) * case when v_m.meter_type::text = 'hours' then 24 else 1500 end;
  if new.reading - v_prev > v_max then
    perform app.raise_record_flag(new.farm_id, 'reading_jump', 'meter_readings', new.id, new.by_user, v_made,
      jsonb_build_object('machine_name', v_m.name, 'reading', new.reading, 'previous', v_prev,
                         'previous_date', v_date, 'days', v_days, 'unit', v_m.meter_type::text),
      new.machine_id);
  end if;
  return null;
end $$;
revoke all on function app.check_meter_reading() from public, anon, authenticated;
drop trigger if exists record_flags_check on public.meter_readings;
create trigger record_flags_check after insert on public.meter_readings
  for each row execute function app.check_meter_reading();

-- A problem reported: someone else reported one on the same vehicle within two hours.
create or replace function app.check_fault() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_made timestamptz := app.capture_made_at();
  v_m    public.machines;
  o      record;
begin
  if new.deleted_at is not null or new.machine_id is null then
    return null;
  end if;
  perform app.note_made('faults', new.id, v_made);
  select f.id, f.reported_by, f.description, app.made_time('faults', f.id, f.created_at) as made into o
    from public.faults f
   where f.machine_id = new.machine_id and f.farm_id = new.farm_id and f.id <> new.id and f.deleted_at is null
     and (f.reported_by is distinct from new.reported_by or new.reported_by is null)
     and abs(extract(epoch from app.made_time('faults', f.id, f.created_at) - v_made)) <= 7200
   order by abs(extract(epoch from app.made_time('faults', f.id, f.created_at) - v_made))
   limit 1;
  if found then
    select * into v_m from public.machines where id = new.machine_id;
    perform app.raise_record_flag(new.farm_id, 'possible_duplicate', 'faults', new.id, new.reported_by, v_made,
      jsonb_build_object('machine_name', v_m.name, 'description', left(new.description, 200),
                         'other_description', left(o.description, 200), 'other_by', o.reported_by,
                         'minutes', round(abs(extract(epoch from o.made - v_made)) / 60)),
      new.machine_id, null, o.id);
  end if;
  return null;
end $$;
revoke all on function app.check_fault() from public, anon, authenticated;
drop trigger if exists record_flags_check on public.faults;
create trigger record_flags_check after insert on public.faults
  for each row execute function app.check_fault();

-- == 6. Looked at ===================================================================================
-- The owner or a manager marks a flag checked, with what they found. Fixing the record itself (taking
-- a move back, correcting a reading) is done where the record lives; this only closes the question.
create or replace function public.check_record_flag(p_flag uuid, p_note text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  f public.record_flags;
begin
  select * into f from public.record_flags where id = p_flag for update;
  if not found or auth.uid() is null
     or coalesce(app.effective_farm_role(auth.uid(), f.farm_id)::text, '') not in ('owner', 'manager') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform app.require_open_farm(f.farm_id, true);
  if f.status <> 'open' then
    return;
  end if;
  update public.record_flags
     set status = 'checked', note = nullif(btrim(left(coalesce(p_note, ''), 500)), ''),
         checked_by = auth.uid(), checked_at = now()
   where id = p_flag;
end $$;
revoke all on function public.check_record_flag(uuid, text) from public, anon;
grant execute on function public.check_record_flag(uuid, text) to authenticated;
comment on function public.check_record_flag(uuid, text) is
  'An owner or a manager marks a flag (a record that does not add up) as looked at (20261218130000).';
