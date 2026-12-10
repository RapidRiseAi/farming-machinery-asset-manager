-- Referrals (20261210100000). Prefix d5 (farms/users) and d6 (billing). Every check is scoped to
-- this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;
-- A regular monthly bill of R1 000,00 (no VAT), as a draft.
create or replace function pg_temp.draft_bill(p_farm uuid, p_sub uuid, p_ref text, p_day date, p_kind text default 'period')
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.billing_invoices (farm_id, subscription_id, invoice_ref, status, kind, period_start, period_end,
    issued_on, due_on, plan, billing_period, asset_count, unit_price_incl_cents, months_charged, price_version_label, vat_rate_bps)
  values (p_farm, p_sub, p_ref, 'draft', p_kind, p_day, p_day + 29, p_day, p_day, 'complete', 'monthly', 10, 10000, 1,
          'launch-2026-11-eq', 0)
  returning id into v;
  return v;
end $$;

-- == Fixtures =================================================================================
--   D1 the referrer (a founding deal of 20%), D2 referred and pays, D3 referred by the partner,
--   D4 a test business, D5 signed up by D1's own manager, D6 referred and never pays.
insert into public.farms (id, name, plan, status, billing_period, is_test) values
  ('d5000000-0000-4000-8000-000000000001', 'D5 Referrer farm', 'complete', 'active', 'monthly', false),
  ('d5000000-0000-4000-8000-000000000002', 'D5 New farm',      'complete', 'active', 'monthly', false),
  ('d5000000-0000-4000-8000-000000000003', 'D5 Partner''s find', 'complete', 'active', 'monthly', false),
  ('d5000000-0000-4000-8000-000000000004', 'D5 Test farm',     'complete', 'active', 'monthly', true),
  ('d5000000-0000-4000-8000-000000000005', 'D5 Own manager''s', 'complete', 'active', 'monthly', false),
  ('d5000000-0000-4000-8000-000000000006', 'D5 Never pays',    'complete', 'active', 'monthly', false);
insert into public.workshops (id, name) values ('d5200000-0000-4000-8000-000000000001', 'D5 Partner');
insert into auth.users (id, email) select ('d5100000-0000-4000-8000-00000000000' || n)::uuid, 'd5.p' || n || '@example.test' from generate_series(1, 9) n;
insert into public.users (id, farm_id, workshop_id, role, name, is_test) values
  ('d5100000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', null, 'owner',    'D5 Owner',   false),
  ('d5100000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000001', null, 'manager',  'D5 Manager', false),
  ('d5100000-0000-4000-8000-000000000003', 'd5000000-0000-4000-8000-000000000001', null, 'operator', 'D5 Driver',  false),
  ('d5100000-0000-4000-8000-000000000004', null, 'd5200000-0000-4000-8000-000000000001', 'workshop', 'D5 Partner person', false),
  ('d5100000-0000-4000-8000-000000000005', 'd5000000-0000-4000-8000-000000000002', null, 'owner',    'D5 New owner', false),
  ('d5100000-0000-4000-8000-000000000006', 'd5000000-0000-4000-8000-000000000004', null, 'owner',    'D5 Tester',  true),
  ('d5100000-0000-4000-8000-000000000007', 'd5000000-0000-4000-8000-000000000005', null, 'owner',    'D5 Manager again', false),
  ('d5100000-0000-4000-8000-000000000008', 'd5000000-0000-4000-8000-000000000003', null, 'owner',    'D5 Found owner', false),
  ('d5100000-0000-4000-8000-000000000009', 'd5000000-0000-4000-8000-000000000006', null, 'owner',    'D5 Never owner', false);
-- D5's owner already works on D1.
insert into public.user_farm_memberships (user_id, farm_id, role) values
  ('d5100000-0000-4000-8000-000000000007', 'd5000000-0000-4000-8000-000000000001', 'manager');
