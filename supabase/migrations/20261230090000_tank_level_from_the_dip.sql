-- 20261230090000_tank_level_from_the_dip.sql
-- What is in a tank is counted from the last time it was measured (30 Dec 2026, open request 48).
--
-- The tank card added up everything ever bought and took off everything ever drawn, and a dip
-- changed nothing. Two things came of that:
--   1. diesel that was in the tank when the business began was never counted, so the card stayed
--      that much too low for good. On the test farm it said 2 180 litres; the stick of 30 November
--      plus what came in and went out since says 4 202;
--   2. every later dip was compared with that same book, so the same difference came back each time
--      ("2 022 litres more than the books") and hid the real one: between the dips of October and
--      November 374 litres left the tank that nobody wrote down.
-- So: what is in the tank = the last dip + what came in since - what went out since; and a dip is
-- compared with the dip before it plus what moved between the two. A difference is still a
-- question for a person: it is shown and flagged, and no entry is made for it.
--
-- And a draw, a delivery or a dip that was typed wrong can be taken back, as a move could; a tank
-- that is no longer used can be taken off the list; and the storage logbook is read from the same
-- count as the card, with the moves between tanks and the dips in it.

-- == (1) What moved, and when ======================================================================
-- On the dip's own day the time decides, but only when both were written down that same day: a
-- draw entered the next morning says nothing about what came first, and then the dip stands for the
-- end of its day, as it always did.
create or replace function app.later_that_day(p_day date, p_made timestamptz, p_dip_made timestamptz) returns boolean
language sql immutable as $$
  select (p_made at time zone 'Africa/Johannesburg')::date = p_day
     and (p_dip_made at time zone 'Africa/Johannesburg')::date = p_day
     and p_made > p_dip_made;
$$;
revoke all on function app.later_that_day(date, timestamptz, timestamptz) from public, anon, authenticated;

-- Every litre into (+) and out of (-) a tank after one dip and up to another; from the start
-- without the first, up to now without the second.
create or replace function app.tank_moves(p_tank uuid, p_after uuid default null, p_until uuid default null)
returns table (kind text, litres numeric)
language sql stable security definer
set search_path = public, pg_temp set timezone = 'Africa/Johannesburg' as $$
  with a as (select d.dipped_on as day, app.made_time('fuel_dips', d.id, d.created_at) as made
               from public.fuel_dips d where d.id = p_after),
       u as (select d.dipped_on as day, app.made_time('fuel_dips', d.id, d.created_at) as made
               from public.fuel_dips d where d.id = p_until),
       m as (
         select 'bought'::text as kind, d.litres, coalesce(d.date, d.created_at::date) as day,
                'fuel_deliveries'::text as entity, d.id, d.created_at
           from public.fuel_deliveries d where d.tank_id = p_tank and d.deleted_at is null
         union all
         select 'moved', x.litres, x.date, 'fuel_transfers', x.id, x.created_at
           from public.fuel_transfers x where x.to_tank_id = p_tank and x.deleted_at is null
         union all
         select 'drawn', -i.litres, coalesce(i.date, i.created_at::date), 'fuel_issues', i.id, i.created_at
           from public.fuel_issues i where i.tank_id = p_tank and i.deleted_at is null
         union all
         select 'moved', -x.litres, x.date, 'fuel_transfers', x.id, x.created_at
           from public.fuel_transfers x where x.from_tank_id = p_tank and x.deleted_at is null
       )
  select m.kind, m.litres
    from m left join a on true left join u on true
   where (p_after is null or m.day > a.day
          or (m.day = a.day and app.later_that_day(m.day, app.made_time(m.entity, m.id, m.created_at), a.made)))
     and (p_until is null or m.day < u.day
          or (m.day = u.day and not app.later_that_day(m.day, app.made_time(m.entity, m.id, m.created_at), u.made)));
