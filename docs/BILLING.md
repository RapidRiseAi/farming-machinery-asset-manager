# FleetWise SaaS billing

How farms pay Rapid Rise for FleetWise. Written for the person who has to understand this
at three in the morning, not for a feature list.

For the manual setup steps, see [`PAYSTACK_GO_LIVE.md`](PAYSTACK_GO_LIVE.md).

---

## 1. The scope boundary

This is **farms paying Rapid Rise for software**. One direction, one relationship.

It is **not** the money that moves between a farm and its contractors, workshops or
suppliers. That is `partner_documents` / `partner_payments` (F14, G1-G10), and FleetWise
deliberately does not sit in the middle of it, customers pay contractors by EFT outside
the product, and the dormant PayFast seam in `src/lib/payments/*` stays inert.

The two ledgers never meet:

- Every table here is prefixed `billing_`, so they cannot be confused in a query, a backup
  or a stack trace.
- No billing function references a partner table. Asserted in
  `supabase/tests/billing_subscription.sql` §(k) against `pg_proc.prosrc`, not by hoping.
- No Paystack transfer, split, subaccount or payout is used anywhere. FleetWise never
  routes money between third parties, which is a regulatory position as much as a
  technical one.

If a later reader finds themselves joining `billing_invoices` to `partner_documents`, the
design has gone wrong.

## 2. Where subscription state lives

**Here, in Postgres. Not at Paystack.**

Paystack moves money and nothing else: it holds no plan, no price, no period and no
entitlement. This is not preference. The amount changes with each farm's active vehicle
count, so a fixed provider-side "Plan" object would be wrong the moment a farmer sells a
tractor. We compute the amount, we raise the invoice, and we ask Paystack to charge a
stored card authorization for exactly that.

## 3. The two plans, read this twice

| Column | Meaning |
|---|---|
| `farms.plan` | The **EFFECTIVE** plan. What `app.has_entitlement` and every gated route resolve from. |
| `billing_subscriptions.plan` | The **COMMERCIAL** plan. What the farm actually bought and is billed for. |

They are normally identical. They diverge in exactly one situation: a farm that has not
paid past its grace period is downgraded by writing a lower value into `farms.plan`, while
`billing_subscriptions.plan` keeps the plan they bought and
`billing_subscriptions.plan_before_downgrade` records what `farms.plan` held.

Two things follow, and both matter:

- **The downgrade needed no new entitlement code at all.** Every gated surface, the SQL
  helper and the TS map keep working unchanged, because the thing they read is the thing
  that moved.
- **Nothing is ever deleted for non-payment.** The vehicles, job cards, invoices, fuel
  records and history are untouched; the gates close and reopen. One successful payment
  runs `app.billing_restore_after_payment` and puts `farms.plan` back exactly.

A later reader will be tempted to "simplify" by collapsing the two columns. Don't. That is
the same as losing the record of what the customer is owed on recovery, and it is asserted
against in §(l).

## 4. VAT, the position today