insert into public.billing_subscriptions (id, farm_id, plan, billing_period, status, asset_quota, discount_percent_bps, discount_label)
values ('d6000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'complete', 'monthly', 'active', 10, 2000, 'Founding farm');

create temp table d5_codes (who text, code text);
grant all on d5_codes to authenticated;

-- (a) Who gets a link: an owner and a manager (the same one), a partner; not a driver.
set local role authenticated;
select pg_temp.as_user('d5100000-0000-4000-8000-000000000001');
insert into d5_codes select 'farm', public.my_referral_link();
select pg_temp.as_user('d5100000-0000-4000-8000-000000000002');
insert into d5_codes select 'farm again', public.my_referral_link();
select pg_temp.as_user('d5100000-0000-4000-8000-000000000004');
insert into d5_codes select 'partner', public.my_referral_link();
select pg_temp.as_user('d5100000-0000-4000-8000-000000000003');
do $$ declare ok boolean := false; begin
  begin perform public.my_referral_link(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'D5 FAIL: a driver got a referral link'; end if;
end $$;
reset role;
do $$ begin
  if (select count(distinct code) from d5_codes where who like 'farm%') <> 1 then
    raise exception 'D5 FAIL: the owner and the manager got different links for one farm';
  end if;
  if (select code from d5_codes where who = 'farm') !~ '^d5-referrer-farm-[a-z0-9]{4}$' then
    raise exception 'D5 FAIL: the link does not read as the business: %', (select code from d5_codes where who = 'farm');
  end if;
end $$;

-- (b) Opening a link counts and names the business; a made-up code names nobody.
do $$ begin
  if public.referral_open((select code from d5_codes where who = 'farm')) <> 'D5 Referrer farm' then
    raise exception 'D5 FAIL: opening the link did not name the business';
  end if;
  if public.referral_open('no-such-code') is not null then raise exception 'D5 FAIL: a made-up code named someone'; end if;
  if (select clicks from public.referral_codes where code = (select code from d5_codes where who = 'farm')) <> 1 then
    raise exception 'D5 FAIL: the visit was not counted';
  end if;
end $$;

-- (c) Sign-ups through the links: counted, or void for a test account or the referrer's own.
select public.record_referral((select code from d5_codes where who = 'farm'), 'd5000000-0000-4000-8000-000000000002');
select public.record_referral((select code from d5_codes where who = 'partner'), 'd5000000-0000-4000-8000-000000000003');
select public.record_referral((select code from d5_codes where who = 'farm'), 'd5000000-0000-4000-8000-000000000004');
select public.record_referral((select code from d5_codes where who = 'farm'), 'd5000000-0000-4000-8000-000000000005');
select public.record_referral((select code from d5_codes where who = 'farm'), 'd5000000-0000-4000-8000-000000000006');
select public.record_referral((select code from d5_codes where who = 'farm'), 'd5000000-0000-4000-8000-000000000001');
-- Recording again changes nothing.
select public.record_referral((select code from d5_codes where who = 'partner'), 'd5000000-0000-4000-8000-000000000002');
do $$ begin
  if (select string_agg(f.name || '=' || r.status, ', ' order by f.name) from public.referrals r join public.farms f on f.id = r.referred_farm_id
       where f.name like 'D5 %')
     is distinct from 'D5 Never pays=signed_up, D5 New farm=signed_up, D5 Own manager''s=void, D5 Partner''s find=signed_up, D5 Referrer farm=void, D5 Test farm=void' then
    raise exception 'D5 FAIL: referrals recorded wrong: %', (select string_agg(f.name || '=' || r.status, ', ' order by f.name)
      from public.referrals r join public.farms f on f.id = r.referred_farm_id where f.name like 'D5 %');
  end if;
  -- A business through its own link is recorded, as void, with why.
  if (select void_reason from public.referrals where referred_farm_id = 'd5000000-0000-4000-8000-000000000001') <> 'the same business' then
    raise exception 'D5 FAIL: a business referring itself was not recorded as void';
  end if;
end $$;

-- (d) Paying the first bill earns the referrer one credit; paying again earns nothing more; a
-- business that never pays earns nothing.
insert into public.billing_payments (farm_id, amount_incl_cents, provider, note) values
  ('d5000000-0000-4000-8000-000000000002', 50000, 'manual', 'D5 first payment'),
  ('d5000000-0000-4000-8000-000000000002', 50000, 'manual', 'D5 second payment'),
  ('d5000000-0000-4000-8000-000000000003', 50000, 'manual', 'D5 partner''s find pays'),
  ('d5000000-0000-4000-8000-000000000004', 50000, 'manual', 'D5 test farm pays');
do $$ begin
  if (select count(*) from public.referral_credits where farm_id = 'd5000000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'D5 FAIL: the farm earned % credits (1)', (select count(*) from public.referral_credits where farm_id = 'd5000000-0000-4000-8000-000000000001');
  end if;
  if (select count(*) from public.referral_credits where workshop_id = 'd5200000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'D5 FAIL: the partner''s credit was not kept';
  end if;
  if (select status from public.referrals where referred_farm_id = 'd5000000-0000-4000-8000-000000000006') <> 'signed_up' then
    raise exception 'D5 FAIL: a business that never paid was rewarded';
  end if;
end $$;

-- (e) The next regular bill: R1 000 less the founding 20% (R200) is R800; 10% of that is R80.
do $$ declare v uuid; r record; begin
  v := pg_temp.draft_bill('d5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'D6-0001', current_date);
  select * into r from public.billing_invoices where id = v;
  if r.discount_cents <> 20000 or r.referral_discount_cents <> 8000 or r.total_incl_cents <> 72000 then
    raise exception 'D5 FAIL: the bill reads discount %, referral %, total % (20000, 8000, 72000)', r.discount_cents, r.referral_discount_cents, r.total_incl_cents;
  end if;
  -- Recomputing the draft keeps its one credit.
  update public.billing_invoices set asset_count = 10 where id = v;
  if (select referral_discount_cents from public.billing_invoices where id = v) <> 8000
     or (select count(*) from public.referral_credits where invoice_id = v) <> 1 then
    raise exception 'D5 FAIL: recomputing the draft lost or doubled its credit';
  end if;
  -- A second bill finds no credit left.
  perform pg_temp.draft_bill('d5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'D6-0002', current_date + 30);
  if (select referral_discount_cents from public.billing_invoices where invoice_ref = 'D6-0002') <> 0 then
    raise exception 'D5 FAIL: one credit took 10%% off two bills';
  end if;
  -- A proration bill never takes one.
  delete from public.billing_invoices where invoice_ref = 'D6-0002';
  -- Issued, it is frozen.
  update public.billing_invoices set status = 'open' where id = v;
  begin
    update public.billing_invoices set referral_discount_cents = 0 where id = v;
    raise exception 'D5 FAIL: an issued bill''s referral reward was changed';
  exception when check_violation then null;
  end;
  -- Voided, its credit comes back for the next one.
  update public.billing_invoices set status = 'void' where id = v;
  if exists (select 1 from public.referral_credits where invoice_id = v) then raise exception 'D5 FAIL: a voided bill kept its credit'; end if;
  v := pg_temp.draft_bill('d5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'D6-0003', current_date + 60, 'proration');
  if (select referral_discount_cents from public.billing_invoices where id = v) <> 0 then
    raise exception 'D5 FAIL: a proration bill took the referral reward';
  end if;
  v := pg_temp.draft_bill('d5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'D6-0004', current_date + 60);
  if (select referral_discount_cents from public.billing_invoices where id = v) <> 8000 then
    raise exception 'D5 FAIL: the credit given back by the void did not reach the next bill';
  end if;
  -- A deleted draft gives it back too.
  delete from public.billing_invoices where id = v;
  if exists (select 1 from public.referral_credits where invoice_id is not null and farm_id = 'd5000000-0000-4000-8000-000000000001') then
    raise exception 'D5 FAIL: a deleted draft kept its credit';
  end if;
end $$;

-- (f) Who reads what: the referrer's owner sees the link, its referrals and its credit; the
-- referred business, a driver and another farm see none of it.
set local role authenticated;
select pg_temp.as_user('d5100000-0000-4000-8000-000000000001');
do $$ begin
  if (select count(*) from public.referrals where referrer_farm_id = 'd5000000-0000-4000-8000-000000000001') <> 5 then
    raise exception 'D5 FAIL: the owner does not see their five referrals';
  end if;
  if not exists (select 1 from public.referral_credits where farm_id = 'd5000000-0000-4000-8000-000000000001') then
    raise exception 'D5 FAIL: the owner does not see their credit';
  end if;
end $$;
select pg_temp.as_user('d5100000-0000-4000-8000-000000000005');
do $$ begin
  if exists (select 1 from public.referrals where referrer_farm_id = 'd5000000-0000-4000-8000-000000000001')
     or exists (select 1 from public.referral_codes where farm_id = 'd5000000-0000-4000-8000-000000000001') then
    raise exception 'D5 FAIL: the referred business read the referrer''s records';
  end if;
end $$;
select pg_temp.as_user('d5100000-0000-4000-8000-000000000003');
do $$ begin
  if exists (select 1 from public.referral_codes) or exists (select 1 from public.referral_credits) then
    raise exception 'D5 FAIL: a driver read the farm''s referral records';
  end if;
end $$;
reset role;

rollback;
\echo 'referrals: PASS'
