-- A part fitted on a job card comes off the shelf (28 Dec 2026, open request 47: "make sure all the
-- functions in the system is perfectly operational and isnt missing any features or connections").
--
-- The store (stock_items, stock_movements) and the job card (job_card_lines) never met. A mechanic
-- put "2 x RE504836 oil filter" on a card and the store still said 6 on the shelf; someone had to
-- issue the same filters again on Parts, by hand, with no link to the job. The database was built
-- for the link (an issue that names a job card books no cost of its own, app_cost_from_stock_movement,
-- because the card's line already does) and no screen ever made one.
--
-- Now:
--   * A part line on a farm's OWN job card (internal work) whose part number is a part the farm keeps
--     in its store is taken from the shelf: job_card_lines.stock_item_id names the store item, and
--     one issue movement per line (stock_movements.job_card_line_id) follows the line. Change the
--     quantity and the issue changes; remove the line, or the card, and the part is back on the shelf.
--     A contractor's card never touches the farm's store: their parts are their own.
--   * A part bought for this job only is put back with one tap (public.job_line_from_store(line,
--     false)); a line typed before the part was kept is taken from the shelf the same way (true).
--   * A kit applied to a card names each part by its catalogue number when the kit line has none,
--     so a kit built from the catalogue takes from the shelf too.
--   * The shortfall a coming service causes (app.stock_commitment) no longer counts parts already
--     taken out for that vehicle's open job card: they left the shelf once, and were asked for again
--     until the card closed.
-- Lines written before this release are not touched: what the store said about them stands.

-- == Matching a part number ======================================================================
-- Case and spaces do not make a different part ("RE 504836" is "re504836"), as the catalogue's own
-- duplicate check reads them (src/lib/parts-many.ts, partKey).
create or replace function app.part_key(p text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$ select nullif(lower(regexp_replace(coalesce(p, ''), '[[:space:]]+', '', 'g')), '') $$;
revoke execute on function app.part_key(text) from public, anon;
-- app.stock_commitment is SECURITY INVOKER (the 0460 rule), so the people who read it call this too.
grant execute on function app.part_key(text) to authenticated, service_role;

-- The farm's store item for a part number on a farm's own job card, or null.
create or replace function app.job_line_store_item(p_job uuid, p_part_no text)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select si.id
    from public.job_cards j
    join public.stock_items si on si.farm_id = j.farm_id and si.deleted_at is null
    join public.parts_catalogue pc on pc.id = si.part_catalogue_id and pc.deleted_at is null
   where j.id = p_job
     and j.deleted_at is null
     and j.workshop_id is null
     and j.work_mode = 'internal'
     and app.part_key(p_part_no) is not null
     and app.part_key(pc.part_no) = app.part_key(p_part_no)
   order by si.created_at, si.id
   limit 1
$$;
revoke execute on function app.job_line_store_item(uuid, text) from public, anon, authenticated;

-- == The link ====================================================================================
alter table public.job_card_lines add column if not exists stock_item_id uuid;
alter table public.job_card_lines drop constraint if exists job_card_lines_stock_item_fk;
alter table public.job_card_lines add constraint job_card_lines_stock_item_fk
  foreign key (stock_item_id, farm_id) references public.stock_items(id, farm_id);
create index if not exists job_card_lines_stock_item_idx on public.job_card_lines(stock_item_id) where stock_item_id is not null;

alter table public.stock_movements add column if not exists job_card_line_id uuid
  references public.job_card_lines(id) on delete cascade;
create unique index if not exists stock_movements_job_card_line_uq
  on public.stock_movements(job_card_line_id) where job_card_line_id is not null;

-- Read like the rest of each row; written only by the database (the triggers and the function below).
grant select (stock_item_id) on public.job_card_lines to authenticated;
grant select (job_card_line_id) on public.stock_movements to authenticated;

-- A new part line finds its store item. BEFORE INSERT, so the row is written with it.
create or replace function app.job_line_store_match()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.kind = 'part' and new.stock_item_id is null and new.deleted_at is null then
    new.stock_item_id := app.job_line_store_item(new.job_card_id, new.part_no);
  end if;
  return new;
end $$;
revoke execute on function app.job_line_store_match() from public, anon, authenticated;
drop trigger if exists job_card_lines_store_match on public.job_card_lines;
create trigger job_card_lines_store_match before insert on public.job_card_lines
  for each row execute function app.job_line_store_match();

-- One line's issue, made to match the line and its card: there, changed, or taken back.
create or replace function app.job_line_store_apply(p_line uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set "TimeZone" to 'Africa/Johannesburg'
as $$
declare
  v_line public.job_card_lines;
  v_job  public.job_cards;
  v_want boolean;
begin
  select * into v_line from public.job_card_lines where id = p_line;
  if not found then return; end if;
  select * into v_job from public.job_cards where id = v_line.job_card_id;
  v_want := v_line.deleted_at is null and v_line.kind = 'part' and v_line.stock_item_id is not null
            and coalesce(v_line.qty, 0) > 0 and v_job.id is not null and v_job.deleted_at is null
            and v_job.workshop_id is null;
  if v_want then
    update public.stock_movements
       set stock_item_id = v_line.stock_item_id, kind = 'issue', qty = v_line.qty,
           unit_cost_cents = v_line.unit_cost_cents, machine_id = v_job.machine_id, job_card_id = v_job.id,
           occurred_on = coalesce(v_job.date_out, v_job.date_in, v_job.created_at::date),
           deleted_at = null, deleted_by = null
     where job_card_line_id = v_line.id;
    if not found then
      insert into public.stock_movements (farm_id, stock_item_id, kind, qty, unit_cost_cents, machine_id,
                                          job_card_id, occurred_on, by_user, job_card_line_id)
      values (v_line.farm_id, v_line.stock_item_id, 'issue', v_line.qty, v_line.unit_cost_cents, v_job.machine_id,
              v_job.id, coalesce(v_job.date_out, v_job.date_in, v_job.created_at::date),
              (select u.id from public.users u where u.id = auth.uid()), v_line.id);
    end if;
  else
    update public.stock_movements
       set deleted_at = now(), deleted_by = (select u.id from public.users u where u.id = auth.uid())
     where job_card_line_id = v_line.id and deleted_at is null;
  end if;
end $$;
revoke execute on function app.job_line_store_apply(uuid) from public, anon, authenticated;

create or replace function app.job_line_store_sync()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- A hard delete cascades the issue away (job_card_line_id references the line).
  if tg_op <> 'DELETE' then
    perform app.job_line_store_apply(new.id);
  end if;
  return null;
end $$;
revoke execute on function app.job_line_store_sync() from public, anon, authenticated;
drop trigger if exists job_card_lines_store_sync on public.job_card_lines;
create trigger job_card_lines_store_sync after insert or update of kind, qty, unit_cost_cents, stock_item_id, deleted_at
  on public.job_card_lines for each row execute function app.job_line_store_sync();

-- A card removed (or put back) takes its parts back to the shelf (or out again); its date moving
-- moves the issues' date with it.
create or replace function app.job_card_store_sync()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v uuid;
begin
  for v in select l.id from public.job_card_lines l where l.job_card_id = new.id and l.stock_item_id is not null loop
    perform app.job_line_store_apply(v);
  end loop;
  return null;
end $$;
revoke execute on function app.job_card_store_sync() from public, anon, authenticated;
drop trigger if exists job_cards_store_sync on public.job_cards;
create trigger job_cards_store_sync after update of deleted_at, date_in, date_out on public.job_cards
  for each row when (old.deleted_at is distinct from new.deleted_at or old.date_in is distinct from new.date_in
                     or old.date_out is distinct from new.date_out)
  execute function app.job_card_store_sync();

-- == From the shelf, or bought for this job =====================================================
create or replace function public.job_line_from_store(p_line uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_line public.job_card_lines;
  v_job  public.job_cards;
  v_item uuid;
begin
  select * into v_line from public.job_card_lines where id = p_line and deleted_at is null;
  if not found then
    raise exception 'not-found' using errcode = '22023';
  end if;
  select * into v_job from public.job_cards where id = v_line.job_card_id and deleted_at is null;
  if not found or auth.uid() is null or not app.job_card_worker(auth.uid(), v_job.id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform app.require_open_farm(v_job.farm_id, true);
  if v_job.locked or v_job.status in ('completed', 'approved') then
    raise exception 'job-invalid-transition' using errcode = '22023';
  end if;
  if v_line.kind <> 'part' then
    raise exception 'bad-request' using errcode = '22023';
  end if;
  if coalesce(p_on, false) then
    v_item := app.job_line_store_item(v_job.id, v_line.part_no);
    if v_item is null then
      raise exception 'stock-not-kept' using errcode = '22023';
    end if;
  end if;
  update public.job_card_lines set stock_item_id = v_item where id = p_line;
end $$;
revoke execute on function public.job_line_from_store(uuid, boolean) from public, anon;
grant execute on function public.job_line_from_store(uuid, boolean) to authenticated;
-- The release probe reads this comment (scripts/apply_pending.mjs).
comment on function public.job_line_from_store(uuid, boolean) is
  'A job card part taken from the store or put back, one issue per line (20261228110000).';

-- == A kit names its parts by number =============================================================
create or replace function public.apply_job_card_kit(p_job uuid, p_kit uuid, p_capture uuid)
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare v_farm uuid; v_machine uuid; item record; n integer := 0;
begin
  select farm_id, machine_id into v_farm, v_machine from public.job_cards where id = p_job and deleted_at is null for update;
  if not found or auth.uid() is null or not app.job_card_worker(auth.uid(), p_job)
    or not app.can_view_farm_costs(v_farm) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_capture is null or not exists (select 1 from public.service_kits k join public.machines m on m.id = v_machine
    where k.id = p_kit and k.farm_id = v_farm and k.deleted_at is null
      and (k.machine_id = v_machine or (k.machine_id is null and k.machine_type = m.type))) then
    raise exception 'not_found' using errcode = 'P0002'; end if;
  for item in
    select v.*, pc.part_no as catalogue_part_no, pc.description as catalogue_description
      from public.service_kit_items_visible v
      left join public.parts_catalogue pc on pc.id = v.part_catalogue_id and pc.deleted_at is null
     where v.service_kit_id = p_kit and v.farm_id = v_farm and v.deleted_at is null
  loop
    perform public.record_job_card_line(p_job, md5(p_capture::text || item.id::text)::uuid,
      jsonb_build_object('kind', 'part',
        'description', coalesce(nullif(btrim(item.description), ''), item.catalogue_description),
        'part_no', coalesce(nullif(btrim(item.part_no), ''), item.catalogue_part_no),
        'qty', coalesce(item.qty, 1), 'unit_cost_cents', item.unit_cost_cents));
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'The kit has no items.' using errcode = '23514'; end if;
  return n;
end $$;
revoke execute on function public.apply_job_card_kit(uuid, uuid, uuid) from public, anon;
grant execute on function public.apply_job_card_kit(uuid, uuid, uuid) to authenticated;

-- == What a coming service still needs from the shelf ===========================================
-- As 0503, with parts already issued to the vehicle's open job card taken off what it still needs,
-- and part numbers matched as app.part_key reads them.
create or replace function app.stock_commitment(p_farm uuid, p_days integer default null)
returns table (stock_item_id uuid, part_catalogue_id uuid, part_no text, unit text, committed_qty numeric,
               machine_count integer, sources jsonb)
language sql
stable
set search_path = public, pg_temp
set "TimeZone" to 'Africa/Johannesburg'
as $$
  with win as (
    select case
             when p_days is null then app.reorder_lookahead_days(p_farm)
             else greatest(1, least(365, p_days))
           end as days
  ),
  rate as (
    select mr.machine_id,
           (max(mr.reading) - min(mr.reading))
             / greatest(max(mr.reading_date) - min(mr.reading_date), 1)::numeric as per_day
      from meter_readings mr
     where mr.farm_id = p_farm
       and mr.deleted_at is null
       and mr.reading_date >= current_date - 90
       and mr.reading_date <= current_date
     group by mr.machine_id
    having count(*) >= 2
       and max(mr.reading_date) - min(mr.reading_date) >= 7
  ),
  due_machines as (
    select distinct spl.machine_id, m.type as machine_type, m.name as machine_name
      from service_plan_lines spl
      join machines m on m.id = spl.machine_id
      left join rate r on r.machine_id = spl.machine_id
     cross join win w
     where spl.farm_id = p_farm
       and spl.deleted_at is null
       and m.deleted_at is null
       and m.status not in ('retired', 'sold')
       and (
            spl.status in ('due_soon', 'overdue')
         or (spl.next_due_date is not null and spl.next_due_date <= current_date + w.days)
         or (spl.next_due_reading is not null
             and m.meter_type in ('hours', 'km')
             and m.current_reading is not null
             and r.per_day is not null
             and m.current_reading + (r.per_day * w.days) >= spl.next_due_reading)
       )
  ),
  kits as (
    select k.id as kit_id, k.name as kit_name, dm.machine_id, dm.machine_name
      from due_machines dm
      join service_kits k
        on k.farm_id = p_farm
       and k.deleted_at is null
       and (
            k.machine_id = dm.machine_id
         or (k.machine_id is null
             and k.machine_type = dm.machine_type
             and not exists (
               select 1 from service_kits own
                where own.farm_id = p_farm
                  and own.deleted_at is null
                  and own.machine_id = dm.machine_id))
       )
  ),
  items as (
    select k.machine_id, k.machine_name, k.kit_name,
           si.id as stock_item_id, si.part_catalogue_id, si.unit,
           pc.part_no, ski.qty
      from kits k
      join service_kit_items ski
        on ski.service_kit_id = k.kit_id and ski.deleted_at is null
      join stock_items si
        on si.farm_id = p_farm and si.deleted_at is null
      left join parts_catalogue pc
        on pc.id = si.part_catalogue_id and pc.deleted_at is null
     where (ski.part_catalogue_id is not null
            and si.part_catalogue_id = ski.part_catalogue_id)
        or (ski.part_catalogue_id is null
            and app.part_key(ski.part_no) is not null
            and app.part_key(ski.part_no) = app.part_key(pc.part_no))
  ),
  -- Taken out already for the vehicle's work still open: those left the shelf once.
  issued as (
    select sm.machine_id, sm.stock_item_id, sum(sm.qty) as qty
      from stock_movements sm
      join job_cards j on j.id = sm.job_card_id
     where sm.farm_id = p_farm
       and sm.deleted_at is null
       and sm.kind = 'issue'
       and j.deleted_at is null
       and j.status in ('reported', 'open', 'in_progress', 'waiting_parts')
     group by sm.machine_id, sm.stock_item_id
  ),
  per_machine as (
    select i.stock_item_id, i.part_catalogue_id, i.part_no, i.unit, i.machine_id,
           greatest(sum(i.qty) - coalesce(max(x.qty), 0), 0) as qty
      from items i
      left join issued x on x.machine_id = i.machine_id and x.stock_item_id = i.stock_item_id
     group by i.stock_item_id, i.part_catalogue_id, i.part_no, i.unit, i.machine_id
  )
  select pm.stock_item_id,
         pm.part_catalogue_id,
         pm.part_no,
         pm.unit,
         sum(pm.qty)::numeric,
         (count(distinct pm.machine_id) filter (where pm.qty > 0))::int,
         (select jsonb_agg(jsonb_build_object(
                   'machine_id', i.machine_id,
                   'machine',    i.machine_name,
                   'kit',        i.kit_name,
                   'qty',        i.qty
                 ) order by i.machine_name, i.kit_name)
            from items i
            join per_machine still on still.machine_id = i.machine_id and still.stock_item_id = i.stock_item_id
           where i.stock_item_id = pm.stock_item_id and still.qty > 0)
    from per_machine pm
   group by pm.stock_item_id, pm.part_catalogue_id, pm.part_no, pm.unit
  having sum(pm.qty) > 0;
$$;
-- SECURITY INVOKER as 0503 made it, with 0503's grants.
revoke execute on function app.stock_commitment(uuid, integer) from public, anon;
grant execute on function app.stock_commitment(uuid, integer) to authenticated, service_role;

-- == The screens read the link ===================================================================
-- job_card_lines_visible is every column of the line with the money hidden from those who may not
-- see it (20261209160000); rebuilt the same way so the new stock_item_id is on it.
do $$ declare v_select text; begin
  select string_agg(case when a.attname in ('unit_cost_cents','rate_cents','total_cents')
    then format('case when app.can_view_farm_costs(t.farm_id) or app.own_job_card(t.job_card_id) then t.%I else null end as %I', a.attname, a.attname)
    else format('t.%I', a.attname) end, ', ' order by a.attnum)
    into v_select from pg_attribute a
    where a.attrelid = 'public.job_card_lines'::regclass and a.attnum > 0 and not a.attisdropped;
  execute 'create or replace view public.job_card_lines_visible with (security_barrier = true) as select '
    || v_select || ' from public.job_card_lines t';
end $$;
