-- 20261231090000_renewal_notice_says_what_is_billed.sql
--
-- The message that warns an owner before a bill comes (31 Dec 2026, open request 48). Its whole purpose is that the
-- amount on the bank statement is recognised, and in six ways it named something else:
--
--   * a business that is never charged (farms.billing_exempt) was told money would come off its card;
--   * a business without a card on file was told the same, and "Nothing to do", so nobody paid the bill;
--   * a plan, a number of spaces or a Done-For-You agreement booked for that very renewal was not in the amount: the
--     invoice run makes those changes first and bills them (app.apply_pending_plan_changes, app.dfy_apply_due);
--   * the storage blocks that go on the same invoice were left out (app.billing_attach_storage), and so was a referral
--     reward (app.billing_derive_invoice_totals);
--   * credit on the account, which pays the invoice first (app.billing_invoice_spend_credit), was not taken off;
--   * the renewal day was named as the day the money moves, while the card is charged when the invoice is due,
--     payment_terms_days later (app.due_billing_charges).
--
-- It also went to managers, who may not open the billing page: now to the owners (app.billing_notify_owners).
--
-- The payload gains pay_on (the day the bill must be paid, or is charged) and by_card (the card on file is charged by
-- itself). A build that does not know them reads the keys it always read.

create or replace function app.enqueue_billing_renewal_notices()
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  s        public.billing_subscriptions%rowtype;
  q        public.done_for_you_quotes%rowtype;
  v_set    public.billing_settings%rowtype;
  v_price  public.billing_price_versions%rowtype;
  v_next   public.billing_price_versions%rowtype;
  v_days   integer;
  v_due    date;
  v_plan   public.farm_plan;
  v_period public.billing_period;
  v_count  integer;
  v_units  integer;
  v_eq     integer;
  v_amount bigint;
  v_bps    integer;
  v_blocks integer;
  v_store  bigint;
  v_credit bigint;
  v_ai_on  boolean := app.ai_billing_from() is not null;
  v_ai     bigint;
  v_card   boolean;
  v_sent   integer := 0;
