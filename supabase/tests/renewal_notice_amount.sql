-- The warning before a bill names the bill that then comes (20261231090000; open request 48). Prefix 2b, this suite's
-- own ids. For each kind of business the notice is made three days ahead, the renewal is then let come round, the nightly
-- run does its work, and what is left to pay on the real invoice must be what the notice said.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._2b_assert(p_ok boolean, p_why text) returns void language plpgsql as $$
begin if p_ok is distinct from true then raise exception 'RENEWAL NOTICE: %', p_why; end if; end $$;
create function public._2b_farm(n integer) returns uuid language sql immutable as $$
  select ('2b000000-0000-4000-8000-00000000000' || n)::uuid $$;
create function public._2b_sub(n integer) returns uuid language sql immutable as $$
  select ('2b600000-0000-4000-8000-00000000000' || n)::uuid $$;
create function public._2b_said(n integer) returns jsonb language sql stable as $$
  select payload from public.notifications
   where farm_id = public._2b_farm(n) and template = 'billing_renewal_due' order by created_at limit 1 $$;

insert into public.farms (id, name, plan, status, billing_period, billing_exempt)
select public._2b_farm(n), '2B Farm ' || n, 'complete', 'active', 'monthly', n = 3 from generate_series(1, 8) n;
insert into auth.users (id, email)
select ('2b100000-0000-4000-8000-00000000000' || n)::uuid, '2b.' || n || '@example.test' from generate_series(1, 9) n;
insert into public.users (id, farm_id, role, name, email, active)
select ('2b100000-0000-4000-8000-00000000000' || n)::uuid, public._2b_farm(n), 'owner'::user_role, '2B Owner ' || n, '2b.' || n || '@example.test', true
  from generate_series(1, 7) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('2b100000-0000-4000-8000-000000000008', public._2b_farm(1), 'manager', '2B Manager', '2b.8@example.test', true),
  ('2b100000-0000-4000-8000-000000000009', null, 'rr_admin', '2B Rapid Rise', '2b.9@example.test', true);

insert into public.billing_subscriptions (id, farm_id, plan, billing_period, status, asset_quota, equipment_extra_quota,
  current_period_start, current_period_end, next_billing_on, anchor_day)
select public._2b_sub(n), public._2b_farm(n), 'complete', 'monthly', 'active', 6, 0,
       current_date - 27, current_date + v.days - 1, current_date + v.days, extract(day from current_date - 27)::int
  from generate_series(1, 7) n,
       (select coalesce(renewal_notice_days_monthly, 3) as days from public.billing_settings where singleton) v;