$$;
revoke all on function app.tank_moves(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function app.tank_last_dip(p_tank uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select d.id from public.fuel_dips d
   where d.tank_id = p_tank and d.deleted_at is null
   order by d.dipped_on desc, app.made_time('fuel_dips', d.id, d.created_at) desc, d.id desc
   limit 1;
$$;
revoke all on function app.tank_last_dip(uuid) from public, anon, authenticated;

create or replace function app.tank_dip_before(p_dip uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id
    from public.fuel_dips d
    join public.fuel_dips p on p.tank_id = d.tank_id and p.id <> d.id and p.deleted_at is null
   where d.id = p_dip
     and (p.dipped_on, app.made_time('fuel_dips', p.id, p.created_at), p.id)
       < (d.dipped_on, app.made_time('fuel_dips', d.id, d.created_at), d.id)
   order by p.dipped_on desc, app.made_time('fuel_dips', p.id, p.created_at) desc, p.id desc
   limit 1;
$$;
revoke all on function app.tank_dip_before(uuid) from public, anon, authenticated;

-- == (2) The checks read the same level ============================================================
-- "Below zero" and "more than it holds" (20261218130000) are asked of what the card shows.
create or replace function app.tank_book_litres(p_tank uuid) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  with last as (select app.tank_last_dip(p_tank) as id)
  select coalesce((select d.litres from public.fuel_dips d where d.id = (select last.id from last)), 0)
       + coalesce((select sum(m.litres) from last, lateral app.tank_moves(p_tank, last.id) m), 0);
$$;
revoke all on function app.tank_book_litres(uuid) from public, anon, authenticated;

-- A dip: the stick disagrees with the count since the dip before it, by more than 50 litres and 5 %
-- of the tank. The first dip of a tank that was not empty when its count began finds more than was
-- ever written in: that is what was in it, not a question.
create or replace function app.check_fuel_dip() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_made timestamptz := app.capture_made_at();
  v_tank public.fuel_tanks;
  v_prev uuid;
  v_book numeric;
  v_off  numeric;
begin
  if new.deleted_at is not null then
    return null;
  end if;
  perform app.note_made('fuel_dips', new.id, v_made);
  if not app.tank_keeps_book(new.tank_id) then
    return null;
  end if;
  select * into v_tank from public.fuel_tanks where id = new.tank_id;
  v_prev := app.tank_dip_before(new.id);
  v_book := coalesce((select d.litres from public.fuel_dips d where d.id = v_prev), 0)
          + coalesce((select sum(m.litres) from app.tank_moves(new.tank_id, v_prev, new.id) m), 0);
  v_off := new.litres - v_book;
  if v_prev is null and v_off > 0 then
    return null;
  end if;
  if abs(v_off) > greatest(50, 0.05 * coalesce(nullif(v_tank.capacity_l, 0), abs(v_book))) then
    perform app.raise_record_flag(new.farm_id, 'dip_variance', 'fuel_dips', new.id, new.by_user, v_made,
      jsonb_build_object('tank_name', v_tank.name, 'dip', new.litres, 'book', v_book, 'off', v_off, 'date', new.dipped_on),
      null, new.tank_id);
  end if;
  return null;
end $$;
revoke all on function app.check_fuel_dip() from public, anon, authenticated;

-- == (3) The tank card =============================================================================
-- The first seven columns are as they were (the build in production reads them): came in and went out
-- are still of all time; the balance and the book at the dip are counted as above. New beside them:
-- bought, drawn and moved (in less out) since the last dip, or of all time for a tank never measured,
-- and the day of the dip before the last.
drop function if exists public.fuel_tank_balances(uuid);
create function public.fuel_tank_balances(p_farm uuid default null)
returns table (tank_id uuid, delivered_litres numeric, issued_litres numeric, balance_litres numeric,
               dipped_on date, dip_litres numeric, book_at_dip_litres numeric,
               since_bought_litres numeric, since_drawn_litres numeric, since_moved_litres numeric,
               previous_dip_on date)
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  select t.id,
         coalesce(al.came_in, 0),
         coalesce(al.went_out, 0),
         coalesce(dip.litres, 0) + coalesce(sn.total, 0),
         dip.dipped_on,
         dip.litres,
         case when dip.id is null then null else coalesce(prev.litres, 0) + coalesce(bt.total, 0) end,
         coalesce(sn.bought, 0),
         coalesce(sn.drawn, 0),
         coalesce(sn.moved, 0),
         prev.dipped_on
    from public.fuel_tanks t
    left join lateral (
      select d.id, d.dipped_on, d.litres from public.fuel_dips d where d.id = app.tank_last_dip(t.id)
    ) dip on true
    left join lateral (
      select d.id, d.dipped_on, d.litres from public.fuel_dips d where d.id = app.tank_dip_before(dip.id)
    ) prev on true
    left join lateral (
      select sum(m.litres) filter (where m.litres > 0) as came_in,
             -sum(m.litres) filter (where m.litres < 0) as went_out
        from app.tank_moves(t.id) m
    ) al on true
    left join lateral (
      select sum(m.litres) as total,
             sum(m.litres) filter (where m.kind = 'bought') as bought,
             -sum(m.litres) filter (where m.kind = 'drawn') as drawn,
             sum(m.litres) filter (where m.kind = 'moved') as moved
        from app.tank_moves(t.id, dip.id) m
    ) sn on true
    left join lateral (
      select sum(m.litres) as total from app.tank_moves(t.id, prev.id, dip.id) m where dip.id is not null
    ) bt on true
   where t.deleted_at is null
     and (p_farm is null or t.farm_id = p_farm)
     and app.has_farm_access(t.farm_id)
     and app.require_open_farm(t.farm_id, false)
     and app.partner_scope(t.farm_id, 'costs')
   order by t.name, t.id;
$function$;
revoke execute on function public.fuel_tank_balances(uuid) from public, anon;
grant execute on function public.fuel_tank_balances(uuid) to authenticated, service_role;
comment on function public.fuel_tank_balances(uuid) is
  'What is in each tank, in litres: the last dip and what came in and went out since (20261230090000).';

-- == (4) Taking back a draw, a delivery or a dip, and a tank no longer used ========================
-- Owners and managers could already change these rows; no row could be updated into deleted, because
-- the read rule hides deleted rows (20261206140000 explains it). Their costs, prices and readings
-- already follow a deleted row by their own triggers.
do $$
declare
  t text;
begin
  foreach t in array array['fuel_issues', 'fuel_deliveries', 'fuel_dips', 'fuel_tanks'] loop
    execute format('drop trigger if exists soft_delete_stamp on public.%I', t);
    execute format('create trigger soft_delete_stamp before update of deleted_at on public.%I for each row execute function app_soft_delete_stamp()', t);
    execute format('drop policy if exists soft_delete_own on public.%I', t);
    execute format('create policy soft_delete_own on public.%I as permissive for select to authenticated using (deleted_at = now() and deleted_by = (select auth.uid()))', t);
  end loop;
end $$;

-- The line in the driver's log that a draw wrote beside itself (record_fuel_issue and the offline
-- capture, in the same transaction) goes with it, as its meter reading does.
create or replace function app.fuel_issue_usage_log() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.usage_logs l
     set deleted_at = new.deleted_at, deleted_by = new.deleted_by
   where l.machine_id = new.machine_id and l.farm_id = new.farm_id and l.created_at = new.created_at
     and l.occurred_on = new.date and l.meter_reading = new.meter_reading
     and l.source_job_card_id is null and l.deleted_at is null;
  return null;
end $$;
revoke all on function app.fuel_issue_usage_log() from public, anon, authenticated;
drop trigger if exists fuel_issues_usage_log on public.fuel_issues;
create trigger fuel_issues_usage_log after update of deleted_at on public.fuel_issues
  for each row when (new.deleted_at is not null and old.deleted_at is null and new.machine_id is not null and new.meter_reading is not null)
  execute function app.fuel_issue_usage_log();

-- A flag about a record that was taken back has been answered: the same fill recorded twice is one
-- fill once the second is gone.
create or replace function app.flags_follow_the_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.record_flags f
     set status = 'checked', checked_by = new.deleted_by, checked_at = now()
   where f.farm_id = new.farm_id and f.status = 'open'
     and f.entity = tg_table_name and (f.entity_id = new.id or f.other_id = new.id);
  return null;
end $$;
revoke all on function app.flags_follow_the_record() from public, anon, authenticated;
do $$
declare
  t text;
begin
  foreach t in array array['fuel_issues', 'fuel_deliveries', 'fuel_dips', 'fuel_transfers', 'meter_readings'] loop
    execute format('drop trigger if exists record_flags_follow on public.%I', t);
    execute format('create trigger record_flags_follow after update of deleted_at on public.%I for each row when (new.deleted_at is not null and old.deleted_at is null) execute function app.flags_follow_the_record()', t);
  end loop;
end $$;

-- == (5) The storage logbook ========================================================================
-- Every line of a tank in the order it happened, with what was in it before and after: the diesel
-- can be followed from the supplier's invoice into the vehicle. Until now the logbook left out moves
-- between tanks (a bowser only ever lost diesel), started every period at nothing, and knew no dips.
-- 'opening' is what was in the tank when the period starts; 'measured' is a dip, and the count goes
-- on from it. The last line of a tank is what its card says, by the same rules as above.
-- `line_no` numbers the lines, because the API gives a thousand rows at a time and a year of a busy tank is more.
create or replace function public.fuel_tank_ledger(p_farm uuid, p_from date default null, p_to date default null)
returns table (line_no bigint, tank_id uuid, tank_name text, day date, kind text, litres numeric, opening_litres numeric,
               closing_litres numeric, machine_id uuid, other_tank_id uuid, supplier text, invoice_no text)
language sql stable security definer
set search_path = public, pg_temp set timezone = 'Africa/Johannesburg' as $$
  with tanks as (
    select t.id, t.name, t.deleted_at from public.fuel_tanks t
     where t.farm_id = p_farm
       and app.has_farm_access(t.farm_id) and app.require_open_farm(t.farm_id, false) and app.partner_scope(t.farm_id, 'costs')
  ), dips as (
    select d.tank_id, d.id, d.dipped_on as day, d.litres, d.made,
           row_number() over (partition by d.tank_id, d.dipped_on order by d.made, d.id) - 1 as slot
      from (select x.*, app.made_time('fuel_dips', x.id, x.created_at) as made
              from public.fuel_dips x join tanks t on t.id = x.tank_id where x.deleted_at is null) d
  ), moves as (
    select d.tank_id, d.id, coalesce(d.date, d.created_at::date) as day, 'bought'::text as kind, d.litres,
           app.made_time('fuel_deliveries', d.id, d.created_at) as made,
           null::uuid as machine_id, null::uuid as other_tank_id, d.supplier, d.invoice_no
      from public.fuel_deliveries d join tanks t on t.id = d.tank_id where d.deleted_at is null
    union all
    select i.tank_id, i.id, coalesce(i.date, i.created_at::date), 'drawn', -i.litres,
           app.made_time('fuel_issues', i.id, i.created_at), i.machine_id, null, null, null
      from public.fuel_issues i join tanks t on t.id = i.tank_id where i.deleted_at is null
    union all
    select x.to_tank_id, x.id, x.date, 'moved', x.litres, app.made_time('fuel_transfers', x.id, x.created_at),
           null, x.from_tank_id, null, null
      from public.fuel_transfers x join tanks t on t.id = x.to_tank_id where x.deleted_at is null
    union all
    select x.from_tank_id, x.id, x.date, 'moved', -x.litres, app.made_time('fuel_transfers', x.id, x.created_at),
           null, x.to_tank_id, null, null
      from public.fuel_transfers x join tanks t on t.id = x.from_tank_id where x.deleted_at is null
  ), lines as (
    -- On the day of a dip a movement stands after every dip it was written down later than that same day.
    select m.tank_id, m.id, m.day, m.kind, m.litres, m.made, false as dip,
           (select count(*) from dips d where d.tank_id = m.tank_id and d.day = m.day and app.later_that_day(m.day, m.made, d.made)) as slot,
           m.machine_id, m.other_tank_id, m.supplier, m.invoice_no
      from moves m
    union all
    select d.tank_id, d.id, d.day, 'measured', d.litres, d.made, true, d.slot, null, null, null, null from dips d
  ), numbered as (
    select l.*, row_number() over (partition by l.tank_id order by l.day, l.slot, l.dip, l.made, l.id) as n
      from lines l where p_to is null or l.day <= p_to
  ), runs as (
    select n.*, count(*) filter (where n.dip) over (partition by n.tank_id order by n.n) as run from numbered n
  ), counted as (
    -- A dip opens a run with what it found, and everything after it is added to that.
    select r.*, sum(r.litres) over (partition by r.tank_id, r.run order by r.n) as closing from runs r
  ), book as (
    select c.*, coalesce(lag(c.closing) over (partition by c.tank_id order by c.n), 0) as opening from counted c
  )
  select row_number() over (order by o.tank_name, o.tank_id, o.n), o.tank_id, o.tank_name, o.day, o.kind, o.litres, o.opening, o.closing,
         o.machine_id, o.other_tank_id, o.supplier, o.invoice_no
    from (
      select t.id as tank_id, t.name as tank_name, p_from as day, 'opening'::text as kind, null::numeric as litres, null::numeric as opening,
             coalesce((select b.closing from book b where b.tank_id = t.id and b.day < p_from order by b.n desc limit 1), 0) as closing,
             null::uuid as machine_id, null::uuid as other_tank_id, null::text as supplier, null::text as invoice_no, 0::bigint as n
        from tanks t
       where p_from is not null
         and (t.deleted_at is null or exists (select 1 from book b where b.tank_id = t.id and b.day >= p_from))
      union all
      select t.id, t.name, b.day, b.kind, b.litres, b.opening, b.closing, b.machine_id, b.other_tank_id, b.supplier, b.invoice_no, b.n
        from book b join tanks t on t.id = b.tank_id where p_from is null or b.day >= p_from
    ) o
   order by 1;
$$;
revoke execute on function public.fuel_tank_ledger(uuid, date, date) from public, anon;
grant execute on function public.fuel_tank_ledger(uuid, date, date) to authenticated, service_role;
comment on function public.fuel_tank_ledger(uuid, date, date) is
  'Every line of every tank in a period, in order, with what was in it before and after (20261230090000).';
