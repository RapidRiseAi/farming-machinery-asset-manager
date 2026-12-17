-- Done-For-You packages have no minimums (17 Dec 2026, the founder: "i want the minimums removed for the done for
-- you packages as they are custom and can even be less that 100 per asset and even be less than 5 assets").
--
-- Until now dfy_offer refused a space or equipment price under the floor (R170, then R100 a month) and an agreement
-- under R2,500 a month. A managed package is priced for the customer: any price above R0 for a full space and for
-- equipment, from one space billed. What stays is sanity, not a minimum: the quotes table itself requires a positive
-- price and at least one space (done_for_you_quotes_terms_ck), and an absurd price is still refused. Agreements
-- already offered or in force keep their own prices. The floor functions go with the rule they served.

create or replace function public.dfy_offer(
  p_by uuid, p_farm uuid, p_request uuid, p_reference text, p_period public.billing_period,
  p_space_cents bigint, p_min_spaces integer, p_equipment_included integer, p_equipment_cents bigint,
  p_assumed_full integer, p_assumed_equipment integer,
  p_scope text, p_work_allowance text, p_review_schedule text, p_staff_owner text, p_extras text,
  p_assumptions text, p_supplier_mandate text, p_term_months integer, p_effective_from date, p_expires_on date)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  q public.done_for_you_quotes%rowtype;
  v_tax jsonb;
  v_total bigint;
  v_today date := app.billing_today();
  v_id uuid;
begin
  if not app.service_rr_actor(p_by) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_request is null then raise exception 'service-invalid' using errcode = '22023'; end if;
  select * into q from public.done_for_you_quotes where request_id = p_request;
  if found then
    if q.farm_id <> p_farm then raise exception 'service-changed' using errcode = '22023'; end if;
    return q.id;
  end if;
  if not exists (select 1 from public.farms f where f.id = p_farm and f.deleted_at is null) then
    raise exception 'service-invalid' using errcode = '22023';
  end if;
  -- The customer is the billing site; a site billed through another has no bill of its own.
  if app.billing_root(p_farm) <> p_farm then raise exception 'service-billing-site' using errcode = '22023'; end if;
  if app.billing_subscription_for(p_farm) is null then raise exception 'service-no-subscription' using errcode = '22023'; end if;
  if p_period is null or p_space_cents is null or p_min_spaces is null or p_equipment_included is null
     or p_equipment_cents is null or p_assumed_full is null or p_assumed_equipment is null
     or p_term_months is null or p_effective_from is null or p_expires_on is null
     or p_min_spaces < 1 or p_assumed_full < 0 or p_assumed_equipment < 0 or p_equipment_included < 0
     or p_term_months not between 1 and 60
     or p_effective_from < v_today or p_expires_on < v_today or p_expires_on > v_today + 60 then
    raise exception 'service-invalid' using errcode = '22023';
  end if;
  -- No minimums (20261217120000): any price above R0, nothing absurd.
  if p_space_cents <= 0 or p_equipment_cents <= 0 or p_space_cents > 100000000 or p_equipment_cents > 100000000 then
    raise exception 'service-invalid' using errcode = '22023';
  end if;
  v_total := app.dfy_period_total(p_space_cents, p_min_spaces, p_equipment_included, p_equipment_cents,
                                  p_assumed_full, p_assumed_equipment);
  v_tax := app.service_tax_snapshot();

  perform pg_advisory_xact_lock(hashtextextended('dfy:' || p_farm::text, 0));
  -- A new offer replaces one not yet in force.
  update public.done_for_you_quotes
     set status = 'cancelled', closed_at = now(), close_reason = 'replaced by a new offer', updated_at = now()
   where farm_id = p_farm and status in ('offered', 'accepted');

  insert into public.done_for_you_quotes (
    farm_id, reference, per_vehicle_incl_cents, min_vehicles, billing_period, accepted_on, notes, recorded_by,
    status, request_id, scope, work_allowance, review_schedule, staff_owner, extras, assumptions, supplier_mandate,
    assumed_full_assets, assumed_equipment, space_period_incl_cents, min_spaces, equipment_included,
    equipment_period_incl_cents, recurring_incl_cents, currency, vat_rate_bps, tax_snapshot,
    term_months, effective_from, effective_until, expires_on)
  values (
    p_farm, left(btrim(coalesce(p_reference, '')), 100), least(p_space_cents, 2147483647)::integer,
    least(p_min_spaces, 1000), p_period, null, null, p_by,
    'offered', p_request, btrim(p_scope), btrim(p_work_allowance), btrim(p_review_schedule), btrim(p_staff_owner),
    btrim(p_extras), nullif(btrim(coalesce(p_assumptions, '')), ''), nullif(btrim(coalesce(p_supplier_mandate, '')), ''),
    p_assumed_full, p_assumed_equipment, p_space_cents, p_min_spaces, p_equipment_included,
    p_equipment_cents, v_total, 'ZAR', (v_tax ->> 'vat_rate_bps')::integer, v_tax,
    p_term_months, p_effective_from,
    (p_effective_from + make_interval(months => p_term_months) - interval '1 day')::date, p_expires_on)
  returning id into v_id;
  return v_id;
end $$;
comment on function public.dfy_offer(uuid, uuid, uuid, text, public.billing_period, bigint, integer, integer, bigint,
  integer, integer, text, text, text, text, text, text, text, integer, date, date) is
  '20261217120000: Rapid Rise offers a Done-For-You agreement; custom prices, no minimums.';

drop function if exists app.dfy_space_floor_cents(public.billing_period);
drop function if exists app.dfy_minimum_floor_cents(public.billing_period);

-- The service role only, as before; the actor is passed and checked inside.
revoke all on function public.dfy_offer(uuid, uuid, uuid, text, public.billing_period, bigint, integer, integer, bigint,
  integer, integer, text, text, text, text, text, text, text, integer, date, date) from public, anon, authenticated;
grant execute on function public.dfy_offer(uuid, uuid, uuid, text, public.billing_period, bigint, integer, integer, bigint,
  integer, integer, text, text, text, text, text, text, text, integer, date, date) to service_role;
