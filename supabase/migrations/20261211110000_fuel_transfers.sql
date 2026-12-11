-- Moving diesel from one tank to another: the storage tank into the bowser (marketing post 11,
-- founder 11 December 2026).
--
-- A farm buys diesel into a big storage tank and fills a bowser (a mobile tank) from it to fuel
-- machines in the field. FLEETWISE knew deliveries into a tank and draws out of a tank into a
-- vehicle, and nothing in between. Recording the fill as a draw would book its cost as farm fuel
-- (0241: a draw is the one place fuel becomes a cost) and the bowser's draws would book it again;
-- recording it as a delivery would count bought diesel twice. So a transfer is its own record:
--
--   * it moves LITRES: out of the source tank, into the destination (fuel_tank_balances, the dip
--     comparison and the tank cards count it), and
--   * it carries the source tank's PRICE per litre on the day (app.fuel_tank_price, a snapshot
--     taken when it is saved), so a draw from the bowser is priced like a draw from the tank it
--     came from, and vehicle costs stay right. It books no cost of its own.
--
-- Who: whoever may draw diesel may move it (the same person at the same tank, as for a dip);
-- changing or removing one afterwards is office work (owner, manager). The price columns are not
-- the app's to read or write: the database fills them.

create table if not exists public.fuel_transfers (
  id                uuid primary key default gen_random_uuid(),
  farm_id           uuid not null,
  from_tank_id      uuid not null,
  to_tank_id        uuid not null,
  date              date not null default ((now() at time zone 'Africa/Johannesburg')::date),
  litres            numeric(12,1) not null,
  price_per_l_cents bigint,
  vat_rate_bps      integer,
  note              text,
  by_user           uuid references public.users(id),
  created_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  deleted_by        uuid,
  constraint fuel_transfers_litres_ck check (litres > 0 and litres <= 99999999999.9),
  constraint fuel_transfers_two_tanks_ck check (from_tank_id <> to_tank_id),
  constraint fuel_transfers_note_ck check (note is null or length(note) <= 500),
  constraint fuel_transfers_from_fk foreign key (from_tank_id, farm_id) references public.fuel_tanks(id, farm_id),
  constraint fuel_transfers_to_fk foreign key (to_tank_id, farm_id) references public.fuel_tanks(id, farm_id),
  constraint fuel_transfers_farm_fk foreign key (farm_id) references public.farms(id),
  constraint fuel_transfers_id_farm_uq unique (id, farm_id)
);
create index if not exists fuel_transfers_from_idx on public.fuel_transfers(from_tank_id, date desc);
create index if not exists fuel_transfers_to_idx on public.fuel_transfers(to_tank_id, date desc);
create index if not exists fuel_transfers_farm_idx on public.fuel_transfers(farm_id);

alter table public.fuel_transfers enable row level security;
alter table public.fuel_transfers force row level security;
drop policy if exists fuel_transfers_sel on public.fuel_transfers;
create policy fuel_transfers_sel on public.fuel_transfers for select to authenticated
  using (app.has_farm_access(farm_id) and deleted_at is null);
drop policy if exists fuel_transfers_ins on public.fuel_transfers;
create policy fuel_transfers_ins on public.fuel_transfers for insert to authenticated
  with check (
    app.has_farm_access(farm_id)
    and by_user = (select auth.uid())
    and app.effective_farm_role((select auth.uid()), farm_id) in ('owner', 'manager', 'mechanic', 'operator')
  );
drop policy if exists fuel_transfers_upd on public.fuel_transfers;
create policy fuel_transfers_upd on public.fuel_transfers for update to authenticated
  using (app.has_farm_access(farm_id) and app.effective_farm_role((select auth.uid()), farm_id) in ('owner', 'manager'))
  with check (app.has_farm_access(farm_id) and app.effective_farm_role((select auth.uid()), farm_id) in ('owner', 'manager'));

-- Columns, not the whole row: the price is the database's (a snapshot for costing), never typed.
revoke all on public.fuel_transfers from public, anon, authenticated;
grant select (id, farm_id, from_tank_id, to_tank_id, date, litres, note, by_user, created_at, deleted_at, deleted_by)
  on public.fuel_transfers to authenticated;
grant insert (id, farm_id, from_tank_id, to_tank_id, date, litres, note, by_user) on public.fuel_transfers to authenticated;
grant update (deleted_at, deleted_by) on public.fuel_transfers to authenticated;
grant all on public.fuel_transfers to service_role;

create trigger fuel_transfers_audit after insert or update or delete on public.fuel_transfers
  for each row execute function public.app_audit();
insert into app.audit_table_rules (table_name, scope, reason) values
  ('fuel_transfers', 'farm', 'farm access')
on conflict (table_name) do nothing;

-- Taking one back is a soft delete the app does as a plain update; as 20261206140000, the person
-- may see the row they are deleting in this transaction only, or Postgres refuses the update.
drop trigger if exists soft_delete_stamp on public.fuel_transfers;
create trigger soft_delete_stamp before update of deleted_at on public.fuel_transfers
  for each row execute function public.app_soft_delete_stamp();
drop policy if exists soft_delete_own on public.fuel_transfers;
create policy soft_delete_own on public.fuel_transfers as permissive for select to authenticated
  using (deleted_at = now() and deleted_by = (select auth.uid()));

