-- What was paid for diesel is what it cost (30 Dec 2026, open request 48).
--
-- Petrol and diesel carry no VAT in South Africa: the VAT Act zero-rates fuel levy goods (section 11(1)(h)). Every fuel
-- form asked for the cost "incl. VAT" and took the business's VAT rate off what was typed, 15% unless a business had set
-- another. So diesel from a tank cost about 13% less than what was paid for it: in each vehicle's costs and its cost an
-- hour or kilometre, in the reports, on the dashboard, and in the accounting export, where those lines also carried a rate
-- of 15 as if there were VAT to claim back on them. (Fuel bought on a card was always booked at the full amount.)
--
--   1. The amount typed is the cost, at a rate of 0: online, offline and from the QR code.
--   2. A delivery keeps the total that was typed (cost_cents). Only a price a litre in whole cents was kept, so 9 600
--      litres for R190 000 read back as R189 984.
--   3. What is already stored gets its VAT back (app.fuel_costs_as_paid): cost x (1 + the rate it was stored with), which
--      is the typed amount, or a cent beside it. Draws priced from their tank follow their deliveries.

-- == 1. A delivery keeps its total ================================================================================

alter table public.fuel_deliveries add column if not exists cost_cents bigint;
alter table public.fuel_deliveries drop constraint if exists fuel_deliveries_cost_cents_check;
alter table public.fuel_deliveries add constraint fuel_deliveries_cost_cents_check check (cost_cents is null or cost_cents >= 0);
comment on column public.fuel_deliveries.cost_cents is
  'What was paid for the whole delivery, as it was typed. Null on older rows and where no cost was given: price_per_l_cents x litres is then the nearest there is (20261230100000).';
comment on column public.fuel_deliveries.vat_rate_bps is
  'Always 0 for a delivery with a cost since 20261230100000: diesel and petrol carry no VAT.';
comment on column public.fuel_issues.vat_rate_bps is
  'Always 0 for a draw with a cost since 20261230100000: diesel and petrol carry no VAT.';

-- The view the app reads deliveries through gains it at the end, hidden like the price from those who may not see costs.
create or replace view public.fuel_deliveries_visible
with (security_barrier = true) as
select t.id,
       t.farm_id,
       t.tank_id,
       t.date,
       t.supplier,
       t.invoice_no,
       t.litres,
       case when app.can_view_farm_costs(t.farm_id) then t.price_per_l_cents else null::bigint end as price_per_l_cents,
       case when app.can_view_farm_costs(t.farm_id) then t.doc_url else null::text end as doc_url,
       t.created_at,
       t.deleted_at,
       t.deleted_by,
       t.vat_rate_bps,
       t.by_user,
       case when app.can_view_farm_costs(t.farm_id) then t.cost_cents else null::bigint end as cost_cents
  from public.fuel_deliveries t;

-- == 2. What is typed is the cost =================================================================================
-- Edited in place, as 20261229120000 did: pg_get_functiondef keeps the SET clauses and replacing keeps the grants.
do $$
declare
  definition text;
  edit record;