**Rapid Rise is not registered for VAT** (founder decision #8).

`billing_settings.vat_registered` is `false`, and a trigger
(`app.billing_force_vat_rate`) forces every invoice to a 0% rate with a null seller VAT
number. It overrules the caller, so a stale form, an import or a bug cannot issue VAT we
cannot legally collect. The UI shows no VAT line, and an invoice is correctly **not**
headed "Tax invoice", VAT Act s20(4) reserves that for a registered vendor.

The full machinery is built anyway. Registering later is a flag flip plus a VAT number,
and it **restates no historical invoice**: every invoice snapshots its own rate at issue,
and §(h2) asserts that flipping the flag leaves earlier invoices at 0%.

This deliberately mirrors the partner-side guard already proven in migration `0401`, so
this codebase has one idea about "an issuer who may not charge VAT", not two.

> The guard is not covered by the VAT *arithmetic* tests, which feed it a rate. It has its
> own section, §(h3), added after a mutation that disabled the guard survived the suite.

## 5. Prices

> **Superseded on 2026-11-14 (20261114090300), decision register of 12 November 2026.** The
> current generation is `launch-2026-11-eq`. Each row STATES its price for the whole billing
> period (`period_price_incl_cents`: R49 / R79 / R99 a month, R490 / R790 / R990 a year), its
> included support equipment (`equipment_included`: 2 / 5 / 15, once per customer subscription)
> and the price of an extra equipment space (`equipment_period_incl_cents`: R15 a month, R150 a
> year). The older columns stay filled and a check holds `per_vehicle_monthly_incl_cents x
> months_charged` equal to the stated price, so no quote path can disagree with the invoice;
> the invoice run prices from the stated price. Renewal = full spaces (at least five) x space
> price + max(0, equipment in use - included) x equipment price, raised by
> `app.billing_renewal_cents` and mirrored by `src/lib/billing/calculator.ts`. `launch-2026-11` is
> retired with its money intact; agreements without a price were pinned to it first, and an
> agreement on it or older has no equipment terms (adding equipment there is refused,
> `equipment-not-in-agreement`, until the customer moves to the current list). Still not VAT
> registered: 0%. What follows describes the November list and is kept for history.

`billing_price_versions` holds a **versioned** price list: one row per (version, plan,
billing period), priced per vehicle per month, **VAT-inclusive**, in integer cents.

**CURRENT: the November 2026 list** (founder decisions of 29 October 2026, published on
the website on 4 November 2026). Migration `20261104200000` retired the launch list and
seeded the `launch-2026-11` generation:

| Plan | Per vehicle / month | Annual (10 months) | Minimum (5 slots) |
|---|---|---|---|
| Essential | R49,00 | R490,00 | R245 a month, R2 450 a year |
| Professional | R79,00 | R790,00 | R395 a month, R3 950 a year |
| Complete | R99,00 | R990,00 | R495 a month, R4 950 a year |
| Done-For-You | quoted | quoted | custom per customer, no minimums since 17 Dec 2026 (usually from R100 per vehicle; until then R170, then R100, and at least R2 500 a month) |

- **The minimum** is `billing_price_versions.min_billed_slots` (5 on this list, 0 on the
  launch list), frozen with the money columns. It is a number of SLOTS, not an amount:
  sign-up raises the slots to it, a slot change refuses to go below it, a plan change onto
  it asks for the slots first, a scheduled change that lands on it lifts the slots, and
  the invoice run bills at least it (a counted fleet below it is billed the minimum,
  labelled "(plan minimum)"). It is per subscription, which today is per farm; the
  website's pooled multi-site subscription is set up by staff until a billing-customer
  grouping exists.
- **Done-For-You has no current row.** It is quoted per customer, so sign-up, plan changes
  and the invoice run all treat it as price on application. A farm pinned to the launch
  R250 row keeps it; a scheduled move to Done-For-You is not landed while it has no price.
- **Existing agreements keep their price.** `app.billing_price_for_subscription` resolves
  a farm's pin, then its last invoice, then today's list; the migration pinned the live,
  non-exempt subscriptions that had neither before retiring the launch rows. The billing
  page prices a farm the same way (`subscriptionPrice` in `src/lib/billing/view.ts`).

The launch list (`20260904120000`, confirmed 2026-09-04) is retired and still prices
the agreements pinned to it:

| Plan | Per vehicle / month (VAT-incl) | Annual (10 months) |
|---|---|---|
| Essential | R44,00 | R440,00 |
| Professional | R73,00 | R730,00 |
| Complete | R89,00 | R890,00 |
| Done-For-You | R250,00 | R2 500,00 |

`src/lib/entitlements.ts` carries the current figures, and a test reads the migration itself
to prove the quoted price and the invoiced price agree. **Seeding a price releases only the
FIRST lock**, invoices can now be raised, and with `BILLING_CHARGING_ENABLED` unset nothing
can be charged. The conflict this replaced was:

| Source | Essential | Professional | Complete | Done-For-You |
|---|---|---|---|---|
| `FLEETWISE_FOUNDER_DECISIONS.md` #1 | R44 | R73 | R89 | R250 |
| shipped `src/lib/entitlements.ts` | R39 | R69 | R99 | POA |

Both claimed to be VAT-inclusive, so only the numbers were in dispute, which is why the
catalogue shipped EMPTY rather than guessing: with no `active` price version
`app.generate_billing_invoices` raises nothing, and there is nothing to charge.

**Repricing later never edits these rows.** A non-draft price version's money columns are
frozen, so a new price is a new generation: retire the current one and insert the next (as `20261104200000` did).
Invoices already issued keep the price they were raised under. The shape is:

```sql
insert into billing_price_versions
  (version_label, plan, billing_period, per_vehicle_monthly_incl_cents,
   months_charged, vat_rate_bps, status, effective_from)
values
  ('launch-2026', 'essential',    'monthly', <cents>,  1,  0, 'active', current_date),
  ('launch-2026', 'essential',    'annual',  <cents>, 10,  0, 'active', current_date),
  …;
```

`months_charged` is 1 for monthly and **10 for annual**, annual pre-pay is two months
free. It lives on the row rather than in a constant so the offer can change without
rewriting history.

**Invoices are immutable.** Every pricing input, plan, period, vehicle count, unit price,
months, price version, VAT rate, seller identity, who it was billed to, is snapshotted at
issue and frozen by `app.billing_freeze_invoice`. Changing the catalogue next year cannot
restate last year's bill. What may still change is what has been **paid**, and whether it
has been voided. Deleting an issued invoice is refused outright.

## 6. What counts as a billable vehicle

> **Amended 2026-11-14 (20261114090300).** `app.billable_asset_count` and `farms.asset_count`
> count FULL-profile assets only. Support equipment is counted apart
> (`app.billable_equipment_count`) and charged beyond the plan's allowance at renewal; retired,
> sold and deleted equipment is not counted, so retiring equipment stops its extra charge at the
> next renewal (decision 6), while retiring a full asset only frees a purchased space. Capacity:
> `billing_subscriptions.asset_quota` full spaces, and included + `equipment_extra_quota`
> equipment spaces, pooled through the main site. `app.billing_enforce_vehicle_quota` locks the
> subscription row before it counts, on every insert, restore, site move, conversion and
> undelete, so concurrent adds cannot oversell. Buying capacity mid-period is task A2's.
>
> **Amended 2026-11-15 (20261115110000).** Buying capacity mid-period is a priced quote, accepted,
> then PAID, and only then made: see section 16.

Non-deleted machines, **excluding** `retired` and `sold`. **A vehicle that is out of
service still counts**, it keeps its history and its papers, and a farm that could stop
paying by marking every tractor down would be a billing system with a hole in it.

`app.billable_asset_count` and `app.recount_farm_assets` (0251, which maintains
`farms.asset_count`) use the identical rule, and §(i) asserts the two agree.

Every invoice also writes a `billing_asset_snapshots` row, so "why does this bill say 37
vehicles?" is answerable months later, after tractors have been bought and sold.

### 6b. Counted, or bought? Both, and the invoice bills the second

**Amended 18 September 2026**, because a screen and the engine disagreed about this in
production and quoted a customer R0,00 against a real R750,00 invoice.

Since `20260910230000` there are **two** billing models running side by side, and
`app.billing_billable_units(subscription)` is the only correct way to ask which:

```sql
coalesce(billing_subscriptions.asset_quota, app.billable_asset_count(farm_id))
```

| `asset_quota` | Model | Billed on |
|---|---|---|
| a number | **quota**, every farm that signs up through `/signup` | the slots BOUGHT |
| `null` | **metered**, every farm onboarded before the quota model, and every farm an administrator creates | the vehicles COUNTED |

Two consequences that are easy to get wrong, and both were:

- **`null` is "no ceiling", never "no slots".** A caller that reads it as zero bills every
  grandfathered farm nothing. `vehicleSlotsFree` carries the same warning for the same
  reason.
- **Under a quota, selling a tractor does not reduce the bill.** The slot is freed and the
  money is not, until the farm gives the slot back. Any screen that implies otherwise is
  writing a support ticket.

`/billing` was passing the COUNTED figure into its estimate while the generator billed the
quota, so a farm holding ten slots and running seven was shown seven vehicles' worth of
money, and a farm that had just paid and added nothing yet was shown R0,00, which is
exactly the number §2 of that page's own header warns is the one a customer never
questions. `billedUnits()` in `src/lib/billing/view.ts` mirrors the SQL, and
`view.test.ts` pins the three cases against it.

## 7. Charging: three transactions, HTTP in the middle

```
1. claim    app.claim_billing_charge(invoice, ref, kind, amount)   fast, transactional
2. charge   POST to Paystack                                       slow, NO transaction
3. settle   app.settle_billing_attempt(...)                        fast, transactional
```

Holding a database transaction open across a payment API call is how a connection pool
dies at 03:00 and how a row stays locked long after the process that locked it has gone.

### Why a lost response never justifies a second charge

The reference is minted **in our database, before Paystack is contacted**, and persisted.

Two workers cannot both charge, and the reason is not "we check first", two workers both
check, both see nothing in flight, and both charge. It is a **unique index**:
`billing_payment_attempts_inflight_uq` permits at most one `pending` or `unknown` attempt
per invoice. Claiming *is* inserting that row, so the second worker loses on a duplicate
key in the same instant. §(g) asserts it, and a mutation dropping that index is caught.

If the HTTP request times out we do not know whether the customer was charged. The attempt
settles **`unknown`**, never `failed`:

- `failed` would start the dunning ladder against a farm that may well have paid.
- `unknown` **blocks** the invoice, `app.due_billing_charges` excludes it entirely.

The only way forward is to ask Paystack about that exact reference. Nothing in the system
charges again to resolve an unknown.

## 8. The webhook

`POST /api/billing/paystack/webhook`

1. The **raw** body is read with `text()`, never `json()`. The signature covers the exact
   bytes Paystack sent; re-serialising is checking a signature over a body nobody sent.
2. Bodies over 1 MB are refused before hashing.
3. `x-paystack-signature` is verified **before anything is parsed or trusted** -
   HMAC-SHA512 of the raw body keyed with the **API secret key**, compared with
   `timingSafeEqual`. There is **no separate webhook secret**.
4. The event is persisted to `billing_webhook_events` **before** any side effect,
   idempotent on `(provider, dedupe_key)`. A duplicate delivery returns 200 and does
   nothing but bump `delivery_count`.
5. On a success event the transaction is **re-verified server-to-server**, and must match
   exactly on: our stored reference, the expected amount, `currency = ZAR`,
   `status = success`, and the invoice and farm in metadata. Any mismatch is recorded in
   `processing_error` and refused, never marked paid.

   Paystack does **not** ask for this. It is our choice, and the reason is that a signature
   proves the message came from Paystack, not that its contents match the invoice we
   intended to charge.
6. **200 is returned for anything successfully recorded.** Paystack retries a non-2xx every
   3 minutes for four attempts and then hourly for 72 hours, so returning 500 on a
   business-rule refusal buys three days of duplicate deliveries that cannot help.
   Non-2xx is reserved for "we recorded nothing, please send it again".

Paystack publishes a webhook IP allowlist (`52.31.139.75`, `52.49.173.169`,
`52.214.14.220`). It is **not** enforced in code, deliberately: the HMAC is stronger; behind
Vercel's proxy the source address is a forwarded header and therefore attacker-influenced;
and a provider IP change would silently break every payment. Apply it at the edge if you
want it.

## 9. Credentials

A Paystack `authorization_code` is not a reference. It is a **charging credential**:
whoever holds it, with our secret key, can take money from that customer's card.

- It lives in `billing_payment_methods.authorization_code`, which is **not granted to
  `authenticated` at the column level**. A browser session doing `select=*` on that table
  gets a permission error, which is the correct trade, an error is a bug report, a
  silently-omitted column is a leak nobody notices.
- **RLS cannot do this.** RLS filters rows; the owner is legitimately entitled to their own
  row, and the leak is a *column* of it.
- **The revoke is load-bearing.** `0102_grants.sql` runs
  `ALTER DEFAULT PRIVILEGES … GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO
  authenticated`, so every table created in `public` afterwards is born with full CRUD
  granted. Measured before the fix, `authenticated` **could** read the authorization code.
  Every billing table now revokes first and grants back precisely what is meant. §(e)
  asserts it with `has_column_privilege`, and a mutation re-granting it is caught.
- Only `paymentMethodCredential()` in `src/lib/billing/service.ts` reads those columns, and
  what it returns goes straight into an adapter call, never a log, an error, a Sentry
  extra or a response body.
- Paystack will only charge an authorization presented with the **same email** it was
  created against. That is why `authorization_email` is stored beside the code and must not
  follow a user who later changes their address.
- An authorization is accepted **only** when Paystack marks it `reusable: true`, which is
  their own instruction. A one-off authorization stored as a subscription card produces a
  farm that appears set up and then fails every renewal. Enforced by a check constraint.

## 10. Who can see billing

Owners and Rapid Rise administrators. **Not** managers, mechanics, operators, or workshop
users, a contractor with an active `workshop_link` has legitimate access to a farm's
vehicles and no business whatsoever seeing what the farm pays Rapid Rise.

One predicate, `app.is_farm_billing_admin`, and §(b2) proves all four roles read zero.

`authenticated` has **SELECT only** on billing tables and **nothing at all** on
`billing_webhook_events` (a payload holds the customer's email and the full authorization
object). Every write goes through the service role from a route or action that re-checks
the role first. Two locks: the grant is absent *and* no permissive write policy exists.
§(d) asserts both, because relying on either alone is one mistake away from an open ledger.

## 11. Dunning, grace and cancellation

> **Superseded on 2026-11-15 (20261115120000), decisions 26, 38 and 41.** The seven days of grace
> keep ordinary record keeping but sell nothing new that costs money (no charging change quote,
> no paid AI or voice, no WhatsApp), and the owner is told the first day. From day eight
> automatic renewals and card retries STOP and, for 90 days, only the owner may read and export;
> after that nothing is readable until what is owed is paid. A cancellation keeps everything to
> the paid-through date, then the same 90 days of owner reading; the farm row is paused too, so
> the scheduled engines stop. See section 17. What follows is kept for history.
> **Superseded on 2026-10-29 (20261029090100), by the founder's decision of 26 October
> 2026.** A missed payment has seven days' grace (`billing_settings.access_grace_days`),
> counted from the invoice's due date and read from INVOICES, so EFT and invoice customers
> are covered as well as cards. From day 8 the farm is SUSPENDED: the subscription status
> `suspended`, `farms.status` `suspended` with `suspended_for = 'billing'` (which stops
> API tokens, WhatsApp, capture and the notification engines), and its people may only pay
> and download their records (`/suspended`). Nothing is deleted. Paying what is overdue
> resumes it (`app.billing_restore_after_payment`) without charging for the paused days:
> when the debt was the current period's own invoice, paid after the pause began, the
> period starts again on the payment date; otherwise the period end and the next billing
> date move on by the days suspended (20261029120000). Nothing is invoiced while suspended,
> AI use from before the pause included (it is billed on the first invoice after the farm
> resumes, normally its next period invoice, 20261029150000); the card is retried weekly
> for four weeks, and a manual retry can charge a paused farm, which then resumes. A paused
> farm cannot change its slots or plan, and cannot be cancelled, until what is owed is paid;
> an unpaid sign-up cannot be cancelled either, since it closes by itself. A farm that
> cancels at period end closes the night after its period, a trial that cancels the night
> after its trial, and one whose last retry was declined closes too, its debt kept on the
> open invoice (20261029160000). Rapid Rise can keep a farm open until a date, with a
> recorded reason (`admin_extend_billing_access`; only for a paused or overdue farm, since
> the gate never reads it for a pending, closed or held one).
> `billing_exempt` is a deliberate flag, not the test-account flag: an exempt farm is
> never invoiced, charged, swept or suspended. Its periods move on with nothing raised, and
> the AI it used while exempt is waived when the flag is cleared (`farms.billing_exempt_since`,
> `ai_usage.waived_at`, 20261029160000), so clearing it bills only from then on. The farms that were test
> farms on 2026-10-29 were marked exempt once; a farm moved to the test side later is
> marked by hand, and a test sign-up meant to exercise paying must stay non-exempt. The plan
> is no longer reduced: the downgrade step is out of the nightly run. What follows describes
> the earlier design and is kept for history.

All nine values live in the single audited `billing_settings` row, so changing one is a
decision somebody makes and the audit log records, not a deploy nobody reviews.

**These are PROPOSED defaults awaiting founder sign-off** (decision #9). They are built and
tested at these values:

| Setting | Default | Why |
|---|---|---|
| `trial_days` | 14 | |
| `retry_offsets_days` | 3, 7, 14 | Three tries across a fortnight covers insufficient funds until payday, a reissued card, and the bank's own outage, without becoming harassment. |
| `grace_days` | 7 | Full access retained. The commonest reason a card fails in farming is that the money arrives next week; locking someone out of their maintenance records over a timing problem is both wrong and bad business. |
| `downgrade_to_plan` | `essential` | Gates close. **Nothing is deleted.** |
| `cancel_at_period_end` | true | They paid for the period. |
| `prorate_annual_additions` | false | Silently charging for a mid-year purchase is the fastest way to lose trust in a bill. |
| `payment_terms_days` | 7 | |
| `renewal_notice_days_monthly` | 3 | Added 18/09/2026. Enough to move money across, not so far ahead it is forgotten. |
| `renewal_notice_days_annual` | 14 | Ten months of list price leaves the account in one deduction. A fortnight is the notice somebody needs in order to cancel *before* being charged rather than after. |

Failures notify the owner and manager in-app, and by email and push through the existing
delivery layer. **Billing works with no WhatsApp anywhere near it.**

### 11a. The one message that arrives BEFORE anything goes wrong

Every other billing notification is about a payment that has already failed. Until
`20260918140000` nothing told a farm that money was *about* to leave, the first they heard
of a renewal was the receipt, or the decline.

`app.enqueue_billing_renewal_notices` fixes that, and the reason it matters more here than
on most products is the annual term: a Done-For-You farm with twenty vehicles is R50 000
leaving a bank account unannounced. A farmer who has forgotten the date reads that as a
fraudulent deduction, and the path from there is a chargeback, a dispute we then have 48
business hours to answer, which is the most expensive possible outcome of a payment that
was entirely legitimate. The Consumer Protection Act §14 also expects notice before a
fixed-term agreement renews.

It is deliberately narrow:

- **`active` subscriptions only.** A farm already in `past_due` or `grace` is being told
  about a payment that failed; "and another one is coming" is noise on top of a problem.
- **Priced from the live catalogue, and silent when there is none.** A figure the generator
  will not produce is worse than no message, because the whole job of this sentence is to
  make the deduction recognisable on a statement three days later.
- **Billed units, not counted ones**, `app.billing_billable_units`, so the warned amount
  and the invoiced amount are the same number. See §6b.
- **The amount of the bill that then comes** (`20261231090000`). What is booked for that renewal
  is counted first, as the invoice run makes it first (a plan, spaces, a Done-For-You agreement),
  then the discount, a referral reward, the storage blocks and the credit on the account. A bill
  the credit covers is not announced. `renewal_notice_amount.sql` lets the renewal come round and
  compares the notice with what is left to pay on the real invoice.
- **It says what happens next.** `by_card` is true only for the card
  `app.due_billing_charges` charges by itself; without one the sentence asks for the payment.
  `pay_on` is the day of the charge, `payment_terms_days` after the renewal.
- **Never to a business that is never charged** (`farms.billing_exempt`), and to its owners only
  (`app.billing_notify_owners`): a manager may not open the billing page.
- **Once per farm per period**, deduped on the due date in the payload rather than on a
  time window, so a re-run or a double-fired schedule lands on the row already there.

## 11b. Refunds and disputes

> **Amended 2026-11-15 (decision 26, TERMS_VERSION 2026-11-15).** The terms no longer promise a
> refund because a customer no longer wants the service: cancelling stops the next renewal and
> does not refund unused time; every refund request is looked at by a person, and the law's own
> rights are not taken away. An owner can no longer end a subscription at once from /billing
> (`billing-cancel-immediate`); ending it at once stays Rapid Rise's, after an agreed refund.
> **Confirmed by the founder, 12 December 2026:** "no refunds, they just continue to have access;
> refunds are only disputed if service promises don't get met." That is the policy below and the
> terms as they stand (cancel: access to the end of the period, no refund of unused time; "if we fail
> to provide the service properly, tell us and we will fix it, or refund you"). No terms change.
**Founder decision, 12 September 2026, the whole policy.**

Money only goes back when a person decides it should, one case at a time. The two ordinary
ways a farm ends up paying less are not refunds at all, and both already happen without
anybody doing anything:

| What they do | What happens | Refund? |
|---|---|---|
| **Move to a cheaper plan mid-cycle** (say R89 → R73) | They keep the plan they paid for until the period ends, then pay the smaller amount. `pending_plan` / `apply_pending_plan_changes`. | **No** |
| **Cancel** | Access runs to the end of the period they paid for, and they are simply not charged again. `cancel_at_period_end`, true by default. | **No** |
| **Upgrade mid-cycle** | Charged the pro-rata difference immediately, the direction that costs them money is the one that does not wait. | n/a |

What is left is genuinely individual, and there are only really three of them: *"I do not
recognise this deduction"*, *"you charged me after I cancelled"*, and *"somebody used my
card"*. Each is decided on its own facts. None of them is policy that can be automated,
because the same webhook arrives in all three cases and says nothing about which one it is.

**So every one becomes a support case** (`20260912160000`). A `charge.dispute.*` or a
`refund.processed` opens a ticket with the farm, the owner and how to reach them, the
subscription, the invoice, every payment on it (refunds included, so *"have we already
given some back?"* is answered before it is asked), the card, the attempt history and the
vehicle count, gathered at open time and frozen, so the ticket read next month shows what
was true when the complaint arrived. Cases are worked on the **Fleet Wise support desk**
(`/admin/support`, founder default 2026-10-28: the Fleet Wise admin is the system of record);
`20260912170000` can post an optional copy elsewhere when `SUPPORT_WEBHOOK_URL` is set, and it
is left unset.

**The card is labelled rather than asserted.** `evidence.card.source` is `charged` only when
the attempt genuinely used that card, and `farm_default` when it is merely the card on
file, which is the common case, because a first payment goes through hosted checkout and
captures the card during the transaction rather than charging one we hold. Presenting the
second as the first would hand somebody an identification they never made, in a case that
may end with a person being told their card was used without permission.

**The refund itself is still made in Paystack**, by the person handling the conversation.
There is no refund button in FleetWise and there is not going to be one.

---

**Founder decision, 11 September 2026**, kept because it is still the right answer to the
narrower question of what a refund does to a subscription once one has been made. There is no refund button in FleetWise and there
is not going to be one. A refund is made through Paystack by whoever is handling the
conversation, and what happens to the subscription depends on *why*:

| Why the refund | What happens to the subscription |
|---|---|
| **They asked for it** | Cancel it **immediately**. They wanted out; give them out. |
| **Something broke on our side** | **Leave it running.** The fault was ours; they keep the plan. |

FleetWise cannot tell these apart, Paystack's webhook says a refund happened and nothing
more, so **nothing is automatic**. The `refund.*` events raise a `billing_refund` alert
to Rapid Rise (and only Rapid Rise; the farmer does not need to be told their own refund
went through) whose wording states both branches, so the person reading it knows which one
they are in. Immediate cancellation is `setCancellation({immediate: true})` on the
subscription, and since `20260910200000` a late payment can no longer resurrect it.

**Disputes are the urgent case.** `charge.dispute.*` raises the same kind of alert, and it
names the deadline because the deadline is the whole point: South Africa gives roughly
**48 business hours** to respond before Paystack accepts the dispute on our behalf and
takes the amount out of a payout. Both alerts skip quiet hours, for that reason.

**A refund DOES move the ledger** (`20260911210000`). `refund.processed` calls
`app.billing_record_refund`, which writes a **negative payment** row; the existing rollup
then lowers `amount_paid_cents` and the invoice falls back out of `paid`. It is idempotent
on the refund reference, so a redelivered webhook records it once.

That last part was the trap, and it is worth knowing about before touching any of this: a
negative payment makes the invoice unpaid, and an unpaid invoice is what the nightly
charging shortlist looks for. Recording the refund on its own would have refunded a
customer at nine in the morning and charged them again at 03:20 the next day. So both
shortlists refuse an invoice carrying a refund, derived from the payment row itself, not
from a flag, for the same reason `status` is a rollup and never typed.

**What is still deliberately not automatic:** the SUBSCRIPTION, per the table above, a
webhook cannot tell why the money went back. And **disputes move nothing at all yet**: a
`charge.dispute.*` event raises its alert and does not touch the ledger, because what a LOST
dispute should do to a subscription is an open founder decision. The mechanism it would need
already exists, though, a lost dispute is economically a refund, so `billing_record_refund`
would give it both halves (a truthful ledger, and no re-charge) without new machinery.

## 12. The kill switch

Two parts, both required before a single rand can move:

| Variable | Effect |
|---|---|
| `BILLING_PROVIDER=paystack` | The adapter is live. Webhooks are verified and payments **reconciled**, nothing new is charged. |
| `BILLING_CHARGING_ENABLED=true` | Additionally permits **new** charges. |

Splitting them is what makes rollback safe. Pulling the provider entirely would strand a
customer who paid thirty seconds before somebody hit the switch.

Every method that would move money checks `chargingEnabled` **before making any network
request**, asserted on an injected fetch spy, not merely on the return value.

## 13. Runbook

### Setting up a quoted customer (20261105100000)

`/admin/farms` → **Set up a customer**: farm name, plan, monthly or yearly, vehicle slots
(at least the plan minimum), the owner's name, email and language. One step creates the
farm, opens a **pending** subscription with those slots and raises its first invoice
(`app.admin_open_subscription`, no trial), then invites the owner. The owner signs in from
the invitation and the gate sends them to `/activate`: they pay by card there, or by EFT
using the details set under **EFT payment details** on `/admin/billing` (shown beside the
invoice number as the reference), and Rapid Rise records the transfer with **Record a
payment**. The subscription is marked `opened_by_staff`, so the nightly sweep of abandoned
sign-ups never deletes it however long the customer takes to pay. Done-For-You has no list
price and is not set up this way.

### An attempt is stuck in `unknown`

That is the system working. It means an HTTP response was lost and the invoice is blocked
until somebody establishes what happened.

`/admin/billing` → the farm → **Check with provider** on that attempt. It calls
`transaction/verify` on that exact reference. If the provider says it succeeded, the
payment is recorded and the invoice settled. If it failed or never happened, the attempt is
closed and normal billing resumes. `reconcileStuckAttempts` also does this automatically as
**step 1** of the billing cron, before any new charge is attempted.

**Never** resolve an unknown by charging again.

### A duplicate webhook

Nothing to do. `(provider, dedupe_key)` is unique, and a redelivery bumps `delivery_count`
and returns 200.

### "Have we charged someone twice?"

Very hard, and checkable. `billing_payments` has unique indexes on both
`(provider, provider_transaction_id)` and `(provider, provider_reference)`, so the same
Paystack transaction cannot credit an invoice twice.

```sql
select invoice_id, count(*), sum(amount_incl_cents)
  from billing_payments where deleted_at is null group by 1 having count(*) > 1;
```
More than one row is normal for a part-payment or a refund (refunds are negative rows).
Compare `amount_paid_cents` with `total_incl_cents` on the invoice.

### Renewals suddenly fail for one farm

Check whether somebody edited an email. Paystack will only charge an authorization with the
email it was created against; `billing_payment_methods.authorization_email` is that email
and is deliberately not kept in step with `users.email`.

### Stopping everything

Set `BILLING_CHARGING_ENABLED=false` and redeploy. New charges stop; verification and
reconciliation continue.

**Do not roll back by deleting billing tables or rows.** The ledger is the record of money
that actually moved. Deleting it does not un-charge anyone; it destroys the evidence.
Issued invoices are immutable by trigger for the same reason.

## 14. The cron

`/api/cron/billing`, **separate** from `/api/cron/nightly` in both route and schedule, so a
billing failure cannot disrupt maintenance jobs and vice versa. Same
`Authorization: Bearer ${CRON_SECRET}` check. Steps, in order:

1. **reconcile stuck attempts**, first, so a lost response is resolved before anything else
   (1a since 20261115110000: **expire change quotes**: an unaccepted price closes, an accepted
   change that was not paid has its invoice voided, so nothing charges an expired quote)
2. capture asset snapshots
3. apply pending plan changes, then generate invoices
4. run charges
5. apply suspensions (seven days' grace, then paused until paid, §11)
6. close cancellations (the invoice run never renews a subscription that is ending, so a
   period-end cancellation closes on the night after its period, 20261029150000)
6a. **lifecycle notices** (20261115120000): the first day of grace, and 30, 7 and 1 days before the
   owner's reading closes, owners only, once each
7. enqueue reminders, then **renewal notices** (§11a)
8. card expiry, support escalation and delivery, dormant sign-up sweep
9. receipts and failure emails

Each step's failure is reported and the pass **continues**, a partial night is worth much
more than no night. Repeated execution is safe throughout.

### 14b. The charge step is DRAINED, not run once

`runBillingCharges` takes a bounded slice of the shortlist, it has to, or one pass holds
an unbounded amount of work, so a single call charged at most 50 farms and reported a
number that looked like a finished night. Everybody past that waited a full day, because
this route runs once.

The route now loops until the shortlist stops coming back full, bounded three ways so it
cannot run away:

| Bound | Value | Why |
|---|---|---|
| `CHARGE_BUDGET_MS` | 180s | Steps 5-9 still have to run. A pass that charges everybody and never tells anybody is the wrong half to finish. |
| `MAX_CHARGE_PAGES` | 40 | A second bound, so a bug that makes every page look full still terminates. |
| `claimed === 0` |, | A full page where nothing was claimed (no card, claimed elsewhere) is the same page next time. No claim means no progress; stop. |

`maxDuration = 300` is now declared on the route. It was inheriting a platform default
measured in seconds while making one outbound HTTP call per charge.

Charges also run **six at a time** (`CHARGE_CONCURRENCY`). Correctness does not rest on
that number, `billing_payment_attempts_inflight_uq` permits one live attempt per invoice
however many workers ask, it is about not spending a function's whole budget waiting, and
about not bursting against one merchant account hard enough to be rate-limited. A 429 in
the middle of a charging run is indistinguishable from a decline at the moment it arrives.

## 15. What has and has not been verified

Stated plainly, so nobody mistakes "built" for "proven end to end".

**Verified by running:**

- All migrations apply cleanly to a fresh Postgres, in order (138 files, via PGlite -
  there is no Postgres in PATH on the build machine).
- `supabase/tests/billing_subscription.sql`: 17 sections, 110+ assertions, passing.
- **Mutation-tested: 8 mutations, 0 survivors**, with a clean control run that passes.
  One mutation *did* survive the first time, disabling the VAT guard, which is why §(h3)
  exists.
- 82 TypeScript tests across `safety`, `worker` and `webhook`, including: two simultaneous
  workers (the second claim returns NULL and does **not** charge), a timeout after a
  provider-side success settling `unknown` and being resolved by reconciliation rather than
  a re-charge, replay, amount/currency/reference/farm mismatch, and charging-disabled
  making **no network call at all**.
- TS and SQL VAT splits agree across 140 (amount, rate) pairs at five rates.
- Two real defects found by running rather than reading: a boolean primary key on
  `billing_settings` broke the shared `app_audit()` trigger, and the invoice generator
  created invoices as `open` and then could not add their own lines, **every invoice would
  have failed**.

**Not verified, needs credentials nobody had in this session:**

> **SUPERSEDED 18 September 2026.** Three of the four items below have since happened. They
> are kept rather than edited, because hiding that this was once true hides when it stopped
> being true. What is actually outstanding is the shorter list in §15b.

- **No live or test Paystack call has ever been made.** The adapter is built against
  Paystack's published contract (signature algorithm, `charge_authorization` fields, the
  same-email rule, the `reusable` flag, the retry cadence and the IP allowlist were each
  checked against their live documentation), and every HTTP call in the tests is mocked.
  Request and response shapes have not been confirmed against the real API.
- The webhook has never received a real Paystack delivery.
- The cron routes have not run on Vercel.
- `pnpm db:test` could not run (no Postgres in PATH); PGlite stood in. That is a real
  Postgres, but it is not the project's own harness.

## 15b. Where it actually stands, 18 September 2026

Measured against the production database, not asserted from the code.

**Now proven in production:**

- **Real Paystack charges have settled.** Six paid invoices across two farms, covering both
  an `initial_checkout` through hosted checkout and `charge_authorization` renewals against
  a stored card.
- **The webhook receives real deliveries and processes them.** Seven `charge.success`
  events, one of which was correctly REFUSED, a probe carrying a reference we never
  minted, recorded as `no payment attempt matches this reference` and credited to nothing.
  That is the re-verification rule in §8 working on live traffic rather than in a test.
- **The billing cron fires on Vercel's own schedule**, nightly at 04:01 UTC, every step
  reporting `ok`. The `cron_runs` ledger holds an unbroken daily record.

**Still outstanding, each needing something this codebase cannot supply:**

- A real Paystack **decline**. Test mode accepts every valid stored authorization, so the
  only decline in the ledger is a hand-written row. The dunning ladder past the first
  failure is still unexercised end to end.
- `pnpm db:test` still cannot run, there is no psql on the build machine. `pnpm db:check`
  (`scripts/migrate_check.mjs`) applies all 166 migrations and then every suite to PGlite
  instead, on a fresh database per suite because sharing one connection makes the first
  failure abort every suite after it. Four non-billing suites fail there on the stand-in's
  stubbed `digest()`, identically on a clean checkout, which is how they were attributed
  to the harness rather than to the schema. `billing_subscription.sql` passes.
- `SUPPORT_WEBHOOK_URL` is unset, so `support_delivery` skips every night. A dispute's
  48-business-hour clock currently depends on somebody opening `/admin/support`.

## 16. Mid-period changes: priced, accepted, paid, then made (20261115110000)

Decision 25. Every change of plan, term or capacity is a row in `billing_change_quotes`:

| Step | What happens |
|---|---|
| Quote | `app.billing_change_state` prices the target package on today's basis (South African date). Kept with its basis; expires after 30 minutes or at midnight in South Africa, whichever is first. A newer quote supersedes an unaccepted one. |
| Accept | The amounts shown are passed back; under the subscription lock the change is priced again. A moved basis is `quote-changed`, an old price `quote-expired`; nothing is charged. Who, when and the amounts are kept. |
| Now | More full spaces, more extra equipment spaces, a higher plan on the same term. With a charge: a `change` invoice for exactly that amount; the change is made only when the invoice is PAID (trigger `billing_payments_z_change`, every payment path). Without a charge: made at once. |
| At renewal | Fewer full spaces, a lower plan, a change of term, a move to today's price list: written to the pending columns, landed by `apply_pending_plan_changes`, which marks the quote applied. Cancel, or quote again to replace. |

Prices: an addition is `added x round(period price x days left / days in period)` per kind (days
inclusive of today); half a month of an R15 equipment space is R7.50. An upgrade is
`round((new package - old package) x days left / days)`, the package valued by
`app.billing_renewal_cents` with the equipment capacity carried across. A lower total is account
credit (Professional to Complete with 5 full and 15 equipment: R545 to R495, R25 credit for half a
month), in `billing_account_credits`, spent on the next invoice as a payment with provider
`credit`. Never a negative payment, never a refund. Under R1 left to pay is not charged.

A change invoice never counts towards a pause, is never charged by the nightly run, never starts
the dunning ladder when declined, and is voided at the end of its payment window (24 hours, or the
period end) unless a payment is in flight. Money that arrives for a change that can no longer be
made (window closed, period rolled over) becomes credit. Settling an attempt (restated in the same
migration): a succeeded attempt is final; a failure duns once, on the move into `failed`; a
delayed success after a failure or abandonment is recorded. The renewal date never moves.

In grace (a payment late), a change that charges is refused `billing-grace-no-extras`; giving
back is allowed. Above 200 full spaces a change is `billing-capacity-quote`.

Tests: `supabase/tests/billing_change_quotes.sql` (scenarios 6, 7, 8, 10),
`billing_payment_integrity.sql`, `src/lib/billing/change.test.ts`.

## 17. The lifecycle (20261115120000)

| State | When | Reading | Writing | Paid extras |
|---|---|---|---|---|
| active | paid up | everyone the roles allow | yes | yes |
| grace | from the day after an owed invoice's due date (or a declined renewal), 7 days | as active | yes | no |
| retrieval | day 8 unpaid (renewals and retries stop), or the day after a cancelled period's paid-through date; 90 days | the OWNER only | nobody | no |
| closed | after the 90 days | nobody (billing tables stay open, so the owner can pay) | nobody | no |

The gate keeps its four answers (`suspended` and billing `closed` are retrieval until
`retrieval_ends_on`); owner-only reading is in `app.stopped_farm_ids(false)` and
`app.require_open_farm(farm, false)`, so tables, Storage and definer functions all follow.
Paying what is owed at any point, even after the 90 days, opens the business again with a fresh
period from the payment date (`billing_restore_after_payment`); a cancelled business reopens from
/closed. Every date is decided in South Africa. Deleting records after the 90 days is a future
policy (decision 40, task A4): nothing here deletes anything.

Tests: `supabase/tests/billing_lifecycle.sql` (scenarios 11 and 40), `pay_gate.sql`,
`src/lib/billing/lifecycle.test.ts`.

## 18. Storage blocks and the usage invoice (20261118120000, 20261118120100)

- **Price.** R49 per 10 GB block per month (`billing_settings.storage_block_monthly_incl_cents`,
  snapshotted on every charge), monthly whatever the software term: no annual storage discount.
- **Storage month.** The period for a monthly subscription; for an annual one, months stepped
  from the period start on the anchor day (`app.storage_month`).
- **Buying by hand** is an A2 quote with change `storage`: priced for the days left in the
  storage month, accepted with the amounts shown, and the block exists only once its change
  invoice is paid (the same trigger, credit first, under R1 waived, voided at expiry). Refused
  in the grace (`app.farm_paid_extras_allowed`).
- **Fewer blocks** are scheduled (`pending_storage_blocks`) for the next storage month and
  refused while the files would not fit the smaller allowance (`storage-reduction-over-usage`).
  Buying more cancels a scheduled reduction. Nothing is ever deleted.
- **Automatic blocks** (decision 34) are off by default. The owner switches them on with a
  monthly rand ceiling that counts the blocks held (R98 = two blocks in total) and accepts the
  terms (`storage-auto-2026-11`). Under the pool lock and the subscription lock the block is
  added at once; its pro-rata part is a `storage_charges` row for the next invoice.
- **The monthly charge** is one `storage_charges` row per subscription and month (unique).
  A monthly subscription's period invoice carries the month it opens; an annual one's period
  invoice carries its first month and the usage invoice (kind `ai_usage`, now "usage") the
  later months on the day each starts. `billing_invoices.storage_incl_cents` is never
  discounted and is frozen once issued.
- **The usage invoice** is raised for the billing site with the AI, voice and WhatsApp use of
  every site billed through it (a pooled site's use used to wait forever), at most one per
  customer per South African day (`billing_invoices_usage_day_uq`). Every ledger row and
  storage charge is stamped onto one invoice once.
- **Retired:** `usage_for_month` priced all measured gigabytes at cost plus the markup and
  /admin/usage could raise it as an invoice. It now reports the month's measured storage for
  Rapid Rise's own cost view; no invoice is raised from it, and there are no transfer charges.

Tests: `supabase/tests/storage_pool.sql` (scenarios 24, 25, 26), `storage_blocks.sql`
(scenarios 12, 26), `billing_payment_integrity.sql` (the day index),
`src/lib/storage-allowance.test.ts`, `src/lib/upload/server.test.ts`.
