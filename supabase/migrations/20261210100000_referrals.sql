-- Referrals: every customer has a personal link; a business that signs up through it and pays
-- earns the referrer 10% off a bill (9 December 2026).
--
-- The founder's decision: a link "exactly the same way" as Rapid Rise AI's referral programme
-- (a personal /r/<code> link that remembers who sent the visitor), so that any customer can refer
-- another business and save 10% on their next bill. The defaults he was told and may change:
--   * every business has one link: a farm or company (its billing root, where bills are raised)
--     or a partner business; owners and managers of a farm, and a partner's people, see it;
--   * a visitor through the link is remembered for 90 days (the fw_ref cookie, set by /r/<code>);
--     if they sign up, the new business is recorded as referred by that link;
--   * the reward is earned when the referred business PAYS ITS FIRST BILL (any first payment of
--     theirs), not on sign-up, so empty sign-ups earn nothing;
--   * each such referral is one credit: 10% off one regular (period) bill of the referrer,
--     taken off the plan price after any standing discount (a founding deal), never off AI use or
--     storage, shown as its own "Referral reward" amount; credits are used one per bill, oldest
--     first; a bill that is voided or deleted gives its credit back;
--   * a referral from or to a test account, or of a business to itself (the same billing root,
--     or a new business whose owner already belongs to the referrer), is recorded as void;
--   * a partner business is not billed yet: its credits are kept (workshop_id) until it is.
--
-- Where the reward is applied: app.billing_derive_invoice_totals, the one place every invoice's
-- total is worked out (20260920150000's reasoning: three generators, one trigger), so a regular
-- bill cannot exist without its credit. A draft claims one credit (referral_credits.invoice_id),
-- recomputing keeps the same one; once issued the amount is frozen with the rest of the snapshot
-- (app.billing_freeze_invoice). The customer-facing reads never touch a billing table: the
-- refer page and the billing page read referral_credits under their own policies.

-- == The link ===================================================================
create table public.referral_codes (
  code          text primary key check (code ~ '^[a-z0-9][a-z0-9-]{3,39}$'),
  farm_id       uuid unique references public.farms(id),
  workshop_id   uuid unique references public.workshops(id),
  clicks        integer not null default 0,
  last_click_at timestamptz,
  created_at    timestamptz not null default now(),
  constraint referral_codes_one_business check ((farm_id is null) <> (workshop_id is null))
);
comment on table public.referral_codes is
  'One personal referral link per business (a farm''s billing root, or a partner), and how often it was opened (20261210100000).';

create type public.referral_status as enum ('signed_up', 'rewarded', 'void');

-- == Who came through it ========================================================
create table public.referrals (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null references public.referral_codes(code),
  referrer_farm_id     uuid references public.farms(id),
  referrer_workshop_id uuid references public.workshops(id),
  referred_farm_id     uuid not null unique references public.farms(id),
  status               public.referral_status not null default 'signed_up',
  void_reason          text,
  signed_up_at         timestamptz not null default now(),
  rewarded_at          timestamptz,
  is_test              boolean not null default false,
  constraint referrals_one_referrer check ((referrer_farm_id is null) <> (referrer_workshop_id is null))
);
comment on table public.referrals is
  'A business that signed up through a referral link: signed up, rewarded (it paid), or void (20261210100000).';

-- == What it earned =============================================================
create table public.referral_credits (
  id            uuid primary key default gen_random_uuid(),
  referral_id   uuid not null unique references public.referrals(id),
  farm_id       uuid references public.farms(id),
  workshop_id   uuid references public.workshops(id),
  percent_bps   integer not null default 1000 check (percent_bps between 1 and 10000),
  -- Deferred: a draft invoice claims its credit in the trigger that runs BEFORE its own insert.
  invoice_id    uuid references public.billing_invoices(id) on delete set null deferrable initially deferred,
  applied_cents bigint check (applied_cents is null or applied_cents >= 0),
  created_at    timestamptz not null default now(),
  constraint referral_credits_one_business check ((farm_id is null) <> (workshop_id is null))
);
create index referral_credits_open_idx on public.referral_credits (farm_id, created_at) where invoice_id is null;
create index referral_credits_invoice_idx on public.referral_credits (invoice_id);
comment on table public.referral_credits is
  'A referral reward: percent off one regular bill of the referrer; invoice_id is the bill it went to (20261210100000).';

alter table public.billing_invoices
  add column if not exists referral_discount_cents bigint not null default 0
    check (referral_discount_cents >= 0);
comment on column public.billing_invoices.referral_discount_cents is
  'What a referral reward took off this bill, VAT-inclusive; frozen with the snapshot (20261210100000).';

-- == Who reads what =============================================================
alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;
alter table public.referral_credits enable row level security;
revoke all on public.referral_codes, public.referrals, public.referral_credits from public, anon, authenticated;
grant select on public.referral_codes, public.referrals, public.referral_credits to authenticated;
grant all on public.referral_codes, public.referrals, public.referral_credits to service_role;

-- A farm's owners and managers, a partner's people, and Rapid Rise. The referred business's name
-- is not here: a referrer sees that someone signed up and whether they paid, not who.
create policy referral_codes_sel on public.referral_codes for select to authenticated using (
  app.is_rr_admin()
  or (farm_id is not null and app.effective_farm_role((select auth.uid()), farm_id) in ('owner', 'manager'))
  or (workshop_id is not null and workshop_id = app.user_workshop_id()));
create policy referrals_sel on public.referrals for select to authenticated using (
  app.is_rr_admin()
  or (referrer_farm_id is not null and app.effective_farm_role((select auth.uid()), referrer_farm_id) in ('owner', 'manager'))
  or (referrer_workshop_id is not null and referrer_workshop_id = app.user_workshop_id()));
create policy referral_credits_sel on public.referral_credits for select to authenticated using (
  app.is_rr_admin()
  or (farm_id is not null and app.effective_farm_role((select auth.uid()), farm_id) in ('owner', 'manager'))
  or (workshop_id is not null and workshop_id = app.user_workshop_id()));

-- Fenced like every farm-and-workshop table, and open to a stopped business like billing itself
-- (a link and a reward are the business's own, not its fleet's records).
drop trigger if exists referral_codes_test_fence on public.referral_codes;
create trigger referral_codes_test_fence before insert or update on public.referral_codes
  for each row execute function app.fence_farm_workshop();
drop trigger if exists referral_credits_test_fence on public.referral_credits;
create trigger referral_credits_test_fence before insert or update on public.referral_credits
  for each row execute function app.fence_farm_workshop();
insert into app.pay_gate_rules (table_name, rule, reason) values
  ('referral_codes', 'open', 'a business''s own referral link, readable while it is stopped, as its bills are'),
  ('referral_credits', 'open', 'a business''s own referral rewards, readable while it is stopped, as its bills are')
on conflict (table_name) do update set rule = excluded.rule, reason = excluded.reason;
select app.pay_gate_apply('referral_codes');
select app.pay_gate_apply('referral_credits');

-- == Making a link ==============================================================
create or replace function app.referral_slug(p_name text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(nullif(left(trim(both '-' from regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g')), 20), ''), 'fleet');
$$;
revoke all on function app.referral_slug(text) from public, anon, authenticated;

-- The caller's business's link, made the first time it is asked for. A farm's owner or manager
-- gets the link of the farm's billing root (where its bills are raised); a partner's people get
-- the partner's. Nobody else has one.
create or replace function public.my_referral_link(p_farm uuid default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user public.users%rowtype; v_farm uuid; v_shop uuid; v_name text; v_code text; v_try integer := 0;
begin
  select * into v_user from public.users where id = auth.uid() and active and deleted_at is null;
  if not found then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if v_user.role = 'workshop' then
    v_shop := v_user.workshop_id;
    if v_shop is null then raise exception 'referral-not-allowed' using errcode = '42501'; end if;
    select coalesce(nullif(w.trading_name, ''), w.name) into v_name from public.workshops w where w.id = v_shop;
    select c.code into v_code from public.referral_codes c where c.workshop_id = v_shop;
  else
    v_farm := coalesce(p_farm, v_user.farm_id);
    if v_farm is null or coalesce(app.effective_farm_role(auth.uid(), v_farm)::text, '') not in ('owner', 'manager') then
      raise exception 'referral-not-allowed' using errcode = '42501';
    end if;
    v_farm := app.billing_root(v_farm);
    select f.name into v_name from public.farms f where f.id = v_farm;
    select c.code into v_code from public.referral_codes c where c.farm_id = v_farm;
  end if;
  if v_code is not null then return v_code; end if;
  loop
    v_try := v_try + 1;
    v_code := app.referral_slug(v_name) || '-' || substr(md5(gen_random_uuid()::text), 1, 4);
    begin
      insert into public.referral_codes (code, farm_id, workshop_id) values (v_code, v_farm, v_shop);
      return v_code;
    exception when unique_violation then
      -- A second tap made it meanwhile, or the code is taken: take theirs, or try another.
      select c.code into v_code from public.referral_codes c
       where (v_farm is not null and c.farm_id = v_farm) or (v_shop is not null and c.workshop_id = v_shop);
      if v_code is not null then return v_code; end if;
      if v_try >= 6 then raise; end if;
    end;
  end loop;
end $$;
revoke execute on function public.my_referral_link(uuid) from public, anon;
grant execute on function public.my_referral_link(uuid) to authenticated;
comment on function public.my_referral_link(uuid) is
  'The caller''s business''s personal referral link code, made on first ask (20261210100000).';

-- == Someone opens a link (the /r/<code> route, service role) ====================
create or replace function public.referral_open(p_code text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_farm uuid; v_shop uuid;
begin
  update public.referral_codes set clicks = clicks + 1, last_click_at = now()
   where code = lower(btrim(coalesce(p_code, '')))
  returning farm_id, workshop_id into v_farm, v_shop;
  if not found then return null; end if;
  return coalesce((select f.name from public.farms f where f.id = v_farm),
                  (select coalesce(nullif(w.trading_name, ''), w.name) from public.workshops w where w.id = v_shop));
end $$;
revoke execute on function public.referral_open(text) from public, anon, authenticated;
grant execute on function public.referral_open(text) to service_role;
comment on function public.referral_open(text) is
  'Counts a visit through a referral link and names the business it belongs to; service role only (20261210100000).';

-- == A business signs up through it (the sign-up, service role) ==================
create or replace function public.record_referral(p_code text, p_farm uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_c public.referral_codes%rowtype; v_void text; v_test boolean;
begin
  select * into v_c from public.referral_codes where code = lower(btrim(coalesce(p_code, '')));
  if not found or p_farm is null then return; end if;
  if exists (select 1 from public.referrals r where r.referred_farm_id = p_farm) then return; end if;
  if v_c.farm_id is not null then
    if app.billing_root(p_farm) = v_c.farm_id then
      v_void := 'the same business';
    elsif exists (
      select 1 from public.users u
       where u.farm_id = p_farm and u.role = 'owner'
         and (exists (select 1 from public.user_farm_memberships m
                       where m.user_id = u.id and m.farm_id = v_c.farm_id and m.active and m.deleted_at is null)
              or exists (select 1 from public.users x where x.id = u.id and x.farm_id = v_c.farm_id))) then
      v_void := 'the new business''s owner already belongs to the referrer';
    end if;
  end if;
  v_test := coalesce((select f.is_test from public.farms f where f.id = p_farm), false)
         or coalesce((select f.is_test from public.farms f where f.id = v_c.farm_id), false)
         or coalesce((select w.is_test from public.workshops w where w.id = v_c.workshop_id), false);
  if v_test and v_void is null then v_void := 'a test account'; end if;
  insert into public.referrals (code, referrer_farm_id, referrer_workshop_id, referred_farm_id, status, void_reason, is_test)
  values (v_c.code, v_c.farm_id, v_c.workshop_id, p_farm,
          case when v_void is null then 'signed_up' else 'void' end::public.referral_status, v_void, v_test);
end $$;
revoke execute on function public.record_referral(text, uuid) from public, anon, authenticated;
grant execute on function public.record_referral(text, uuid) to service_role;
comment on function public.record_referral(text, uuid) is
  'Records that a new business signed up through a referral link (void for test or self referrals); service role only (20261210100000).';

-- == The referred business pays: the referrer earns a credit ======================
create or replace function app.referral_reward_on_payment() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_r public.referrals%rowtype;
begin
  if new.amount_incl_cents <= 0 or new.deleted_at is not null then return null; end if;
  select * into v_r from public.referrals r
   where r.referred_farm_id in (new.farm_id, app.billing_root(new.farm_id)) and r.status = 'signed_up'
   for update;
  if not found then return null; end if;
  update public.referrals set status = 'rewarded', rewarded_at = now() where id = v_r.id;
  insert into public.referral_credits (referral_id, farm_id, workshop_id)
  values (v_r.id, v_r.referrer_farm_id, v_r.referrer_workshop_id)
  on conflict (referral_id) do nothing;
  return null;
end $$;
revoke all on function app.referral_reward_on_payment() from public, anon, authenticated, service_role;
drop trigger if exists billing_payments_zz_referral_reward on public.billing_payments;
create trigger billing_payments_zz_referral_reward after insert on public.billing_payments
  for each row execute function app.referral_reward_on_payment();

-- == A voided bill gives its credit back (a deleted draft does by the foreign key) ==
create or replace function app.referral_release_credit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.referral_credits set invoice_id = null, applied_cents = null where invoice_id = new.id;
  return null;
end $$;
revoke all on function app.referral_release_credit() from public, anon, authenticated, service_role;
drop trigger if exists billing_invoices_zz_referral_release on public.billing_invoices;
create trigger billing_invoices_zz_referral_release after update of status on public.billing_invoices
  for each row when (new.status = 'void' and old.status is distinct from 'void')
  execute function app.referral_release_credit();

-- == The reward on the bill: the one place totals are worked out ==================
-- 20261118120100's function, with the referral credit after the standing discount.
create or replace function app.billing_derive_invoice_totals() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gross bigint;
  v_discount bigint;
  v_credit uuid;
  v_bps integer;
  v_referral bigint := 0;
begin
  v_gross := new.unit_price_incl_cents * new.asset_count * new.months_charged
             + coalesce(new.equipment_unit_incl_cents, 0) * coalesce(new.equipment_count, 0);

  -- A service invoice (20261029110000) and a change invoice (20261115110000) are the sum of
  -- their lines. A change was priced and accepted as one amount: no discount, no AI use.
  if new.kind in ('service', 'change') then
    new.discount_cents := 0;
    new.referral_discount_cents := 0;
    new.ai_usage_ex_vat_cents := 0;
    new.ai_usage_incl_cents := 0;
    new.storage_incl_cents := 0;
    new.total_incl_cents := coalesce(
      (select sum(l.line_total_incl_cents) from public.billing_invoice_lines l where l.invoice_id = new.id), 0);
    new.subtotal_ex_vat_cents := app.ex_vat_cents(new.total_incl_cents, new.vat_rate_bps);
    new.vat_cents := new.total_incl_cents - new.subtotal_ex_vat_cents;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'INSERT' or new.status = 'draft' then
    v_discount := coalesce(
      app.billing_discount_cents(new.subscription_id, v_gross, new.period_start), 0);
    new.discount_cents := least(v_discount, v_gross);
    if new.discount_cents > 0 and new.discount_label is null then
      new.discount_label := (
        select coalesce(s.discount_label, s.discount_code)
          from public.billing_subscriptions s where s.id = new.subscription_id);
    end if;
    -- A referral reward (20261210100000): one credit per regular bill, the one this bill
    -- already holds or else the oldest free one, as a share of the plan after the standing
    -- discount. Never on a proration, slots, AI-only or other bill.
    if new.kind = 'period' then
      select c.id, c.percent_bps into v_credit, v_bps
        from public.referral_credits c
       where c.farm_id = new.farm_id and (c.invoice_id is null or c.invoice_id = new.id)
       order by (c.invoice_id is not distinct from new.id) desc, c.created_at, c.id
       limit 1
       for update;
      if v_credit is not null then
        v_referral := round((v_gross - new.discount_cents)::numeric * v_bps / 10000)::bigint;
        update public.referral_credits set invoice_id = new.id, applied_cents = v_referral where id = v_credit;
      end if;
    end if;
    new.referral_discount_cents := greatest(least(v_referral, v_gross - new.discount_cents), 0);
  else
    new.discount_cents := least(coalesce(new.discount_cents, 0), v_gross);
    new.referral_discount_cents := greatest(least(coalesce(new.referral_discount_cents, 0), v_gross - new.discount_cents), 0);
  end if;

  new.ai_usage_ex_vat_cents := coalesce(new.ai_usage_ex_vat_cents, 0);
  new.ai_usage_incl_cents   := new.ai_usage_ex_vat_cents
    + round(new.ai_usage_ex_vat_cents::numeric * coalesce(new.vat_rate_bps, 0) / 10000)::bigint;
  -- Storage blocks (20261118120100): a price including VAT like the plan's, never discounted.
  new.storage_incl_cents    := coalesce(new.storage_incl_cents, 0);

  new.total_incl_cents      := v_gross - new.discount_cents - new.referral_discount_cents
                               + new.ai_usage_incl_cents + new.storage_incl_cents;
  new.subtotal_ex_vat_cents := app.ex_vat_cents(new.total_incl_cents, new.vat_rate_bps);
  new.vat_cents             := new.total_incl_cents - new.subtotal_ex_vat_cents;
  new.updated_at            := now();
  return new;
end $$;
revoke execute on function app.billing_derive_invoice_totals() from public, anon, authenticated;

-- == Frozen with the rest of an issued bill =======================================
do $$ declare definition text; begin
  definition := pg_get_functiondef('app.billing_freeze_invoice()'::regprocedure);
  if position('or new.total_incl_cents      is distinct from old.total_incl_cents' in definition) = 0 then
    raise exception 'billing_freeze_invoice changed shape; edit this migration';
  end if;
  execute replace(definition,
    'or new.total_incl_cents      is distinct from old.total_incl_cents',
    'or new.total_incl_cents      is distinct from old.total_incl_cents
     or new.referral_discount_cents is distinct from old.referral_discount_cents');
end $$;
comment on function app.billing_freeze_invoice() is
  'An issued invoice''s snapshot cannot change; the referral reward is part of it since 20261210100000.';