-- A card that is charged by itself, except on farm 2 (no card) and farm 5 (a card that is not the account's own one).
insert into public.billing_payment_methods (id, farm_id, authorization_code, authorization_email, card_brand, last4, reusable, status, is_default)
select ('2b700000-0000-4000-8000-00000000000' || n)::uuid, public._2b_farm(n), 'AUTH_2b' || n, '2b.' || n || '@example.test', 'visa', '4081', true, 'active', true
  from generate_series(1, 7) n where n <> 2;
update public.billing_subscriptions
   set default_payment_method_id = ('2b700000-0000-4000-8000-00000000000' || right(id::text, 1))::uuid
 where id in (select public._2b_sub(n) from generate_series(1, 7) n where n not in (2, 5));

-- 4: a smaller plan and fewer spaces, booked for this renewal.
update public.billing_subscriptions
   set pending_plan = 'essential', pending_billing_period = 'monthly', pending_plan_on = next_billing_on, pending_plan_set_at = now(),
       asset_quota = 9, pending_quota = 7, pending_quota_on = next_billing_on, pending_quota_set_at = now()
 where id = public._2b_sub(4);

-- 5: a discount, a referral reward, two storage blocks going down to one, a block that was added since the last bill,
-- support equipment beyond the plan's own, and credit on the account.
update public.billing_subscriptions
   set discount_percent_bps = 2000, equipment_extra_quota = 2, storage_blocks = 2, pending_storage_blocks = 1, pending_storage_blocks_on = next_billing_on
 where id = public._2b_sub(5);
insert into public.referral_codes (code, farm_id) values ('2b-farm-5', public._2b_farm(5));
insert into public.referrals (id, code, referrer_farm_id, referred_farm_id, status, rewarded_at) values
  ('2b800000-0000-4000-8000-000000000001', '2b-farm-5', public._2b_farm(5), public._2b_farm(8), 'rewarded', now());
insert into public.referral_credits (referral_id, farm_id, percent_bps) values ('2b800000-0000-4000-8000-000000000001', public._2b_farm(5), 1000);
insert into public.storage_charges (farm_id, subscription_id, kind, blocks, unit_incl_cents, period_start, period_end, days_charged, days_in_period, amount_incl_cents, note)
values (public._2b_farm(5), public._2b_sub(5), 'auto_block', 1, 4900, current_date - 5, current_date + 2, 8, 30, 1307, 'added when it was full');
insert into public.machines (farm_id, name, type, profile, public_token)
select public._2b_farm(5), 'Pump ' || n, 'pump_generator', 'equipment', gen_random_uuid() from generate_series(1, 17) n;
insert into public.billing_account_credits (farm_id, subscription_id, entry, source, amount_cents) values
  (public._2b_farm(5), public._2b_sub(5), 'granted', 'plan_change', 12345),
  -- 6: credit that covers the whole bill.
  (public._2b_farm(6), public._2b_sub(6), 'granted', 'plan_change', 900000);

-- 7: a Done-For-You agreement that starts with this renewal, in place of the plan change booked before it.
do $$
declare v_quote uuid;
begin
  update public.billing_subscriptions
     set pending_plan = 'essential', pending_billing_period = 'monthly', pending_plan_on = next_billing_on, pending_plan_set_at = now()
   where id = public._2b_sub(7);
  v_quote := public.dfy_offer('2b100000-0000-4000-8000-000000000009', public._2b_farm(7), '2b900000-0000-4000-8000-000000000001',
    '2B-1', 'monthly', 21000, 8, 2, 4000, 10, 3, 'Plan maintenance', '4 hours a month', 'Monthly review', 'Fleet coordinator', 'Site visits',
    null, null, 12, app.billing_today(), app.billing_today() + 14);
  perform public.dfy_accept('2b100000-0000-4000-8000-000000000007', v_quote, (select recurring_incl_cents from public.done_for_you_quotes where id = v_quote));
  -- Accepting may clear what was booked; the agreement must win either way.
  update public.billing_subscriptions
     set pending_plan = 'essential', pending_billing_period = 'monthly', pending_plan_on = next_billing_on, pending_plan_set_at = now()
   where id = public._2b_sub(7);
end $$;

-- == Three days ahead ==================================================================================================
select app.enqueue_billing_renewal_notices();
select app.enqueue_billing_renewal_notices();

do $$
declare v_terms integer := (select coalesce(payment_terms_days, 0) from public.billing_settings where singleton);
begin
  perform public._2b_assert(public._2b_said(3) is null, 'a business that is never charged was warned about a charge');
  perform public._2b_assert(public._2b_said(6) is null, 'a bill that credit covers was announced');
  perform public._2b_assert((select count(*) from public.notifications n join public.users u on u.id = n.user_id
                              where n.template = 'billing_renewal_due' and n.farm_id = public._2b_farm(1)) = 1, 'once, although the run came by twice');
  perform public._2b_assert(not exists (select 1 from public.notifications where template = 'billing_renewal_due'
                              and user_id = '2b100000-0000-4000-8000-000000000008'), 'a manager was told about a page they may not open');

  perform public._2b_assert((public._2b_said(1)->>'by_card')::boolean, 'the card on file is charged by itself');
  perform public._2b_assert(not (public._2b_said(2)->>'by_card')::boolean, 'without a card somebody has to pay');
  perform public._2b_assert(not (public._2b_said(5)->>'by_card')::boolean, 'a card that is not the account''s own is not charged by itself');
  perform public._2b_assert((public._2b_said(1)->>'pay_on')::date = (public._2b_said(1)->>'due_on')::date + v_terms, 'the day the money moves is the day the bill is due');

  perform public._2b_assert(public._2b_said(4)->>'plan' = 'essential' and (public._2b_said(4)->>'units')::int = 7, 'the booked plan and spaces: ' || public._2b_said(4)::text);
  perform public._2b_assert(public._2b_said(7)->>'plan' = 'done_for_you' and (public._2b_said(7)->>'units')::int = 10, 'the agreement: ' || public._2b_said(7)::text);
  perform public._2b_assert((public._2b_said(5)->>'storage_cents')::bigint > 1307, 'the storage is in it: ' || public._2b_said(5)::text);
end $$;

-- == The renewal comes round, and the nightly run does its work ========================================================
update public.billing_subscriptions
   set current_period_end = current_date - 1, next_billing_on = current_date,
       pending_plan_on = case when pending_plan is null then null else current_date end,
       pending_quota_on = case when pending_quota is null then null else current_date end,
       pending_storage_blocks_on = case when pending_storage_blocks is null then null else current_date end
 where id in (select public._2b_sub(n) from generate_series(1, 7) n);
select app.apply_pending_plan_changes();
select app.dfy_apply_due();
select app.generate_billing_invoices(public._2b_sub(n)) from generate_series(1, 7) n;

do $$
declare
  n integer;
  inv public.billing_invoices%rowtype;
begin
  foreach n in array array[1, 2, 4, 5, 7] loop
    select * into inv from public.billing_invoices where subscription_id = public._2b_sub(n) and deleted_at is null order by created_at desc limit 1;
    perform public._2b_assert(inv.id is not null and inv.status = 'open', 'farm ' || n || ' got its bill');
    perform public._2b_assert((public._2b_said(n)->>'amount_cents')::bigint = inv.total_incl_cents - inv.amount_paid_cents,
      format('farm %s was told %s and must pay %s (total %s, credit %s)', n, public._2b_said(n)->>'amount_cents',
             inv.total_incl_cents - inv.amount_paid_cents, inv.total_incl_cents, inv.amount_paid_cents));
    perform public._2b_assert(public._2b_said(n)->>'plan' = inv.plan::text, 'farm ' || n || ' is billed on the plan it was told');
    perform public._2b_assert((public._2b_said(n)->>'pay_on')::date - (public._2b_said(n)->>'due_on')::date = inv.due_on - inv.issued_on, 'farm ' || n || ': the days to pay');
  end loop;
  select * into inv from public.billing_invoices where subscription_id = public._2b_sub(5) and deleted_at is null order by created_at desc limit 1;
  perform public._2b_assert(inv.discount_cents > 0 and inv.referral_discount_cents > 0 and inv.storage_incl_cents > 1307 and inv.equipment_count = 2 and inv.amount_paid_cents = 12345,
    'farm 5 really has a discount, a reward, storage, equipment and credit on its bill');
  select * into inv from public.billing_invoices where subscription_id = public._2b_sub(6) and deleted_at is null order by created_at desc limit 1;
  perform public._2b_assert(inv.status = 'paid', 'the bill nobody was warned about was paid by the credit');
  perform public._2b_assert(not exists (select 1 from public.billing_invoices where farm_id = public._2b_farm(3)), 'the business that is never charged got no bill');
end $$;

rollback;
\echo 'renewal notice: ok'