begin
  for edit in
    -- In this order: a function is compiled at every step, so a variable goes after its last use.
    select * from (values
      (1, 'public.record_fuel_issue(uuid,uuid,uuid,date,numeric,numeric,bigint,text,uuid)'::regprocedure,
       'v_vat_rate_bps := coalesce(app.farm_vat_rate_bps(p_farm), 1500);
  v_cost_ex_cents := app.ex_vat_cents(p_cost_incl_cents, v_vat_rate_bps);',
       '-- Diesel and petrol carry no VAT: what was paid is the cost (20261230100000).
  v_vat_rate_bps := 0;
  v_cost_ex_cents := p_cost_incl_cents;'),
      (2, 'public.record_public_qr_fuel(uuid,numeric,numeric,text,text,bigint)'::regprocedure,
       'if v_vat_text ~ ''^[0-9]{1,5}$''
     and v_vat_text::numeric between 0 and 10000 then
    v_vat_rate_bps := v_vat_text::integer;
  end if;
  if p_cost_incl_cents is not null then
    v_cost_ex_cents := round(
      p_cost_incl_cents::numeric * 10000 / (10000 + v_vat_rate_bps)
    )::bigint;',
       '-- Diesel and petrol carry no VAT: what was paid is the cost (20261230100000).
  if p_cost_incl_cents is not null then
    v_cost_ex_cents := p_cost_incl_cents;'),
      (3, 'public.record_public_qr_fuel(uuid,numeric,numeric,text,text,bigint)'::regprocedure,
       'f.plan, f.settings ->> ''vat_rate_bps''', 'f.plan'),
      (4, 'public.record_public_qr_fuel(uuid,numeric,numeric,text,text,bigint)'::regprocedure,
       'v_plan, v_vat_text', 'v_plan'),
      (5, 'public.record_public_qr_fuel(uuid,numeric,numeric,text,text,bigint)'::regprocedure,
       'v_vat_text text;
  v_vat_rate_bps integer := 1500;',
       'v_vat_rate_bps constant integer := 0;'),
      (6, 'public.apply_offline_capture(uuid,timestamp with time zone,text,text,uuid,jsonb)'::regprocedure,
       'v_vat := coalesce(app.farm_vat_rate_bps(v_machine.farm_id), 1500);',
       '-- Diesel and petrol carry no VAT: what was paid is the cost (20261230100000).
    v_vat := 0;'),
      (7, 'public.apply_offline_capture(uuid,timestamp with time zone,text,text,uuid,jsonb)'::regprocedure,
       'app.ex_vat_cents(v_cost,v_vat),
      case when v_cost is null then null
           else round(app.ex_vat_cents(v_cost,v_vat)::numeric / v_litres)::bigint end,',
       'v_cost,
      case when v_cost is null then null
           else round(v_cost::numeric / v_litres)::bigint end,'),
      -- A draw priced from its tank takes the rate of the deliveries; a delivery stored without one says nothing of VAT.
      (8, 'app.fuel_issue_price_from_tank()'::regprocedure,
       'coalesce(v_vat, app.farm_vat_rate_bps(new.farm_id), 1500)', 'coalesce(v_vat, 0)')
    ) as e(step, fn, was, becomes) order by step
  loop
    definition := replace(pg_get_functiondef(edit.fn), chr(13), '');
    if (length(definition) - length(replace(definition, replace(edit.was, chr(13), ''), ''))) <> length(replace(edit.was, chr(13), '')) then
      raise exception '% changed shape; edit this migration: %', edit.fn, edit.was;
    end if;
    definition := replace(definition, replace(edit.was, chr(13), ''), replace(edit.becomes, chr(13), ''));
    -- The line over the old conversion spoke of it.
    execute regexp_replace(definition, '\n  -- Null only if the row is unreadable[^\n]*', '');
  end loop;
end $$;

-- == 3. What is already stored ====================================================================================
-- Kept as a function so its suite can run it, and so it can run once more after the release for a delivery the build
-- before this one saved in between. It only touches rows that still have a rate, so running it again changes nothing.
create or replace function app.fuel_costs_as_paid() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_rows integer;
  v_all integer := 0;
begin
  -- Deliveries and moves first: their triggers price the draws from those tanks again.
  update public.fuel_deliveries
     set cost_cents = round(price_per_l_cents * coalesce(litres, 0) * (10000 + vat_rate_bps) / 10000)::bigint,
         price_per_l_cents = round(price_per_l_cents * (10000 + vat_rate_bps) / 10000.0)::bigint,
         vat_rate_bps = 0
   where vat_rate_bps > 0 and price_per_l_cents is not null;
  get diagnostics v_rows = row_count; v_all := v_all + v_rows;

  update public.fuel_transfers
     set price_per_l_cents = round(price_per_l_cents * (10000 + vat_rate_bps) / 10000.0)::bigint,
         vat_rate_bps = 0
   where vat_rate_bps > 0 and price_per_l_cents is not null;
  get diagnostics v_rows = row_count; v_all := v_all + v_rows;

  -- A cost somebody typed, and any draw that was taken back (the pricing trigger leaves those alone).
  update public.fuel_issues
     set cost_cents = round(cost_cents * (10000 + vat_rate_bps) / 10000.0)::bigint,
         price_per_l_cents = case when litres > 0 then round(cost_cents * (10000 + vat_rate_bps) / 10000.0 / litres)::bigint else price_per_l_cents end,
         vat_rate_bps = 0
   where vat_rate_bps > 0 and cost_cents is not null and (not cost_estimated or deleted_at is not null);
  get diagnostics v_rows = row_count; v_all := v_all + v_rows;

  -- A draw priced from its tank that the triggers above had no reason to touch.
  update public.fuel_issues set cost_cents = null
   where vat_rate_bps > 0 and cost_estimated and deleted_at is null;
  get diagnostics v_rows = row_count; v_all := v_all + v_rows;
  return v_all;
end $$;
revoke execute on function app.fuel_costs_as_paid() from public, anon, authenticated;
grant execute on function app.fuel_costs_as_paid() to service_role;
comment on function app.fuel_costs_as_paid() is
  'Gives fuel that was stored with VAT taken off its full cost back, and says how many rows it changed. Only rows with a rate are touched, so it can run again (20261230100000).';

select app.fuel_costs_as_paid();