begin
  select * into v_set from public.billing_settings where singleton limit 1;

  for s in
    select * from public.billing_subscriptions b
     where b.deleted_at is null
       -- ACTIVE only. A farm in `past_due` or `grace` is already being told about a payment that failed; adding "and
       -- another one is coming" to that is noise on top of a problem. `pending` has never paid and `non_renewing` is
       -- not renewing.
       and b.status = 'active'
       and not b.cancel_at_period_end
       -- The farms the invoice run bills. An exempt one is never charged, so there is nothing to warn about.
       and exists (select 1 from public.farms f
                    where f.id = b.farm_id and f.deleted_at is null and f.status in ('trial', 'active') and not f.billing_exempt)
  loop
    v_days := case s.billing_period
                when 'annual' then coalesce(v_set.renewal_notice_days_annual, 14)
                else coalesce(v_set.renewal_notice_days_monthly, 3)
              end;
    continue when v_days <= 0;

    v_due := coalesce(s.next_billing_on, s.current_period_end);
    continue when v_due is null;
    -- The window is the single day the notice is due, not "any time before". Anything wider re-sends every night until
    -- the charge lands.
    continue when v_due - v_days <> current_date;

    -- WHAT THE BILL IS RAISED ON: what is booked for that day, in the order the invoice run makes it.
    v_plan   := s.plan;
    v_period := s.billing_period;
    v_count  := app.billable_asset_count(s.farm_id);
    v_units  := coalesce(s.asset_quota, v_count);
    v_price  := null;
    select dq.* into q from public.done_for_you_quotes dq
     where dq.status = 'accepted' and dq.effective_from <= v_due
       and app.billing_subscription_for(dq.farm_id) = s.id
     order by dq.accepted_at desc limit 1;
    if found then
      -- The private price the agreement is given when it lands (app.dfy_apply_due).
      v_plan   := 'done_for_you';
      v_period := q.billing_period;
      v_price.id                             := q.id;
      v_price.per_vehicle_monthly_incl_cents := q.space_period_incl_cents;
      v_price.months_charged                 := 1;
      v_price.period_price_incl_cents        := q.space_period_incl_cents;
      v_price.equipment_included             := q.equipment_included;
      v_price.equipment_period_incl_cents    := q.equipment_period_incl_cents;
      v_price.vat_rate_bps                   := q.vat_rate_bps;
      v_price.min_billed_slots               := least(q.min_spaces, 1000);
      v_units := greatest(coalesce(s.asset_quota, 0), q.min_spaces, q.assumed_full_assets, v_count);
    else
      if s.pending_plan is not null and s.pending_plan_on <= v_due then
        select * into v_next from app.billing_active_price(s.pending_plan, s.pending_billing_period);
        -- A booked plan without a price on the day stays waiting.
        if v_next.id is not null and v_next.per_vehicle_monthly_incl_cents is not null then
          v_price  := v_next;
          v_plan   := s.pending_plan;
          v_period := s.pending_billing_period;
        end if;
      end if;
      if s.pending_quota is not null and s.pending_quota_on <= v_due then
        v_units := greatest(s.pending_quota, v_count);
      end if;
      if v_price.id is null then
        select * into v_price from app.billing_price_for_subscription(s.id);
      end if;
    end if;

    -- SILENT if there is no price: quoting a figure the generator will not produce would be worse than saying nothing,
    -- this message exists to make the deduction recognisable.
    continue when v_price.id is null or app.billing_space_period_cents(v_price) is null;

    -- THE AMOUNT, as app.billing_derive_invoice_totals makes it: full spaces (never below the plan's minimum) and extra
    -- support equipment, less the account's own discount, less a referral reward that is waiting.
    v_units  := greatest(v_units, coalesce(v_price.min_billed_slots, 0));
    v_eq     := case when v_price.equipment_period_incl_cents is null then 0
                     else app.billable_equipment_count(s.farm_id) end;
    v_amount := coalesce(app.billing_renewal_cents(v_price, v_units, v_eq), 0);
    v_amount := v_amount - coalesce(app.billing_discount_cents(s.id, v_amount, v_due), 0);
    select c.percent_bps into v_bps from public.referral_credits c
     where c.farm_id = s.farm_id and c.invoice_id is null order by c.created_at, c.id limit 1;
    if found then
      v_amount := v_amount - greatest(least(round(v_amount::numeric * v_bps / 10000)::bigint, v_amount), 0);
    end if;

    -- Storage: the blocks of the month this period opens, with a reduction booked for it, and any block that was added
    -- since the last bill and is on none yet.
    v_blocks := case when s.pending_storage_blocks is not null and s.pending_storage_blocks_on <= v_due
                     then s.pending_storage_blocks else coalesce(s.storage_blocks, 0) end;
    v_store  := v_blocks::bigint * coalesce(v_set.storage_block_monthly_incl_cents, 4900)
                + coalesce((select sum(c.amount_incl_cents) from public.storage_charges c
                             where c.subscription_id = s.id and c.invoice_id is null), 0);
    v_amount := v_amount + v_store;

    v_ai := 0;
    if v_ai_on then
      v_ai := round(app.ai_unbilled_cents(s.farm_id, now())
                    * (10000 + case when v_set.vat_registered then coalesce(v_price.vat_rate_bps, 0) else 0 end) / 10000)::bigint;
    end if;

    -- Credit on the account pays the invoice first. A bill it covers takes nothing from anybody: nothing to warn about.
    v_credit := greatest(app.billing_credit_balance(s.id), 0);
    v_ai     := greatest(v_ai - greatest(v_credit - v_amount, 0), 0);
    v_amount := greatest(v_amount - v_credit, 0);
    continue when v_amount <= 0 and v_ai <= 0;

    -- The one card app.due_billing_charges charges by itself.
    v_card := exists (
      select 1 from public.billing_payment_methods pm
       where pm.id = s.default_payment_method_id and pm.farm_id = s.farm_id
         and pm.deleted_at is null and pm.status = 'active'
         and pm.reusable and pm.authorization_code is not null);

    -- One per farm per period. Keyed off the DUE DATE in the payload rather than a time window, so a re-run, a
    -- double-fired schedule and a manual pass all land on the row that is already there.
    if exists (
      select 1 from public.notifications n
       where n.farm_id = s.farm_id
         and n.template = 'billing_renewal_due'
         and n.payload->>'due_on' = v_due::text
    ) then
      continue;
    end if;

    perform app.billing_notify_owners(
      s.farm_id,
      'billing_renewal_due',
      jsonb_build_object(
        'due_on',         v_due,
        'pay_on',         v_due + coalesce(v_set.payment_terms_days, 0),
        'by_card',        v_card,
        'amount_cents',   v_amount,
        'plan',           v_plan,
        'billing_period', v_period,
        'units',          v_units,
        'equipment',      v_eq,
        'storage_cents',  v_store,
        'credit_cents',   v_credit,
        'ai_billed',      v_ai_on,
        'ai_cents',       v_ai
      )
    );
    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end $function$;

comment on function app.enqueue_billing_renewal_notices() is
  'Warns the owners before a bill is raised, with the amount that bill will be (20261231090000): what is booked for the renewal, storage, a referral reward and the credit counted, and whether a card on file is charged by itself or somebody has to pay.';
