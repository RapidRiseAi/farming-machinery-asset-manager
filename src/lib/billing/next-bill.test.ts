/**
 * What the next bill comes to, and what a pay button may offer (31 Dec 2026, open request 48).
 *
 * Each case below is something /billing showed that the engine does not do: the price of a plan the owner had already
 * booked to leave, a renewal without the storage that goes on the same invoice or the credit that pays part of it, a
 * next charge for a business that is never billed, a draft offered to a button that cannot pay it, and "we are waiting
 * on the bank" about a payment page somebody had simply closed.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  chargeSummary,
  estimateNextCharge,
  nextBill,
  nextChargeState,
  payableInvoice,
  planChoices,
  renewalTerms,
  retryOffer,
  type AcceptedAgreement,
  type AttemptRow,
  type InvoiceRow,
  type PriceRow,
  type PricedEstimate,
  type SubscriptionRow,
} from "./view";

const TODAY = new Date(2026, 11, 31);

function price(plan: string, period: "monthly" | "annual", over: Partial<PriceRow> = {}): PriceRow {
  const month = { essential: 4900, professional: 7900, complete: 9900 }[plan] ?? 0;
  const included = { essential: 2, professional: 5, complete: 15 }[plan] ?? 0;
  const annual = period === "annual";
  return {
    id: `${plan}-${period}`,
    version_label: "launch-2026-11-eq",
    plan,
    billing_period: period,
    per_vehicle_monthly_incl_cents: month,
    months_charged: annual ? 10 : 1,
    vat_rate_bps: 0,
    min_billed_slots: 5,
    period_price_incl_cents: annual ? month * 10 : month,
    equipment_included: included,
    equipment_period_incl_cents: annual ? 15000 : 1500,
    status: "active",
    effective_from: "2026-11-14",
    effective_to: null,
    ...over,
  };
}
const LIST = ["essential", "professional", "complete"].flatMap((p) => [price(p, "monthly"), price(p, "annual")]);

function sub(over: Partial<SubscriptionRow> = {}): SubscriptionRow {
  return {
    id: "sub-1",
    farm_id: "farm-1",
    plan: "complete",
    billing_period: "monthly",
    status: "active",
    asset_quota: 15,
    pending_quota: null,
    pending_quota_on: null,
    price_version_id: "complete-monthly",
    price_version_label: "launch-2026-11-eq",
    next_billing_on: "2027-01-21",
    current_period_start: "2026-12-21",
    current_period_end: "2027-01-20",
    default_payment_method_id: null,
    cancel_at_period_end: false,
    ...over,
  } as SubscriptionRow;
}

function invoice(over: Partial<InvoiceRow> = {}): InvoiceRow {
  return {
    id: "inv-1",
    farm_id: "farm-1",
    invoice_ref: "FW-2026-0187",
    status: "open",
    period_start: "2026-12-21",
    period_end: "2027-01-20",
    due_on: "2026-12-21",
    plan: "complete",
    billing_period: "monthly",
    price_version_label: "launch-2026-11-eq",
    total_incl_cents: 148500,
    amount_paid_cents: 0,
    kind: "period",
    ai_usage_incl_cents: 0,
    ...over,
  } as InvoiceRow;
}

const terms = (over: Partial<SubscriptionRow> = {}, more: { counted?: number; agreement?: AcceptedAgreement; prices?: PriceRow[] } = {}) =>
  renewalTerms({ sub: sub(over), prices: more.prices ?? LIST, invoices: [], counted: more.counted ?? 8, agreement: more.agreement, today: TODAY });

const priced = (over: Parameters<typeof estimateNextCharge>[0]): PricedEstimate => {
  const e = estimateNextCharge(over);
  assert.equal(e.kind, "priced");
  return e as PricedEstimate;
};

// == What the next bill is raised on =========================================

test("nothing booked: the plan, its own price and the spaces bought", () => {
  const now = terms();
  assert.deepEqual([now.plan, now.period, now.price?.id, now.units, now.booked], ["complete", "monthly", "complete-monthly", 15, false]);
  assert.equal(terms({ asset_quota: null }).units, 8, "a metered business is billed on the vehicles counted");
});

test("a plan or term booked for the renewal is what the next bill is raised on", () => {
  const lower = terms({ pending_plan: "essential", pending_billing_period: "monthly", pending_plan_on: "2027-01-21" });
  assert.deepEqual([lower.plan, lower.price?.id, lower.booked], ["essential", "essential-monthly", true]);
  const yearly = terms({ pending_plan: "complete", pending_billing_period: "annual", pending_plan_on: "2027-01-21" });
  assert.deepEqual([yearly.period, yearly.price?.id], ["annual", "complete-annual"]);
  // Booked for a later bill than the next one: this bill is still the plan in force.
  assert.equal(terms({ pending_plan: "essential", pending_billing_period: "monthly", pending_plan_on: "2027-02-21" }).plan, "complete");
});

test("a booked plan without a price on the day stays waiting, as the nightly run leaves it", () => {
  const t = terms({ pending_plan: "done_for_you", pending_billing_period: "monthly", pending_plan_on: "2027-01-21" });
  assert.deepEqual([t.plan, t.price?.id, t.booked], ["complete", "complete-monthly", false]);
});

test("the price list of the day the bill is raised counts, not today's", () => {
  const later = price("essential", "monthly", { id: "ess-2027", per_vehicle_monthly_incl_cents: 5500, period_price_incl_cents: 5500, effective_from: "2027-01-15" });
  const old = price("essential", "monthly", { effective_to: "2027-01-14" });
  const t = terms(
    { pending_plan: "essential", pending_billing_period: "monthly", pending_plan_on: "2027-01-21" },
    { prices: [old, later, price("complete", "monthly")] },
  );
  assert.equal(t.price?.id, "ess-2027");
});

test("fewer spaces booked for the renewal are billed then, never fewer than the vehicles in use", () => {
  const fewer = terms({ pending_quota: 10, pending_quota_on: "2027-01-21" });
  assert.deepEqual([fewer.units, fewer.booked], [10, true]);
  assert.equal(terms({ pending_quota: 6, pending_quota_on: "2027-01-21" }).units, 8);
  assert.equal(terms({ pending_quota: 10, pending_quota_on: "2027-03-21" }).units, 15);
});

test("an accepted Done-For-You agreement starts with the renewal on or after its date", () => {
  const agreement: AcceptedAgreement = {
    billing_period: "monthly",
    space_period_incl_cents: 17000,
    min_spaces: 10,
    assumed_full_assets: 12,
    equipment_included: 20,
    equipment_period_incl_cents: 1000,
    vat_rate_bps: 0,
    effective_from: "2027-01-10",
  };
  const t = terms({ asset_quota: 5 }, { agreement });
  assert.deepEqual([t.plan, t.units, t.booked], ["done_for_you", 12, true]);
  assert.equal(priced({ price: t.price, assetCount: t.units, vatRegistered: false, equipmentInUse: 4 }).totalInclCents, 12 * 17000);
  assert.equal(terms({ asset_quota: 5 }, { agreement: { ...agreement, effective_from: "2027-02-01" } }).plan, "complete");
});

// == What is left to pay on it ================================================

test("the bill carries the month's storage and is paid from the account's credit first", () => {
  const plan = priced({ price: price("complete", "monthly"), assetCount: 15, vatRegistered: false });
  assert.equal(plan.totalInclCents, 148500);
  const bill = nextBill(plan, { storageCents: 9800, creditCents: 20000 });
  assert.deepEqual([bill.totalCents, bill.creditCents, bill.payCents], [158300, 20000, 138300]);
  // A credit larger than the bill pays all of it, and the rest stays on the account.
  const covered = nextBill(plan, { creditCents: 500000 });
  assert.deepEqual([covered.creditCents, covered.payCents], [148500, 0]);
  // A sign-up pays its first invoice itself: its credit waits for the one after.
  assert.equal(nextBill(plan, { creditCents: 20000, status: "pending" }).payCents, 148500);
});

test("VAT is worked out on the whole bill, storage included", () => {
  const plan = priced({ price: price("complete", "monthly", { vat_rate_bps: 1500 }), assetCount: 15, vatRegistered: true });
  const bill = nextBill(plan, { storageCents: 9800 });
  assert.equal(bill.subtotalExVatCents + bill.vatCents, bill.totalCents);
  assert.equal(bill.vatCents, 20648); // 158 300 x 15 / 115
});

test("a bill the credit pays in full is said in words, never as an amount of zero", () => {
  const s = sub();
  const plan = priced({ price: price("complete", "monthly"), assetCount: 15, vatRegistered: false });
  const next = nextChargeState(s, plan);
  const none = retryOffer(null, []);
  assert.deepEqual(chargeSummary(next, plan, none, 138300), { kind: "next", cents: 138300 });
  const covered = chargeSummary(next, plan, none, 0);
  assert.equal(covered.kind, "covered");
  assert.ok(!("cents" in covered));
});

test("a business that is never charged has no next charge, whatever its dates say", () => {
  const plan = priced({ price: price("complete", "monthly"), assetCount: 15, vatRegistered: false });
  assert.deepEqual(nextChargeState(sub(), plan, true), { kind: "none" });
  assert.deepEqual(nextChargeState(sub(), plan), { kind: "dueOn", on: "2027-01-21" });
  // An older bill of its own is still owed.
  const owed = chargeSummary(nextChargeState(sub(), plan, true), plan, retryOffer(invoice(), []));
  assert.equal(owed.kind, "owed");
});

// == What the pay button pays =================================================

test("the pay button is offered the invoice the server will pay: open, the earliest due first", () => {
  const draft = invoice({ id: "draft", status: "draft", due_on: "2026-11-01" });
  const change = invoice({ id: "change", kind: "change", due_on: "2026-11-02" });
  const later = invoice({ id: "later", due_on: "2027-01-21" });
  const sooner = invoice({ id: "sooner", due_on: "2026-12-21", period_start: "2027-01-01" });
  const undated = invoice({ id: "undated", due_on: null });
  assert.equal(payableInvoice([undated, later, draft, change, sooner])?.id, "sooner");
  assert.equal(payableInvoice([draft, change]), null, "neither has a button on this offer that could pay it");
});

test("an invoice with money paid back on it is left for a person to settle", () => {
  const refunded = invoice({ id: "back", due_on: "2026-11-21" });
  const owed = invoice({ id: "owed" });
  const payments = [
    { invoice_id: "back", amount_incl_cents: 148500 },
    { invoice_id: "back", amount_incl_cents: -148500 },
  ];
  assert.equal(payableInvoice([refunded, owed], payments)?.id, "owed");
  assert.equal(payableInvoice([refunded], payments), null);
});

test("a payment page somebody closed can be gone back to; a charge on its way cannot be repeated", () => {
  const attempt = (over: Partial<AttemptRow>) => ({ id: "a", invoice_id: "inv-1", status: "pending", kind: "initial_checkout", ...over }) as AttemptRow;
  const at = (over: Partial<AttemptRow>) => {
    const o = retryOffer(invoice(), [attempt(over)]);
    assert.equal(o.kind, "blocked");
    return o.kind === "blocked" && o.resume;
  };
  assert.equal(at({}), true);
  assert.equal(at({ kind: "charge_authorization" }), false, "the stored card is being charged");
  assert.equal(at({ kind: "manual_retry" }), false);
  assert.equal(at({ status: "unknown" }), false, "the bank has not said whether the money moved");
});

// == The plans to choose from =================================================

test("every plan and term is priced for this account: its own price for the one it is on, the list for the others", () => {
  const own = price("complete", "monthly", { id: "old", status: "retired", per_vehicle_monthly_incl_cents: 8900, period_price_incl_cents: 8900, min_billed_slots: 0, equipment_included: 0, equipment_period_incl_cents: null });
  const rows = planChoices({ sub: sub(), price: own, prices: [...LIST, own], units: 8, equipmentInUse: 4, today: TODAY });
  const at = (plan: string, period: string) => rows.find((r) => r.plan === plan && r.period === period);
  assert.equal(rows.length, 6);
  assert.deepEqual([at("complete", "monthly")?.current, at("complete", "monthly")?.totalCents], [true, 8 * 8900]);
  assert.equal(at("complete", "annual")?.current, false);
  assert.equal(at("complete", "annual")?.totalCents, 8 * 99000);
  // Essential includes two of the four, so two more are charged.
  assert.equal(at("essential", "monthly")?.totalCents, 8 * 4900 + 2 * 1500);
  assert.equal(at("essential", "monthly")?.spaceCents, 4900);
  assert.equal(at("essential", "monthly")?.equipmentCents, 2 * 1500);
});

test("the account's own discount and the plan's fewest spaces are in what a plan costs", () => {
  const rows = planChoices({
    sub: sub({ discount_percent_bps: 1000, discount_fixed_cents: null, discount_until: null }),
    price: price("complete", "monthly"),
    prices: LIST,
    units: 2,
    equipmentInUse: 0,
    today: TODAY,
  });
  const essential = rows.find((r) => r.plan === "essential" && r.period === "monthly");
  assert.deepEqual([essential?.spaces, essential?.atMinimum, essential?.totalCents, essential?.discountCents], [5, true, 22050, 2450]);
});

test("a plan or a term without a price today is not offered", () => {
  const rows = planChoices({ sub: sub(), price: price("complete", "monthly"), prices: [price("complete", "monthly"), price("essential", "monthly", { status: "retired" })], units: 8, equipmentInUse: 0, today: TODAY });
  assert.deepEqual(rows.map((r) => `${r.plan} ${r.period}`), ["complete monthly"]);
});

test("a business without a subscription sees today's list, with the plan it is open on marked", () => {
  const rows = planChoices({
    sub: null, plan: "professional", period: "monthly", price: price("professional", "monthly"), prices: LIST, units: 3, equipmentInUse: 0, today: TODAY,
  });
  assert.equal(rows.length, 6);
  assert.deepEqual(
    rows.filter((r) => r.current).map((r) => [r.plan, r.period, r.spaces, r.atMinimum, r.discountCents]),
    [["professional", "monthly", 5, true, 0]],
  );
});