-- Gated like every business table: a stopped business pays first (20261112090000).
select app.pay_gate_apply('fuel_transfers');

-- == The price a transfer carries ================================================================
-- BEFORE INSERT: the source tank's price on the transfer's date. A source with no priced
-- delivery leaves the transfer unpriced, exactly as a draw from it would be.
create or replace function app.fuel_transfer_price_from_tank()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  select fp.price_per_l_cents, fp.vat_rate_bps
    into new.price_per_l_cents, new.vat_rate_bps
    from app.fuel_tank_price(new.from_tank_id, new.date) fp;
  return new;
end
$$;
revoke execute on function app.fuel_transfer_price_from_tank() from public, anon, authenticated;
drop trigger if exists fuel_transfers_price_from_tank on public.fuel_transfers;
create trigger fuel_transfers_price_from_tank
  before insert on public.fuel_transfers
  for each row execute function app.fuel_transfer_price_from_tank();

-- == A tank's price counts what was moved into it ===============================================
-- As 20261208120000, with transfers into the tank beside its deliveries.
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
    union all
    select ft.date, ft.litres, ft.price_per_l_cents, ft.vat_rate_bps, ft.created_at
      from public.fuel_transfers ft
     where ft.to_tank_id = p_tank
       and ft.deleted_at is null
       and ft.price_per_l_cents is not null
       and ft.price_per_l_cents > 0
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

-- AFTER a transfer changes: the destination's estimated draws re-price, as after a delivery.
create or replace function app.fuel_transfer_reprice_draws()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tanks uuid[];
begin
  v_tanks := array_remove(array[
    case when tg_op <> 'INSERT' then old.to_tank_id end,
    case when tg_op <> 'DELETE' then new.to_tank_id end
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
revoke execute on function app.fuel_transfer_reprice_draws() from public, anon, authenticated;
drop trigger if exists fuel_transfers_reprice_draws on public.fuel_transfers;
create trigger fuel_transfers_reprice_draws
  after insert or update or delete on public.fuel_transfers
  for each row execute function app.fuel_transfer_reprice_draws();

-- == What is in each tank counts what was moved =================================================
-- As 20261112100000 (pay gate included): moved in is added to "delivered", moved out to
-- "drawn", so the balance and the book balance on a dip's date both hold. Litres only.
create or replace function public.fuel_tank_balances(p_farm uuid default null)
returns table (tank_id uuid, delivered_litres numeric, issued_litres numeric, balance_litres numeric,
               dipped_on date, dip_litres numeric, book_at_dip_litres numeric)
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  select t.id,
         coalesce(d.total, 0) + coalesce(ti.total, 0),
         coalesce(i.total, 0) + coalesce(tout.total, 0),
         coalesce(d.total, 0) + coalesce(ti.total, 0) - coalesce(i.total, 0) - coalesce(tout.total, 0),
         dip.dipped_on,
         dip.litres,
         case when dip.dipped_on is null then null else
             coalesce((select sum(fd.litres) from public.fuel_deliveries fd
                        where fd.tank_id = t.id and fd.farm_id = t.farm_id
                          and fd.deleted_at is null and fd.date <= dip.dipped_on), 0)
           + coalesce((select sum(ft.litres) from public.fuel_transfers ft
                        where ft.to_tank_id = t.id and ft.farm_id = t.farm_id
                          and ft.deleted_at is null and ft.date <= dip.dipped_on), 0)
           - coalesce((select sum(fi.litres) from public.fuel_issues fi
                        where fi.tank_id = t.id and fi.farm_id = t.farm_id
                          and fi.deleted_at is null and fi.date <= dip.dipped_on), 0)
           - coalesce((select sum(ft.litres) from public.fuel_transfers ft
                        where ft.from_tank_id = t.id and ft.farm_id = t.farm_id
                          and ft.deleted_at is null and ft.date <= dip.dipped_on), 0)
         end
    from public.fuel_tanks t
    left join lateral (
      select sum(fd.litres) as total from public.fuel_deliveries fd
       where fd.tank_id = t.id and fd.farm_id = t.farm_id and fd.deleted_at is null
    ) d on true
    left join lateral (
      select sum(fi.litres) as total from public.fuel_issues fi
       where fi.tank_id = t.id and fi.farm_id = t.farm_id and fi.deleted_at is null
    ) i on true
    left join lateral (
      select sum(ft.litres) as total from public.fuel_transfers ft
       where ft.to_tank_id = t.id and ft.farm_id = t.farm_id and ft.deleted_at is null
    ) ti on true
    left join lateral (
      select sum(ft.litres) as total from public.fuel_transfers ft
       where ft.from_tank_id = t.id and ft.farm_id = t.farm_id and ft.deleted_at is null
    ) tout on true
    left join lateral (
      select x.dipped_on, x.litres from public.fuel_dips x
       where x.tank_id = t.id and x.farm_id = t.farm_id and x.deleted_at is null
       order by x.dipped_on desc, x.created_at desc
       limit 1
    ) dip on true
   where t.deleted_at is null
     and (p_farm is null or t.farm_id = p_farm)
     and app.has_farm_access(t.farm_id)
     and app.require_open_farm(t.farm_id, false)
     and app.partner_scope(t.farm_id, 'costs')
   order by t.name, t.id;
$function$;
