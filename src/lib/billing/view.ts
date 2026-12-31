/**
 * Presentation helpers for the two SaaS-billing screens (`/billing`, `/admin/billing`).
 *
 * PURE. No I/O, no `"use server"`, no Supabase client, no `process.env`. Everything here
 * is a function of its arguments, so the owner's screen, the admin's screen and any
 * future PDF cannot disagree about what a status means or what the next charge comes to.
 *
 * Three things live here for reasons worth stating:
 *
 * 1. THE COLUMN LISTS. `billing_payment_methods.authorization_code` is a Paystack
 *    CHARGING CREDENTIAL and is deliberately not granted to `authenticated` at the
 *    column level (migration 20260903160100). A browser session doing `select=*` on that
 *    table gets a permission ERROR, which is the intended behaviour, and also a
 *    500 on a screen a farmer is looking at. So the safe columns are enumerated ONCE,
 *    here, and both pages spread the same constant. Adding a column to that table
 *    therefore defaults to invisible, which is the right way round.
 *
 * 2. THE ESTIMATE. A plan can have no live price (Done-For-You is quoted per customer, and
 *    an unseeded catalogue has none at all). So the estimate is a DISCRIMINATED UNION with
 *    an explicit `unpriced` case, not a number that quietly falls back to zero. A screen
 *    cannot accidentally render R0,00 as if it were the price, because there is no number
 *    to render until a price exists. It applies the price's slot minimum exactly as the
 *    invoice run does.
 *
 * 3. VAT. Rapid Rise is not VAT-registered, and `app.billing_force_vat_rate` pins the
 *    rate to 0 on every invoice while that holds. The VAT arithmetic is still built in
 *    full and gated on one boolean, so registering later is a flag flip rather than a
 *    rewrite, and no historical invoice is restated, because each one carries the rate
 *    it was raised under.
 */

import type { StatusLook } from "@/components/ui/badge";
import { exVatCents, vatOfInclCents } from "@/lib/money";
import { SELF_SERVICE_PLANS, type SelfServicePlan } from "@/lib/billing/calculator";
import { billableAssetCount } from "@/lib/billing/pricing";
import { BILLING_PERIODS, type BillingPeriod } from "@/lib/entitlements";
import { referralDiscountCents } from "@/lib/referrals";

// == The safe column lists ====================================================

/**
 * Every column of `billing_payment_methods` a browser session may read.
 *
 * `authorization_code` and `authorization_email` are ABSENT and must stay absent. They
 * are the credential; the rest is the masked summary a person needs to recognise their
 * own card.
 */
export const PAYMENT_METHOD_COLUMNS =
  "id, farm_id, provider, card_brand, last4, exp_month, exp_year, card_type, bank, " +
  "country_code, bin, reusable, is_default, status, last_used_at, removed_at, created_at";

export const SUBSCRIPTION_COLUMNS =
  // `asset_quota` is the number of vehicle slots BOUGHT (20260910230000). Null means this
  // subscription predates the quota model and is still metered on what it counts, which is
  // why the screen has to distinguish the two rather than showing 0.
  "id, farm_id, plan, billing_period, status, asset_quota, equipment_extra_quota, pending_quota, pending_quota_on, " +
  // What the owner booked for the renewal: the next bill is raised on it (renewalTerms).
  "pending_plan, pending_billing_period, pending_plan_on, " +
  "price_version_id, price_version_label, trial_ends_on, " +
  // The farm's own deal (20260920150000). Read here so the estimate on screen is the same
  // figure the invoice generator will bill.
  "discount_percent_bps, discount_fixed_cents, discount_label, discount_until, discount_code, " +
  "anchor_day, current_period_start, current_period_end, next_billing_on, " +
  "default_payment_method_id, cancel_at_period_end, cancellation_reason, cancelled_at, " +
  "ended_on, failed_attempt_count, last_failure_code, last_failure_at, next_retry_on, " +
  "grace_ends_on, plan_before_downgrade, downgraded_at, created_at, " +
  // Kept open by Rapid Rise past the days of grace (graceLastDay).
  "access_extended_until, access_extension_reason";

export const INVOICE_COLUMNS =
  "id, farm_id, invoice_ref, status, period_start, period_end, issued_on, due_on, plan, " +
  "billing_period, asset_count, unit_price_incl_cents, months_charged, price_version_label, " +
  "vat_rate_bps, subtotal_ex_vat_cents, vat_cents, total_incl_cents, amount_paid_cents, " +
  "currency, voided_reason, kind, ai_usage_incl_cents";

/**
 * Attempts, minus `authorization_url` and `access_code`.
 *
 * Neither is a credential in the authorization-code sense, but both are single-use
 * payment URLs for one specific transaction and neither belongs on a page that gets
 * screenshotted into a support thread. A fresh checkout mints a fresh one.
 */
export const ATTEMPT_COLUMNS =
  "id, farm_id, invoice_id, subscription_id, attempt_ref, kind, status, attempt_number, " +
  "amount_incl_cents, currency, provider, provider_reference, provider_transaction_id, " +
  "gateway_response, failure_reason, requested_at, resolved_at, reconciled_at, reconcile_note";

export const PAYMENT_COLUMNS =
  "id, farm_id, invoice_id, attempt_id, amount_incl_cents, currency, paid_at, provider, " +
  "provider_reference, channel, note";

export type SubscriptionRow = {
  id: string;
  farm_id: string;
  plan: string;
  billing_period: string;
  status: string;
  asset_quota: number | null;
  /** Extra support-equipment spaces paid for this period (20261114090300). */
  equipment_extra_quota?: number | null;
  pending_quota: number | null;
  pending_quota_on: string | null;
  /** A lower plan, another term or today's price list, booked for the renewal. */
  pending_plan?: string | null;
  pending_billing_period?: string | null;
  pending_plan_on?: string | null;
  /** The price this subscription is held at, when one has been pinned. */
  price_version_id?: string | null;
  price_version_label: string | null;
  trial_ends_on: string | null;
  /** The farm's own deal (20260920150000): a percentage OR an amount, never both. */
  discount_percent_bps: number | null;
  discount_fixed_cents: number | null;
  discount_label: string | null;
  /** Null = for as long as they are a customer, which is what "locked for life" means. */
  discount_until: string | null;
  discount_code: string | null;
  anchor_day: number | null;
  current_period_start: string | null;
  current_period_end: string | null;
  next_billing_on: string | null;
  default_payment_method_id: string | null;
  cancel_at_period_end: boolean;
  cancellation_reason: string | null;
  cancelled_at: string | null;
  ended_on: string | null;
  failed_attempt_count: number;
  last_failure_code: string | null;
  last_failure_at: string | null;
  next_retry_on: string | null;
  grace_ends_on: string | null;
  /** Kept open by Rapid Rise until this day, whatever is overdue, and why. */
  access_extended_until?: string | null;
  access_extension_reason?: string | null;
  plan_before_downgrade: string | null;
  downgraded_at: string | null;
  created_at: string;
};

export type PriceRow = {
  id: string;
  version_label: string;
  plan: string;
  billing_period: string;
  per_vehicle_monthly_incl_cents: number | null;
  months_charged: number;
  vat_rate_bps: number;
  /**
   * Fewest slots this price bills (20261104200000): five on the November 2026 list, 0 on
   * the launch list. Optional so a row read without it prices as it always did.
   */
  min_billed_slots?: number | null;
  /** One full space for the period, stated (20261114090300); null on older generations. */
  period_price_incl_cents?: number | null;
  /** Support equipment included once per subscription; 0 on older generations. */
  equipment_included?: number | null;
  /** One extra equipment space for the period; null: no equipment terms. */
  equipment_period_incl_cents?: number | null;
  status: string;
  effective_from: string | null;
  effective_to: string | null;
};

export type PaymentMethodRow = {
  id: string;
  farm_id: string;
  provider: string;
  card_brand: string | null;
  last4: string | null;
  exp_month: string | null;
  exp_year: string | null;
  card_type: string | null;
  bank: string | null;
  country_code: string | null;
  bin: string | null;
  reusable: boolean;
  is_default: boolean;
  status: string;
  last_used_at: string | null;
  removed_at: string | null;
  created_at: string;
};

export type InvoiceRow = {
  id: string;
  farm_id: string;
  invoice_ref: string;
  status: string;
  period_start: string;
  period_end: string;
  issued_on: string | null;
  due_on: string | null;
  plan: string;
  billing_period: string;
  asset_count: number;
  unit_price_incl_cents: number;
  months_charged: number;
  price_version_label: string;
  vat_rate_bps: number;
  subtotal_ex_vat_cents: number;
  vat_cents: number;
  total_incl_cents: number;
  amount_paid_cents: number;
  currency: string;
  voided_reason: string | null;
  /** 'period', 'proration', 'slots', 'ai_usage' (AI and voice use billed on its own),
   *  'service' (a once-off service, 20261029110000), or 'change' (what a change costs now). */
  kind: string;
  /** AI and voice use on this invoice, VAT-inclusive; part of the total. */
  ai_usage_incl_cents: number;
};

export type AttemptRow = {
  id: string;
  farm_id: string;
  invoice_id: string | null;
  subscription_id: string | null;
  attempt_ref: string;
  kind: string;
  status: string;
  attempt_number: number;
  amount_incl_cents: number;
  currency: string;
  provider: string;
  provider_reference: string | null;
  provider_transaction_id: number | null;
  gateway_response: string | null;
  failure_reason: string | null;
  requested_at: string;
  resolved_at: string | null;
  reconciled_at: string | null;
  reconcile_note: string | null;
};

export type PaymentRow = {
  id: string;
  farm_id: string;
  invoice_id: string | null;
  attempt_id: string | null;
  amount_incl_cents: number;
  currency: string;
  paid_at: string;
  provider: string;
  provider_reference: string | null;
  channel: string | null;
  note: string | null;
};

export type BillingSettingsRow = {
  vat_registered: boolean;
  vat_rate_bps: number;
  legal_name: string;
  support_email: string | null;
  billing_email: string | null;
  /** Days between the bill and the day it is due, which is the day the card on file is charged. */
  payment_terms_days?: number | null;
  trial_days: number;
  grace_days: number;
  /**
   * Days between card retries while a subscription is in GRACE (20260910160000).
   * 0 means grace is not retried at all, which is what this product did until the
   * founder decided otherwise on 2026-09-10.
   */
  grace_retry_days: number;
  retry_offsets_days: number[] | null;
  downgrade_to_plan: string;
};

// == Status vocabulary ========================================================
//
// Shape + word + colour, the same three signals every other domain enum in this app
// carries (`components/ui/badge.tsx`). These maps live here rather than in the shared
// `status.tsx` so that adding a billing state cannot disturb the ten domains already
// rendering from that file; the shapes and tones are drawn from the same vocabulary, so
// a billing badge still reads as part of the same system.

/** Subscription lifecycle. `grace` and `past_due` are deliberately different shapes:
 *  one is "we are still trying", the other is "we have stopped trying". */
export const SUBSCRIPTION_LOOK: Record<string, StatusLook> = {
  trialing: { tone: "info", shape: "clock" },
  active: { tone: "ok", shape: "dot" },
  past_due: { tone: "warning", shape: "triangle" },
  grace: { tone: "warning", shape: "clock" },
  downgraded: { tone: "danger", shape: "square" },
  non_renewing: { tone: "neutral", shape: "half" },
  cancelled: { tone: "neutral", shape: "dash" },
  // Paused until paid (20261029090000), the shape every other domain uses for "stopped"
  // (a machine out of service). Without it the badge fell back to a neutral ring, the
  // quietest look on the screen for the worst state on it (release-2).
  suspended: { tone: "danger", shape: "square" },
};

/** Invoice lifecycle. Mirrors the partner-side `DOC_LOOK` where the states coincide. */
export const INVOICE_LOOK: Record<string, StatusLook> = {
  draft: { tone: "neutral", shape: "ring" },
  open: { tone: "info", shape: "clock" },
  paid: { tone: "ok", shape: "check" },
  uncollectible: { tone: "danger", shape: "dash" },
  void: { tone: "neutral", shape: "dash" },
};

/** One attempt to take money. `unknown` is the one that blocks everything else. */
export const ATTEMPT_LOOK: Record<string, StatusLook> = {
  pending: { tone: "info", shape: "clock" },
  succeeded: { tone: "ok", shape: "check" },
  failed: { tone: "danger", shape: "square" },
  abandoned: { tone: "neutral", shape: "dash" },
  unknown: { tone: "warning", shape: "triangle" },
};

const NEUTRAL: StatusLook = { tone: "neutral", shape: "ring" };

/** Look a state up, falling back to a neutral ring rather than rendering nothing. */
export function billingLook(
  map: Record<string, StatusLook>,
  value: string | null | undefined,
): StatusLook {
  return (value && map[value]) || NEUTRAL;
}

// == The estimate =============================================================

/**
 * What the next charge would come to, or an honest statement that we cannot say.
 *
 * `unpriced` is TODAY'S STATE and the reason this is a union rather than a number: with
 * no active price row the invoice generator raises nothing, so nothing is being charged
 * and there is no figure to show. Rendering R0,00 there would be a lie in the one
 * direction a customer would not question.
 *
 * `bespoke` is a price-on-application plan (`per_vehicle_monthly_incl_cents` null). It
 * can never be auto-invoiced, which is the correct behaviour for a negotiated price.
 */
export type Estimate =
  | { kind: "unpriced" }
  | { kind: "bespoke"; versionLabel: string }
  | {
      kind: "priced";
      versionLabel: string;
      /** Per vehicle per month, VAT-inclusive cents. */
      perVehicleInclCents: number;
      /** The slots billed: the count passed in, or the price's minimum if that is more. */
      assetCount: number;
      /** True when the price's minimum raised the count (the screen says why). */
      atMinimum: boolean;
      /** 1 for monthly; the annual pre-pay term (2 months free → 10) for annual. */
      monthsCharged: number;
      /** perVehicle × assets × months, before any deal the farm was given. */
      grossInclCents: number;
      /** What the farm's discount takes off this invoice, VAT-inclusive cents. */
      discountCents: number;
      /** What to call it on screen, "Founding Farmer", or null when there is none. */
      discountLabel: string | null;
      /** A referral reward waiting for this bill (20261210100000), VAT-inclusive cents; 0 when none. */
      referralCents: number;
      /** gross − discount − referral, VAT-inclusive cents. The figure that is charged. */
      totalInclCents: number;
      /** 0 while Rapid Rise is not VAT-registered. */
      vatRateBps: number;
      /** Only meaningful when `vatRateBps > 0`. */
      subtotalExVatCents: number;
      vatCents: number;
      /** Support equipment in use, included, charged beyond the allowance, and its price. */
      /** The full spaces' part of gross: the stated period price x spaces billed. */
      fullCents: number;
      equipmentInUse: number;
      equipmentIncluded: number;
      equipmentCharged: number;
      equipmentUnitCents: number;
      equipmentCents: number;
    };

/**
 * Pick the price version that applies right now.
 *
 * The DB already enforces at most one `active` row per plan+period, and
 * `app.billing_active_price` applies the same window. This repeats the window check
 * client-side rather than trusting the query's filters, because the consequence of
 * getting it wrong is showing somebody a price that is not theirs.
 */
export function activePrice(
  rows: PriceRow[] | null | undefined,
  plan: string,
  period: string,
  today = new Date(),
): PriceRow | null {
  const day = isoDay(today);
  for (const r of rows ?? []) {
    if (r.plan !== plan || r.billing_period !== period) continue;
    if (r.status !== "active") continue;
    if (r.effective_from && r.effective_from > day) continue;
    if (r.effective_to && r.effective_to < day) continue;
    return r;
  }
  return null;
}

/**
 * The price THIS subscription is billed at: the TypeScript mirror of
 * `app.billing_price_for_subscription` (20260910160000), in the same order.
 *
 *   1. its pin, when the pin is for the plan and term it is on (status ignored: a
 *      grandfathered customer is on a retired row by definition);
 *   2. the price on its latest non-void invoice for that plan and term;
 *   3. today's active price.
 *
 * Needed since the November 2026 list (20261104200000): with one generation live the
 * active price was everybody's price, and the screen got away with reading it. A farm
 * still on the launch list would now be shown R49 and invoiced R44.
 *
 * `prices` must include retired rows (read with no status filter); `invoices` newest
 * first, as the billing page reads them. Invoices name their price by label, which is
 * unique per plan and term.
 */
export function subscriptionPrice(
  sub: Pick<SubscriptionRow, "plan" | "billing_period" | "price_version_id"> | null | undefined,
  prices: PriceRow[] | null | undefined,
  invoices: Pick<InvoiceRow, "status" | "price_version_label" | "plan" | "billing_period">[] | null | undefined,
  today = new Date(),
): PriceRow | null {
  if (!sub) return null;
  const rows = prices ?? [];
  const fits = (r: PriceRow) => r.plan === sub.plan && r.billing_period === sub.billing_period;
  if (sub.price_version_id) {
    const pinned = rows.find((r) => r.id === sub.price_version_id && fits(r));
    if (pinned) return pinned;
  }
  for (const inv of invoices ?? []) {
    if (inv.status === "void" || !inv.price_version_label) continue;
    if (inv.plan !== sub.plan || inv.billing_period !== sub.billing_period) continue;
    const invoiced = rows.find((r) => r.version_label === inv.price_version_label && fits(r));
    if (invoiced) return invoiced;
  }
  return activePrice(rows, sub.plan, sub.billing_period, today);
}

/** `YYYY-MM-DD` for a Date, in local terms, the same shape a Postgres `date` arrives as. */
function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * How many vehicles the NEXT INVOICE will be raised for.
 *
 * Mirrors `app.billing_billable_units` exactly, `coalesce(asset_quota, counted)`, and
 * that agreement is the whole point of it existing.
 *
 * The screen used to pass the COUNTED fleet straight into `estimateNextCharge`, which was
 * correct only for the metered farms that predate the quota model. Every farm that signs
 * up through `/signup` buys a quota, and a farm holding ten slots while running seven was
 * shown seven vehicles' worth of money and charged ten. At the extreme, slots bought,
 * nothing added to the fleet yet, which is EVERY farm in the minutes after it pays, the
 * screen rendered R0,00 against a real invoice, and R0,00 is precisely the wrong price
 * this page's own header warns is the one a customer would never think to question.
 *
 * `null` means no quota was ever bought: no ceiling, billed on what is counted. It must
 * never be read as "no slots".
 */
export function billedUnits(
  sub: Pick<SubscriptionRow, "asset_quota"> | null | undefined,
  countedBillable: number,
): number {
  const quota = sub?.asset_quota;
  return typeof quota === "number" ? quota : countedBillable;
}

/**
 * The next charge, given the active price (or its absence), the billable vehicle count
 * and whether the seller is VAT-registered.
 *
 * `total = unit_price_incl × asset_count × months_charged`, the same arithmetic
 * `app.generate_billing_invoices` uses, so the estimate and the invoice agree. Pass
 * `billedUnits(sub, counted)` as `assetCount`, never the raw count.
 */
/** One full space for the period this price is for, as app.billing_space_period_cents; null where the price is quoted. */
export function spacePeriodCents(
  price: Pick<PriceRow, "per_vehicle_monthly_incl_cents" | "months_charged" | "period_price_incl_cents"> | null,
): number | null {
  if (price?.per_vehicle_monthly_incl_cents == null) return null;
  return price.period_price_incl_cents ?? price.per_vehicle_monthly_incl_cents * price.months_charged;
}

export function estimateNextCharge({
  price,
  assetCount,
  vatRegistered,
  subscription,
  on,
  equipmentInUse = 0,
  referralCreditBps = null,
}: {
  price: PriceRow | null;
  assetCount: number;
  /** Support equipment in use (20261114090300): charged beyond the plan's allowance. */
  equipmentInUse?: number;
  vatRegistered: boolean;
  /** The farm's own deal, if it has one. Omitted = list price. */
  subscription?: SubscriptionDiscount | null;
  /** The day the charge falls on; a deal that has ended by then does not apply. */
  on?: string;
  /**
   * A referral credit waiting for the next regular bill (its percent_bps), or none. The bill
   * takes the oldest free one (20261210100000); the screen passes that one.
   */
  referralCreditBps?: number | null;
}): Estimate {
  if (!price) return { kind: "unpriced" };
  const unit = price.per_vehicle_monthly_incl_cents;
  if (unit == null) return { kind: "bespoke", versionLabel: price.version_label };

  const months = price.months_charged;
  // The plan minimum, exactly as app.generate_billing_invoices applies it: the larger of
  // the billed units and the price's minimum (0 on the launch list).
  const counted = Math.max(0, assetCount);
  const billed = Math.max(counted, price.min_billed_slots ?? 0);
  const space = spacePeriodCents(price) ?? 0;
  const equipmentIncluded = price.equipment_included ?? 0;
  const equipmentUnit = price.equipment_period_incl_cents ?? 0;
  const inUse = Math.max(0, Math.floor(equipmentInUse));
  const equipmentCharged = price.equipment_period_incl_cents == null ? 0 : Math.max(0, inUse - equipmentIncluded);
  const equipmentCents = equipmentCharged * equipmentUnit;
  const gross = space * billed + equipmentCents;
  const discount = subscriptionDiscountCents(subscription ?? null, gross, on);
  const referral = referralCreditBps ? referralDiscountCents(gross, discount, referralCreditBps) : 0;
  const total = gross - discount - referral;
  // While `billing_settings.vat_registered` is false a DB trigger pins every invoice's
  // rate to zero, so showing the catalogue rate here would contradict the document that
  // actually gets raised. One boolean, and the whole VAT presentation follows it.
  const rate = vatRegistered ? price.vat_rate_bps : 0;
  return {
    kind: "priced",
    versionLabel: price.version_label,
    perVehicleInclCents: unit,
    assetCount: billed,
    atMinimum: billed > counted,
    monthsCharged: months,
    grossInclCents: gross,
    discountCents: discount,
    discountLabel: discount > 0
      ? (subscription?.discount_label ?? subscription?.discount_code ?? null)
      : null,
    referralCents: referral,
    totalInclCents: total,
    vatRateBps: rate,
    subtotalExVatCents: exVatCents(total, rate),
    vatCents: vatOfInclCents(total, rate),
    fullCents: space * billed,
    equipmentInUse: inUse,
    equipmentIncluded,
    equipmentCharged,
    equipmentUnitCents: equipmentUnit,
    equipmentCents,
  };
}

/**
 * The farm's own deal, as the screens read it.
 *
 * A Founding Farmer rate is a PERCENTAGE or an AMOUNT off each invoice, never both, and
 * `discount_until` null means for as long as they are a customer, which is what "locked
 * for life" means in `SCOPE.md` §12.
 */
export type SubscriptionDiscount = Pick<
  SubscriptionRow,
  "discount_percent_bps" | "discount_fixed_cents" | "discount_label" | "discount_until" | "discount_code"
>;

/**
 * What comes off this invoice, the TypeScript mirror of `app.billing_discount_cents`.
 *
 * The SQL is the authority: it runs inside `app.billing_derive_invoice_totals`, so it
 * decides what is actually billed. This exists so the SCREEN shows the same figure, and
 * `view.test.ts` pins the two together case by case. A screen and the engine disagreeing
 * about a price is the mistake that quoted a production farm R0,00 against a real R750,00
 * invoice, and it is the mistake this project has agreed never to repeat.
 *
 * Rounded half-away-from-zero, like `round()` on numeric in Postgres and `Math.round` here,
 * and never more than the invoice: a fixed discount larger than a small month's bill leaves
 * nothing owing rather than creating a negative one, and it does not roll over.
 */
export function subscriptionDiscountCents(
  sub: SubscriptionDiscount | null | undefined,
  grossCents: number,
  on?: string,
): number {
  if (!sub || grossCents <= 0) return 0;
  const day = on ?? isoDay(new Date());
  if (sub.discount_until && sub.discount_until < day) return 0;
  if (sub.discount_percent_bps != null) {
    return Math.min(Math.round((grossCents * sub.discount_percent_bps) / 10000), grossCents);
  }
  if (sub.discount_fixed_cents != null) return Math.min(sub.discount_fixed_cents, grossCents);
  return 0;
}

/** The Done-For-You agreement an owner has accepted, until the bill it starts with. */
export type AcceptedAgreement = {
  billing_period: string;
  space_period_incl_cents: number;
  min_spaces: number;
  assumed_full_assets: number;
  equipment_included: number;
  equipment_period_incl_cents: number;
  vat_rate_bps: number | null;
  effective_from: string;
};

/** What the next bill is raised on: the plan, term, price and spaces the account has on that day. */
export type RenewalTerms = {
  plan: string;
  period: string;
  price: PriceRow | null;
  /** Full spaces, before the price's own minimum (the estimate applies that). */
  units: number;
  /** Something already agreed starts with this bill, so it differs from the plan in force today. */
  booked: boolean;
};

/**
 * The next bill is raised on what is booked for that day, not on what the account has now. The nightly run first makes
 * the changes accepted for the renewal (`app.apply_pending_plan_changes`, `app.dfy_apply_due`) and only then raises
 * the bills. Until 31 Dec 2026 the screen priced the plan being left, so an owner who had booked a cheaper one read the
 * old amount beside their own booking.
 *
 * A booked plan that has no price on the day stays waiting, as it does in SQL.
 */
export function renewalTerms({
  sub,
  prices,
  invoices,
  counted,
  agreement = null,
  today = new Date(),
}: {
  sub: SubscriptionRow;
  prices: PriceRow[] | null | undefined;
  invoices: Pick<InvoiceRow, "status" | "price_version_label" | "plan" | "billing_period">[] | null | undefined;
  /** Full-space vehicles in use, with those of the sites billed through this account. */
  counted: number;
  agreement?: AcceptedAgreement | null;
  today?: Date;
}): RenewalTerms {
  const on = sub.next_billing_on;
  const lands = (day: string | null | undefined) => !!on && !!day && day <= on;
  // The price list of the day the bill is raised, which may start after today.
  const day = on && on > isoDay(today) ? new Date(`${on}T12:00:00`) : today;

  if (agreement && lands(agreement.effective_from)) {
    return {
      plan: "done_for_you",
      period: agreement.billing_period,
      price: {
        id: "agreement",
        version_label: "agreement",
        plan: "done_for_you",
        billing_period: agreement.billing_period,
        per_vehicle_monthly_incl_cents: agreement.space_period_incl_cents,
        months_charged: 1,
        vat_rate_bps: agreement.vat_rate_bps ?? 0,
        min_billed_slots: agreement.min_spaces,
        period_price_incl_cents: agreement.space_period_incl_cents,
        equipment_included: agreement.equipment_included,
        equipment_period_incl_cents: agreement.equipment_period_incl_cents,
        status: "retired",
        effective_from: agreement.effective_from,
        effective_to: null,
      },
      units: Math.max(sub.asset_quota ?? 0, agreement.min_spaces, agreement.assumed_full_assets, counted),
      booked: true,
    };
  }

  const quotaLands = sub.pending_quota != null && lands(sub.pending_quota_on);
  const units = quotaLands ? Math.max(sub.pending_quota as number, counted) : billedUnits(sub, counted);
  if (sub.pending_plan && lands(sub.pending_plan_on)) {
    const period = sub.pending_billing_period ?? sub.billing_period;
    const price = activePrice(prices, sub.pending_plan, period, day);
    if (price?.per_vehicle_monthly_incl_cents != null) {
      return { plan: sub.pending_plan, period, price, units, booked: true };
    }
  }
  return {
    plan: sub.plan,
    period: sub.billing_period,
    price: subscriptionPrice(sub, prices, invoices, day),
    units,
    booked: quotaLands,
  };
}

export type PricedEstimate = Extract<Estimate, { kind: "priced" }>;

/** The next bill as a whole: the plan, the storage that goes on the same invoice, and what is left to pay on it. */
export type NextBill = {
  storageCents: number;
  /** The plan and the storage. AI and voice use is only known when the bill is raised. */
  totalCents: number;
  /** How much of it the account's own credit pays. */
  creditCents: number;
  payCents: number;
  /** Only meaningful while a VAT rate applies. */
  subtotalExVatCents: number;
  vatCents: number;
};

/** The statuses whose next invoice takes the account's credit: `app.billing_invoice_spend_credit`. */
const SPENDS_CREDIT = new Set(["active", "trialing", "past_due", "grace", "non_renewing"]);

/**
 * What the card pays next. The invoice carries the month's storage blocks beside the plan (`app.billing_attach_storage`)
 * and is then paid from the account's credit first (`app.billing_invoice_spend_credit`), so a business with two blocks
 * and a credit was quoted an amount that was wrong in both directions.
 */
export function nextBill(
  estimate: PricedEstimate,
  { storageCents = 0, creditCents = 0, status = "active" }: { storageCents?: number; creditCents?: number; status?: string } = {},
): NextBill {
  const storage = Math.max(0, storageCents);
  const total = estimate.totalInclCents + storage;
  const credit = SPENDS_CREDIT.has(status) ? Math.min(Math.max(0, creditCents), total) : 0;
  return {
    storageCents: storage,
    totalCents: total,
    creditCents: credit,
    payCents: total - credit,
    subtotalExVatCents: exVatCents(total, estimate.vatRateBps),
    vatCents: vatOfInclCents(total, estimate.vatRateBps),
  };
}

/**
 * The next bill as the night's run will raise it: what it is raised on, what it comes to, and the day. The owner's page
 * and Rapid Rise's page about that owner both ask this, so a support call and a customer can never read two amounts.
 */
export function upcomingBill({
  sub, listPrice, prices, invoices, counted, equipment, agreement, vatRegistered, exempt, rewardBps, storageCents, creditCents,
}: {
  sub: SubscriptionRow | null;
  /** Without a subscription: today's price of the plan it is on. */
  listPrice: PriceRow | null;
  prices: PriceRow[];
  invoices: InvoiceRow[];
  /** Full spaces in use, with those of the sites billed through this account. */
  counted: number;
  equipment: number;
  agreement: AcceptedAgreement | null;
  vatRegistered: boolean;
  exempt: boolean;
  /** The oldest free referral credit, which the next regular bill takes. */
  rewardBps: number | null;
  storageCents: number;
  creditCents: number;
}): { terms: RenewalTerms | null; estimate: Estimate; next: NextCharge; bill: NextBill | null } {
  const terms = sub ? renewalTerms({ sub, prices, invoices, counted, agreement }) : null;
  // The subscription goes in because the business may have a deal, a Founding Farmer rate, or something agreed at a
  // kitchen table: the same rule runs in the database when the invoice is raised (`app.billing_discount_cents`), and
  // `view.test.ts` pins the two together.
  const estimate = estimateNextCharge({
    price: terms ? terms.price : listPrice,
    assetCount: terms?.units ?? counted,
    vatRegistered,
    subscription: sub,
    equipmentInUse: equipment,
    on: sub?.next_billing_on ?? undefined,
    referralCreditBps: rewardBps,
  });
  return {
    terms,
    estimate,
    next: nextChargeState(sub, estimate, exempt),
    bill: estimate.kind === "priced" ? nextBill(estimate, { storageCents, creditCents, status: sub?.status }) : null,
  };
}

/** One plan on one term, as it would be billed to this account. */
export type PlanChoice = {
  plan: SelfServicePlan;
  period: BillingPeriod;
  /** One full space for the period. */
  spaceCents: number;
  spaces: number;
  /** The plan bills more spaces than the account has. */
  atMinimum: boolean;
  /** The whole bill for the period: spaces and support equipment, after the account's own discount. */
  totalCents: number;
  /** What of that is support equipment beyond the plan's own, and what the discount took off. */
  equipmentCents: number;
  discountCents: number;
  current: boolean;
};

/**
 * The plans an owner can move to, each with what it would cost THIS account: its own price for the plan it is on, today's
 * list for every other. Changing plan was two dropdowns without a single price (31 Dec 2026). A plan or term without a
 * price is left out; what a change costs today is worked out by the engine before anything is accepted.
 */
export function planChoices({
  sub,
  plan: planNow = sub?.plan ?? "",
  period: periodNow = sub?.billing_period ?? "",
  price,
  prices,
  units,
  equipmentInUse,
  today = new Date(),
}: {
  /** Null for a business without a subscription: today's list, and the plan and term it is open on. */
  sub: (Pick<SubscriptionRow, "plan" | "billing_period" | "next_billing_on"> & SubscriptionDiscount) | null;
  plan?: string;
  period?: string;
  /** What the account pays now (`subscriptionPrice`). */
  price: PriceRow | null;
  prices: PriceRow[] | null | undefined;
  units: number;
  equipmentInUse: number;
  today?: Date;
}): PlanChoice[] {
  return SELF_SERVICE_PLANS.flatMap((plan) =>
    BILLING_PERIODS.flatMap((period): PlanChoice[] => {
      const current = plan === planNow && period === periodNow;
      const row = current ? price : activePrice(prices, plan, period, today);
      const bill = estimateNextCharge({
        price: row,
        assetCount: units,
        vatRegistered: false,
        subscription: sub,
        on: sub?.next_billing_on ?? undefined,
        equipmentInUse,
      });
      if (!row || bill.kind !== "priced" || bill.assetCount === 0) return [];
      return [{
        plan,
        period,
        spaceCents: bill.fullCents / bill.assetCount,
        spaces: bill.assetCount,
        atMinimum: bill.atMinimum,
        totalCents: bill.totalInclCents,
        equipmentCents: bill.equipmentCents,
        discountCents: bill.discountCents,
        current,
      }];
    }),
  );
}

/** Does anything on this screen need a VAT row? One test, used by every total. */
export function showsVat(vatRegistered: boolean, rateBps: number | null | undefined): boolean {
  return vatRegistered && (rateBps ?? 0) > 0;
}

// == What happens next, in words ==============================================

/**
 * The single most important line on the owner's screen: when money moves, or why it
 * will not. Returns a descriptor rather than a sentence so the page keeps every string
 * in the dictionaries.
 */
export type NextCharge =
  | { kind: "none" }
  | { kind: "unpriced" }
  | { kind: "trialEnds"; on: string }
  | { kind: "endsOn"; on: string }
  | { kind: "retryOn"; on: string }
  | { kind: "graceEndsOn"; on: string }
  | { kind: "dueOn"; on: string };

export function nextChargeState(
  sub: SubscriptionRow | null,
  estimate: Estimate,
  /** `farms.billing_exempt`: the invoice run moves the period on and raises nothing, so no date is a charge. */
  exempt = false,
): NextCharge {
  if (!sub || exempt) return { kind: "none" };
  if (sub.status === "cancelled") return { kind: "none" };
  if (sub.status === "non_renewing" || sub.cancel_at_period_end) {
    const on = sub.ended_on ?? sub.current_period_end;
    return on ? { kind: "endsOn", on } : { kind: "none" };
  }
  if (sub.status === "grace" && sub.grace_ends_on) {
    return { kind: "graceEndsOn", on: sub.grace_ends_on };
  }
  if (sub.status === "past_due" && sub.next_retry_on) {
    return { kind: "retryOn", on: sub.next_retry_on };
  }
  if (sub.status === "trialing" && sub.trial_ends_on) {
    return { kind: "trialEnds", on: sub.trial_ends_on };
  }
  // Everything below here is "a charge is coming", and with no confirmed price there
  // is no charge coming, whatever the date column says.
  if (estimate.kind !== "priced") return { kind: "unpriced" };
  return sub.next_billing_on ? { kind: "dueOn", on: sub.next_billing_on } : { kind: "none" };
}

/**
 * The calm explanation shown when something has gone wrong with a payment.
 *
 * Returns the tone and the i18n stem; the wording lives in the dictionaries because it
 * is the copy that matters most on this screen, a farmer reading it is already worried,
 * and the one thing they need told is that nothing has been deleted.
 */
export type AccountNotice = {
  tone: "info" | "warning" | "error";
  /** `billing.notice.<stem>Title` / `…Body` in the dictionaries. */
  stem: string;
  /** A payment is outstanding: say that nothing has been deleted, above the card with the button to pay. */
  offerRetry: boolean;
};

/**
 * The last day a business with a late payment works as usual. The lifecycle names only the end of its days of grace; the
 * gate also honours a longer day Rapid Rise gave it (app.farm_billing_gate_on), so an owner who had been given time was
 * told a day that no longer held (31 Dec 2026).
 */
export function graceLastDay(graceEndsOn: string | null | undefined, extendedUntil: string | null | undefined): string | null {
  return [graceEndsOn, extendedUntil].filter((on): on is string => !!on).sort().at(-1) ?? null;
}

/** A plan that was cancelled and still runs has a notice of its own, with the button that keeps it. */
export function accountNotice(sub: SubscriptionRow | null): AccountNotice | null {
  if (!sub) return null;
  switch (sub.status) {
    case "past_due":
      return { tone: "warning", stem: "pastDue", offerRetry: true };
    case "grace":
      return { tone: "warning", stem: "grace", offerRetry: true };
    case "downgraded":
      return { tone: "error", stem: "downgraded", offerRetry: true };
    case "cancelled":
      return { tone: "info", stem: "cancelled", offerRetry: false };
    case "trialing":
      return { tone: "info", stem: "trialing", offerRetry: false };
    default:
      return null;
  }
}

// == The first answer on the owner's screen ====================================

/**
 * How much, and when: what people open `/billing` to ask. It computes NO new figure, every number is one the page already
 * holds; the only decision made here is which of them is the answer, and that is the part worth a test.
 *
 *  - `checking` beats everything. An attempt the provider has not answered blocks every
 *    other attempt on that bill, and an amount beside it would read as an invitation to pay
 *    it, the one action that takes the money twice.
 *  - `owed` beats the estimate. With a bill outstanding, a retry charges THAT bill's
 *    balance, and after a failed pro-rata charge that is not the renewal figure. Quoting
 *    the estimate there would be the screen and the engine disagreeing about one number.
 *  - `covered` when a bill is coming and the account's credit or its own deal pays all of
 *    it. Said in words for the same reason as `nothing`.
 *  - `nothing` whenever no charge is coming: no subscription, a cancellation taken effect
 *    or waiting on the period end, or no confirmed price. Never an amount of zero, R0,00
 *    is the one wrong price a customer would not think to question.
 */
export type ChargeSummary =
  | { kind: "checking" }
  | { kind: "owed"; cents: number; invoiceRef: string }
  | { kind: "next"; cents: number }
  | { kind: "covered" }
  | { kind: "nothing" };

export function chargeSummary(
  next: NextCharge,
  estimate: Estimate,
  offer: RetryOffer,
  /** What is left to pay on the next bill (`nextBill`), when more than the plan is on it. */
  payCents?: number,
): ChargeSummary {
  if (offer.kind === "blocked") return { kind: "checking" };
  if (offer.kind === "offer") return { kind: "owed", cents: offer.amountCents, invoiceRef: offer.invoice.invoice_ref };
  if (next.kind === "none" || next.kind === "endsOn" || next.kind === "unpriced") return { kind: "nothing" };
  if (estimate.kind !== "priced") return { kind: "nothing" };
  const cents = payCents ?? estimate.totalInclCents;
  return cents > 0 ? { kind: "next", cents } : { kind: "covered" };
}

// == Small formatting decisions, made once ====================================

/**
 * What is still owed on an invoice, never below zero (a refund is its own row).
 *
 * A `void` bill was raised in error and an `uncollectible` one has been given up on, so
 * neither is owed, the rule the partner side already applies to a written-off document
 * (`outstandingCents` in `partner-docs.ts`: "that is the whole point of writing it off").
 * Without it, a voided bill sat in the history in amber reading "R730,00 outstanding"
 * beside its own "Voided" badge. The payment paths never saw the difference: they only
 * ever consider `open` and `draft` bills.
 */
export function outstandingCents(
  inv: Pick<InvoiceRow, "total_incl_cents" | "amount_paid_cents" | "status">,
): number {
  if (inv.status === "void" || inv.status === "uncollectible") return 0;
  return Math.max(0, inv.total_incl_cents - inv.amount_paid_cents);
}

/**
 * Which documents a row of the invoice history may offer.
 *
 * Two documents, and they are not interchangeable. The RECEIPT says "Paid in full", so it
 * exists only for a `paid` invoice, handing it over for money that has not arrived would
 * be a false record of payment. The INVOICE is the bill, and it is what somebody needs in
 * order to pay, so it is offered for anything actually issued: not a `draft`, which nobody
 * has decided to charge, and not a `void`, which was withdrawn.
 *
 * The PDF routes refuse the same cases (`billing-not-paid`, `billing-not-issued`,
 * `billing-voided`); this is only the affordance. It lives here because the history renders
 * twice, a card list on a phone, a table from `sm:` up, and the two must never offer
 * different documents for the same row.
 */
export function invoiceDocuments(status: string): { receipt: boolean; invoice: boolean } {
  return { receipt: status === "paid", invoice: status !== "draft" && status !== "void" };
}

/**
 * A card's expiry as `MM/YY`, or null when the provider gave us neither.
 *
 * Never `toLocaleString` and never a Date, these arrive from Paystack as text and are
 * displayed as text; parsing them into a date only invents a timezone question.
 */
export function cardExpiry(month: string | null, year: string | null): string | null {
  if (!month && !year) return null;
  const mm = (month ?? "").padStart(2, "0").slice(-2);
  const yy = (year ?? "").slice(-2);
  if (!mm.trim() || !yy.trim()) return null;
  return `${mm}/${yy}`;
}

/**
 * How far ahead the warning starts.
 *
 * 45 days, because that is what `app.billing_cards_expiring` uses (20260909120000) and
 * what the nightly cron passes it. A screen warning on a different horizon from the email
 * would be a second opinion, and a farmer holding both would have no way to tell which one
 * is the product's.
 */
export const CARD_EXPIRY_WINDOW_DAYS = 45;

/**
 * What the stored card's expiry date means today.
 *
 * `quiet` is deliberately one case rather than several. There are five separate reasons to
 * say nothing, no card, no subscription, a subscription that will never be charged again,
 * a card that is not the one that WOULD be charged, and a date the provider sent that we
 * cannot read, and none of them is something to put on a farmer's screen. The SQL engine
 * makes exactly the same five silences, by omitting the row from its result.
 */
export type CardExpiryState =
  | { kind: "quiet" }
  | { kind: "fine"; on: string; daysLeft: number }
  | { kind: "soon"; on: string; daysLeft: number }
  | { kind: "expired"; on: string; daysLeft: number };

/**
 * The last day of the month printed on the card, as an ISO date.
 *
 * "12/28" means the END of December to a card network. Reading it as the 1st would nag a
 * farmer for a month about a card that is still perfectly good, which is why
 * `app.billing_card_expiry_on` says the same thing in SQL and section (o) of the billing
 * suite pins it. Null for anything unreadable: provider data is text and may be anything,
 * and a card whose date we cannot read is one to stay quiet about, not to throw over.
 */
export function cardExpiryOn(month: string | null, year: string | null): string | null {
  if (month == null || year == null) return null;
  if (!/^[0-9]{1,2}$/.test(month) || !/^([0-9]{2}|[0-9]{4})$/.test(year)) return null;
  const m = Number(month);
  if (m < 1 || m > 12) return null;
  // Paystack sends four digits; two digits are read as this century, the only reading that
  // is not absurd for a payment card.
  const y = Number(year) < 100 ? 2000 + Number(year) : Number(year);
  // Day 0 of the NEXT month is the last day of this one, so February needs no leap rule.
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`, both ISO dates. Null if either is unreadable. */
function daysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Should this screen warn about the card, and how loudly.
 *
 * Every condition here is copied from `app.billing_cards_expiring`, and the copying is the
 * point, the two must agree or the email and the page become two opinions:
 *
 *  - only the card the subscription would ACTUALLY be charged on
 *    (`default_payment_method_id`, which is what every charging shortlist joins on;
 *    `billing_payment_methods.is_default` is a display flag and is not that);
 *  - only an active, reusable, un-removed card;
 *  - only while a charge is still coming, `cancelled` is not warned about, because a
 *    subscription that will never be charged again does not care what its card does.
 *
 * `today` is passed in rather than read, so this stays pure and the arithmetic is testable
 * on a fixed date instead of on whatever day the suite happens to run, the flakiness that
 * tripped suite section (o) on 11 September.
 */
export function cardExpiryState(
  card: PaymentMethodRow | null,
  sub: SubscriptionRow | null,
  today: string,
  withinDays: number = CARD_EXPIRY_WINDOW_DAYS,
): CardExpiryState {
  if (!card || !sub) return { kind: "quiet" };
  if (!CARD_EXPIRY_WARNED_STATUSES.has(sub.status)) return { kind: "quiet" };
  if (sub.default_payment_method_id !== card.id) return { kind: "quiet" };
  if (card.status !== "active" || card.removed_at || !card.reusable) return { kind: "quiet" };

  const on = cardExpiryOn(card.exp_month, card.exp_year);
  if (!on) return { kind: "quiet" };

  const daysLeft = daysBetween(today, on);
  if (daysLeft == null) return { kind: "quiet" };
  if (daysLeft < 0) return { kind: "expired", on, daysLeft };
  return daysLeft <= Math.max(withinDays, 0)
    ? { kind: "soon", on, daysLeft }
    : { kind: "fine", on, daysLeft };
}

/**
 * The subscription statuses worth warning about, copied from the engine's own `in` list.
 *
 * `cancelled` and `downgraded` are absent for opposite reasons: a cancelled subscription
 * is not going to be charged again, and a downgraded one is already being told something
 * far more urgent by the dunning notice at the top of the same screen.
 */
const CARD_EXPIRY_WARNED_STATUSES = new Set([
  "trialing",
  "active",
  "past_due",
  "grace",
  "non_renewing",
]);

/** The card brand as a word, capitalised for display. Falls back to nothing. */
export function cardBrandLabel(brand: string | null): string | null {
  if (!brand) return null;
  const b = brand.trim();
  if (!b) return null;
  return b.charAt(0).toUpperCase() + b.slice(1);
}

/** The cards a farm may actually be charged on: active, reusable, not removed. */
function usableCards(rows: PaymentMethodRow[] | null | undefined): PaymentMethodRow[] {
  return (rows ?? []).filter((r) => r.status === "active" && !r.removed_at);
}

/** The default card, else the newest usable one, else null. */
export function primaryCard(rows: PaymentMethodRow[] | null | undefined): PaymentMethodRow | null {
  const usable = usableCards(rows);
  return usable.find((r) => r.is_default) ?? usable[0] ?? null;
}

/**
 * The one attempt that blocks every other attempt on an invoice.
 *
 * `pending` or `unknown` means the provider has not answered, recovery is verifying
 * THAT reference, never charging again, so a screen offering "try again" beside one of
 * these would be offering the exact thing that takes money twice.
 */
function blockingAttempt(
  attempts: AttemptRow[] | null | undefined,
  invoiceId: string,
): AttemptRow | null {
  return (
    (attempts ?? []).find(
      (a) => a.invoice_id === invoiceId && (a.status === "pending" || a.status === "unknown"),
    ) ?? null
  );
}

/**
 * The invoice a "pay now" / "try again" button acts on, by the server's own rule (`openInvoiceForFarm` in service.ts):
 * open, still owed, the earliest due first.
 *
 * Not a once-off service invoice (20261029110000) and not the price of a change (20261115110000): no button behind this
 * offer pays either. Not one that has money paid back on it: it stands open again and is deliberately not owed. And not a
 * draft, which nobody has been asked to pay. Until 31 Dec 2026 the screen offered the last three, and the button behind
 * the offer paid another invoice or said there was nothing to pay.
 */
export function payableInvoice(
  invoices: InvoiceRow[] | null | undefined,
  payments?: Pick<PaymentRow, "invoice_id" | "amount_incl_cents">[] | null,
): InvoiceRow | null {
  const refunded = new Set((payments ?? []).filter((p) => p.amount_incl_cents < 0).map((p) => p.invoice_id));
  const owed = (invoices ?? []).filter(
    (i) => i.status === "open" && i.kind !== "service" && i.kind !== "change" && !refunded.has(i.id) && outstandingCents(i) > 0,
  );
  const due = (i: InvoiceRow) => i.due_on ?? "9999-12-31";
  owed.sort((a, b) => due(a).localeCompare(due(b)) || a.period_start.localeCompare(b.period_start));
  return owed[0] ?? null;
}

/** Subscriptions an administrator should look at first. Worst first, as the app does.
 *  `suspended` (20261029090000) is the worst of all, a farm that can only pay and
 *  download; unranked it fell to 9 and sorted below `cancelled` (release-2). */
const ADMIN_ORDER: Record<string, number> = {
  suspended: 0,
  downgraded: 1,
  grace: 2,
  past_due: 3,
  pending: 4,
  trialing: 5,
  active: 6,
  non_renewing: 7,
  cancelled: 8,
};

export function adminRank(status: string): number {
  return ADMIN_ORDER[status] ?? 9;
}

/**
 * Whether "Keep open" means anything for a subscription in this state (app-8).
 *
 * `app.farm_billing_gate` answers `pending` for a sign-up that has not paid and `closed`
 * for a cancelled one BEFORE it reads `access_extended_until`, so keeping either open saved
 * "access extended" and changed nothing. A downgrade is the old non-payment state, which
 * the gate does not stop either. The database refuses them too; the dialog is not offered.
 *
 * Nor for a farm the gate closes from its own row (review round 5, finding app-3): ended
 * (`cancelled`), or held by Rapid Rise (`suspended` for anything but billing). The
 * extension was saved for those too and never read.
 */
export function offersKeepOpen(
  status: string,
  farm?: Pick<FarmBillingRow, "status" | "suspended_for"> | null,
): boolean {
  if (status === "pending" || status === "cancelled" || status === "downgraded") return false;
  if (farm?.status === "cancelled") return false;
  if (farm?.status === "suspended" && farm.suspended_for !== "billing") return false;
  return true;
}

/** True when the commercial plan and the effective plan have parted company. */
export function planDiverged(
  sub: Pick<SubscriptionRow, "plan">,
  effectivePlan: string | null | undefined,
): boolean {
  return !!effectivePlan && effectivePlan !== sub.plan;
}

// == Column lists for the tables the screens read alongside billing ===========

/**
 * The price catalogue, as the screens read it.
 *
 * Enumerated rather than `*` for the same reason as everything else here: a column
 * added to this table later should have to be asked for. `notes` is deliberately absent
 *, it is an internal remark about a price generation, not something to put in front of
 * the customer it prices.
 */
export const PRICE_COLUMNS =
  "id, version_label, plan, billing_period, per_vehicle_monthly_incl_cents, " +
  "months_charged, vat_rate_bps, min_billed_slots, period_price_incl_cents, equipment_included, " +
  "equipment_period_incl_cents, status, effective_from, effective_to";

/**
 * The seller's own settings. `authenticated` may read this table in full, they are our
 * company details and they appear on the customer's own invoice, but the screens want
 * only the handful of fields that change what is rendered.
 *
 * NOTE the primary key is a uuid and the one-row invariant is carried by a separate
 * `singleton boolean` (pinned true by a check constraint, unique-indexed). So the query
 * is `.eq("singleton", true)`, never a filter on `id`.
 */
export const SETTINGS_COLUMNS =
  "vat_registered, vat_rate_bps, legal_name, support_email, billing_email, payment_terms_days, " +
  "trial_days, grace_days, grace_retry_days, retry_offsets_days, downgrade_to_plan";

/**
 * The farm row, for the EFFECTIVE plan.
 *
 * `farms.plan` is what every entitlement gate resolves from; `billing_subscriptions.plan`
 * is what the farm bought. They part company only while a farm is downgraded for
 * non-payment, and the administrator's screen has to show both at once, so the farm row
 * is read separately rather than inferred from the subscription.
 */
// `billing_address` is read so /billing can tell a customer their invoices are going out
// without one. Every invoice FREEZES these details at issue, so a blank address stays
// blank on that document for ever, which is why it is worth saying before the next bill
// rather than after.
export const FARM_BILLING_COLUMNS =
  "id, name, plan, billing_period, status, asset_count, billing_address, billing_exempt, billed_through";

export type FarmBillingRow = {
  id: string;
  name: string;
  plan: string;
  billing_period: string;
  status: string;
  asset_count: number;
  /** Null means invoices are going out with no address on them. */
  billing_address: string | null;
  /** Rapid Rise charges this business nothing (docs/BILLING.md): its period moves on and no bill is raised. */
  billing_exempt?: boolean;
  /** The main site whose subscription covers this one. */
  billed_through?: string | null;
  /** A farm Rapid Rise tests or demos with: never a customer, so in no total (20261014110000).
   * Read by the billing console only (it selects it on top of FARM_BILLING_COLUMNS), so the
   * farm's own billing page never depends on the column. */
  is_test?: boolean;
  /** Why a suspended farm is stopped: `billing` (paused until paid) or null (a Rapid Rise
   * hold). Read by the billing console only, like is_test. */
  suspended_for?: string | null;
};

// == The billable count, and the sentence that explains it ====================

export type AssetBreakdown = { total: number; billable: number; notCounted: number };

/**
 * What is being counted, what is not, and the total, from the farm's own machine
 * statuses.
 *
 * The rule is `pricing.ts`'s `billableAssetCount`, which is `app.billable_asset_count`'s,
 * which is `app.recount_farm_assets`'s (0251). Counting here rather than reading
 * `farms.asset_count` is deliberate: a bill has to be able to say "37 counted, 4 not",
 * and a single maintained integer cannot say the second half. The two agree, because the
 * trigger applies the same rule; if they ever stop agreeing, the number that shows its
 * working is the one worth trusting.
 */
export function assetBreakdown(statuses: readonly string[]): AssetBreakdown {
  const billable = billableAssetCount(statuses);
  return { total: statuses.length, billable, notCounted: statuses.length - billable };
}

// == Grouping, so a row can show what happened to it ==========================

/** Every payment recorded against one invoice, newest first. */
export function paymentsFor(
  payments: PaymentRow[] | null | undefined,
  invoiceId: string,
): PaymentRow[] {
  return (payments ?? [])
    .filter((p) => p.invoice_id === invoiceId)
    .sort((a, b) => b.paid_at.localeCompare(a.paid_at));
}

/**
 * Attempts somebody has to look at before anything else can happen on their invoice.
 *
 * `unknown` first and oldest first, because an `unknown` attempt BLOCKS its invoice
 * entirely: the provider never told us whether the money moved, so the only safe
 * recovery is verifying that exact reference. A `pending` row is the same shape of
 * problem, one step earlier.
 */
export function reconcileQueue(attempts: AttemptRow[] | null | undefined): AttemptRow[] {
  return (attempts ?? [])
    .filter((a) => a.status === "unknown" || a.status === "pending")
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "unknown" ? -1 : 1;
      return a.requested_at.localeCompare(b.requested_at);
    });
}

/**
 * Whether a "try the payment again" button may be offered, and if not, what is in the
 * way, so the screen can say so instead of showing a button that always fails.
 *
 * The middle test is the one that matters. An attempt still in flight means the provider
 * has not told us whether the money moved; a retry beside it is the exact button that
 * takes a farmer's money twice. The database refuses it anyway
 * (`billing_payment_attempts_inflight_uq`), which is what makes the refusal safe, but a
 * screen that offers it is still lying about what will happen.
 */
export type RetryOffer =
  | { kind: "offer"; invoice: InvoiceRow; amountCents: number }
  /**
   * `resume`: a payment page somebody opened and did not finish. Going back to it is safe and is the way on:
   * `beginCheckout` hands out the SAME page while it is fresh, and asks Paystack about an older one before it starts
   * another (`resolveStaleCheckout`). Until 31 Dec 2026 closing that tab left the owner reading "we are waiting on the
   * bank" with nothing to press until the night's run.
   */
  | { kind: "blocked"; by: AttemptRow; resume: boolean }
  | { kind: "none" };

export function retryOffer(
  invoice: InvoiceRow | null,
  attempts: AttemptRow[] | null | undefined,
): RetryOffer {
  if (!invoice) return { kind: "none" };
  const blocking = blockingAttempt(attempts, invoice.id);
  if (blocking) {
    return { kind: "blocked", by: blocking, resume: blocking.status === "pending" && blocking.kind === "initial_checkout" };
  }
  const owed = outstandingCents(invoice);
  if (owed <= 0) return { kind: "none" };
  return { kind: "offer", invoice, amountCents: owed };
}

// == The administrator's list =================================================

/**
 * One row of `/admin/billing`: the subscription, the farm it belongs to, and whether the
 * two plans have parted company.
 *
 * A subscription whose farm row is missing is KEPT rather than dropped. It should not
 * happen, `farm_id` is a NOT NULL foreign key, but an administrator's list exists
 * precisely to show the state nobody expected, and quietly filtering a row out of a
 * billing console is how a farm stops being chased.
 */
export type AdminBillingRow = {
  sub: SubscriptionRow;
  farm: FarmBillingRow | null;
  /** `farms.plan`, what the entitlement gates actually honour. */
  effectivePlan: string | null;
  /** True when the effective plan is not the plan they bought (a non-payment downgrade). */
  diverged: boolean;
};

export function adminBillingRows(
  subs: SubscriptionRow[] | null | undefined,
  farms: FarmBillingRow[] | null | undefined,
): AdminBillingRow[] {
  const byId = new Map((farms ?? []).map((f) => [f.id, f]));
  const rows: AdminBillingRow[] = (subs ?? []).map((sub) => {
    const farm = byId.get(sub.farm_id) ?? null;
    const effectivePlan = farm?.plan ?? null;
    return { sub, farm, effectivePlan, diverged: planDiverged(sub, effectivePlan) };
  });
  // Worst first, as every ranked list in this app orders itself; then by name, so the
  // order is stable between renders rather than however Postgres happened to feel.
  rows.sort((a, b) => {
    const r = adminRank(a.sub.status) - adminRank(b.sub.status);
    if (r !== 0) return r;
    return (a.farm?.name ?? "").localeCompare(b.farm?.name ?? "");
  });
  return rows;
}

/** How many of the listed subscriptions are in each state worth a headline. Test farms
 * stay listed, so they can be opened, but are not counted. A paused farm has its own
 * figure (release-2): it was in none, so the farms Rapid Rise most needs to chase were
 * the ones the headline never mentioned. */
export function adminTotals(rows: AdminBillingRow[]): {
  all: number;
  suspended: number;
  failing: number;
  downgraded: number;
  trialing: number;
} {
  const counted = rows.filter((r) => !r.farm?.is_test);
  return {
    all: counted.length,
    suspended: counted.filter((r) => r.sub.status === "suspended").length,
    failing: counted.filter((r) => r.sub.status === "past_due" || r.sub.status === "grace").length,
    downgraded: counted.filter((r) => r.sub.status === "downgraded").length,
    trialing: counted.filter((r) => r.sub.status === "trialing").length,
  };
}

/**
 * Farms that are not on a subscription yet.
 *
 * These are invisible on the list above, which is built from subscriptions, so before
 * this existed, a farm with no subscription simply did not appear on the billing console
 * at all, and nothing in the product could put one there. `beginCheckout` refuses with
 * `billing-no-subscription`, so such a farm could never start paying.
 *
 * Deliberately derived from the two lists the page has already loaded rather than a third
 * query: an administrator opening this screen has asked for the state of billing, and the
 * farms missing from it are part of that answer.
 *
 * A non-active farm is EXCLUDED. Signing up a suspended or closed farm is not an
 * oversight to be corrected with one click; it is a decision that belongs on the farm's
 * own admin page, where the status can be changed first.
 *
 * Nor one whose bill goes to a main site, or that Rapid Rise does not charge (31 Dec 2026): each was listed as a business
 * that "cannot pay yet", with a button that would have billed it a second time. `farmsWithoutOwnBill` names those.
 */
export function farmsWithoutSubscription(
  subs: SubscriptionRow[] | null | undefined,
  farms: FarmBillingRow[] | null | undefined,
): FarmBillingRow[] {
  const covered = new Set((subs ?? []).map((s) => s.farm_id));
  return (farms ?? [])
    // A test farm is never meant to pay, so it is not a farm missing a subscription.
    .filter((f) => !covered.has(f.id) && f.status === "active" && !f.is_test && !f.billed_through && !f.billing_exempt)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The businesses with no bill of their own and nothing to correct: another site pays, or Rapid Rise charges nothing. */
export function farmsWithoutOwnBill(
  subs: SubscriptionRow[] | null | undefined,
  farms: FarmBillingRow[] | null | undefined,
): FarmBillingRow[] {
  const covered = new Set((subs ?? []).map((s) => s.farm_id));
  return (farms ?? [])
    .filter((f) => !covered.has(f.id) && !f.is_test && (!!f.billed_through || !!f.billing_exempt))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type Owed = {
  cents: number;
  invoices: number;
  /** The earliest day one of them is due. */
  due: string | null;
};

/**
 * What each business owes on the bills it was sent. A bill with money paid back on it stands open again and is not owed
 * (`payableInvoice` leaves it out too), so its id goes in `refunded`.
 */
export function owedByFarm(
  invoices: Pick<InvoiceRow, "id" | "farm_id" | "status" | "total_incl_cents" | "amount_paid_cents" | "due_on">[] | null | undefined,
  refunded: ReadonlySet<string> = new Set(),
): Map<string, Owed> {
  const out = new Map<string, Owed>();
  for (const i of invoices ?? []) {
    const cents = i.status === "open" && !refunded.has(i.id) ? outstandingCents(i) : 0;
    if (cents <= 0) continue;
    const so = out.get(i.farm_id) ?? { cents: 0, invoices: 0, due: null };
    out.set(i.farm_id, {
      cents: so.cents + cents,
      invoices: so.invoices + 1,
      due: so.due && i.due_on ? (i.due_on < so.due ? i.due_on : so.due) : so.due ?? i.due_on ?? null,
    });
  }
  return out;
}

/**
 * Is there any price at all that could be charged today?
 *
 * False when no price is live (an environment whose catalogue was never seeded, or a
 * plan that is quoted). Both screens lead with that fact rather than rendering a total of
 * R0,00, the one wrong number a customer would never think to question.
 */
export function anyActivePrice(rows: PriceRow[] | null | undefined, today = new Date()): boolean {
  const day = isoDay(today);
  return (rows ?? []).some(
    (r) =>
      r.status === "active" &&
      r.per_vehicle_monthly_incl_cents != null &&
      !(r.effective_from && r.effective_from > day) &&
      !(r.effective_to && r.effective_to < day),
  );
}

// == What just happened, in the reader's own words ============================

/** A `?saved=` outcome, resolved to a dictionary key and the tone it should carry. */
export type SavedNotice = { key: string; tone: "success" | "info" };

/**
 * Turn a `?saved=` code into something worth reading.
 *
 * Every billing action already reports WHICH of several things happened: a change made,
 * booked for the renewal or waiting for its payment; a payment taken, or merely being
 * checked. All of it was thrown away by a single `t("ui.savedChanges")`, so a farmer
 * could not tell whether they had just been charged.
 *
 * `checking` is deliberately INFO and not success. It means an attempt settled `unknown`
 * and the reconciler has it, telling somebody their payment went through when we do not
 * yet know is how they end up paying twice.
 *
 * An unknown code falls back to the generic sentence rather than rendering the code, and
 * `null` means nothing to show at all.
 */
export function savedNotice(code: string | null | undefined): SavedNotice | null {
  switch ((code ?? "").trim()) {
    case "":
      return null;
    case "no-change":
      return { key: "billing.savedNoChange", tone: "info" };
    case "paid":
      return { key: "billing.savedPaid", tone: "success" };
    case "checking":
      return { key: "billing.savedChecking", tone: "info" };
    case "cancelling":
      return { key: "billing.savedCancelling", tone: "info" };
    case "cancelled":
      return { key: "billing.savedCancelled", tone: "info" };
    case "resumed":
      return { key: "billing.savedResumed", tone: "success" };
    // Success, and therefore a toast: the card was removed, which is what was asked. What that means for the next bill
    // does not depend on this message staying up: the card with the bill says it for as long as it is true.
    case "card-removed":
      return { key: "billing.savedCardRemoved", tone: "success" };
    // Mid-period changes (20261115110000). Made, it is a confirmation the page then shows;
    // scheduled, waiting for its payment, credited or cancelled, it stays put, because the
    // money or the date it names is what the owner has to be able to read again.
    case "change-made":
      return { key: "billing.savedChangeMade", tone: "success" };
    // Automatic storage blocks switched on or off (20261118120000).
    case "storage-auto-on":
      return { key: "billing.savedStorageAutoOn", tone: "info" };
    case "storage-auto-off":
      return { key: "billing.savedStorageAutoOff", tone: "success" };
    case "change-scheduled":
      return { key: "billing.savedChangeScheduled", tone: "info" };
    case "change-awaiting":
      return { key: "billing.savedChangeAwaiting", tone: "info" };
    case "change-credited":
      return { key: "billing.savedChangeCredited", tone: "info" };
    case "change-cancelled":
      return { key: "billing.savedChangeCancelled", tone: "info" };
    // Services from Rapid Rise (20261120100000): accepted, and the page shows what happens next.
    case "agreement-accepted":
      return { key: "billing.savedAgreementAccepted", tone: "success" };
    case "order-accepted":
      return { key: "billing.savedOrderAccepted", tone: "success" };

    // == Rapid Rise's own screen. Same resolver on purpose: two screens describing one
    //    outcome in two ways is how a support call and a customer stop agreeing. ==
    case "plan":
      return { key: "adminBilling.savedPlanNow", tone: "success" };
    case "plan-unchanged":
      return { key: "adminBilling.savedPlanUnchanged", tone: "info" };
    // In our words: until 31 Dec 2026 this one read "You stay on your current plan", said to the person who changed it.
    case "plan-scheduled":
      return { key: "adminBilling.savedPlanScheduled", tone: "info" };
    case "charged":
      return { key: "adminBilling.savedCharged", tone: "success" };
    case "subscription":
      return { key: "adminBilling.savedSubscription", tone: "success" };
    // The EFT details customers see on /activate (20261105100000).
    case "eft":
      return { key: "adminBilling.savedEft", tone: "success" };
    // A larger customer's quote request, moved on or answered.
    case "quote":
      return { key: "adminBilling.savedQuote", tone: "success" };
    case "reconciled-paid":
      return { key: "adminBilling.savedReconciledPaid", tone: "success" };
    case "reconciled-closed":
      return { key: "adminBilling.savedReconciledClosed", tone: "info" };
    case "reconciled-open":
      return { key: "adminBilling.savedReconciledOpen", tone: "info" };
    // A deal given or taken away (20260920150000). `info`, not `success`, and therefore a
    // banner that stays put rather than a toast that clears: this changes what a farm pays
    // from their next invoice, and the person who did it should still be able to read what
    // they did while they look at the row to check it.
    case "discount":
      return { key: "adminBilling.savedDiscount", tone: "info" };
    case "discount-cleared":
      return { key: "adminBilling.savedDiscountCleared", tone: "info" };
    // Stays put: it changes when a farm is stopped, and the admin should read what they did.
    case "access-extended":
      return { key: "adminBilling.savedAccessExtended", tone: "info" };
    // Money recorded or taken back by hand: stays put, so the admin can check the row.
    case "payment-recorded":
      return { key: "adminBilling.savedPaymentRecorded", tone: "info" };
    case "payment-reversed":
      return { key: "adminBilling.savedPaymentReversed", tone: "info" };
    case "service-invoice":
      return { key: "adminBilling.savedServiceInvoice", tone: "info" };

    default:
      return { key: "ui.savedChanges", tone: "success" };
  }
}

/**
 * May this outcome clear itself?
 *
 * `success` is a confirmation, the thing asked for happened, and the page now shows it -
 * so it goes to a toast rather than a banner that shoves the whole page down on every
 * action. Everything else stays put as a `Flash`. Above all `checking`: "we are checking
 * that payment with the bank … do not pay again" is the sentence that stops somebody
 * paying twice, and it must not disappear on a timer while it is still true. The same goes
 * for anything merely SCHEDULED, which nothing else on the page yet shows.
 *
 * Decided from the tone, never from the code, so `savedNotice`'s rule that money which has
 * not landed is never a success carries straight through to what may vanish.
 */
export function savedIsTransient(notice: SavedNotice): boolean {
  return notice.tone === "success";
}

// == Mid-period changes (20261115110000) ======================================

/** The quote columns the owner's screen reads (RLS: the payer and Rapid Rise only). */
export const QUOTE_COLUMNS =
  "id, subscription_id, change, mode, status, from_plan, from_period, from_full, from_equipment_extra, " +
  "full_in_use, equipment_in_use, period_end, to_plan, to_period, to_full, to_equipment_extra, " +
  "days_remaining, days_in_period, charge_now_cents, credit_now_cents, current_renewal_cents, " +
  "next_renewal_cents, effective_on, expires_at, payment_due_by, invoice_id, detail, created_at, accepted_at, " +
  "from_storage_blocks, to_storage_blocks";

export type QuoteRow = {
  id: string;
  subscription_id: string;
  change: "capacity" | "plan" | "storage";
  /** A change of storage blocks (20261118120100): the blocks held and asked for. */
  from_storage_blocks?: number | null;
  to_storage_blocks?: number | null;
  mode: "now" | "renewal";
  status: "quoted" | "awaiting_payment" | "scheduled" | "applied" | "credited" | "cancelled" | "expired" | "superseded";
  from_plan: string;
  from_period: string;
  from_full: number | null;
  from_equipment_extra: number;
  full_in_use: number;
  equipment_in_use: number;
  period_end: string | null;
  to_plan: string;
  to_period: string;
  to_full: number | null;
  to_equipment_extra: number;
  days_remaining: number;
  days_in_period: number;
  charge_now_cents: number;
  credit_now_cents: number;
  current_renewal_cents: number | null;
  next_renewal_cents: number | null;
  effective_on: string;
  expires_at: string;
  payment_due_by: string | null;
  invoice_id: string | null;
  detail: { money?: { pay_now_cents?: number; credit_balance_cents?: number; waived_cents?: number } } | null;
  created_at: string;
  accepted_at: string | null;
};

/** A quote the owner can still accept: not yet accepted and not past its time. */
export function quoteOpen(q: Pick<QuoteRow, "status" | "expires_at">, now: Date = new Date()): boolean {
  return q.status === "quoted" && Date.parse(q.expires_at) > now.getTime();
}

/**
 * What the owner pays today for an accepted change, after the credit the account holds. The
 * engine stored it on the quote; this only reads it, falling back to the full charge.
 */
export function quotePayNow(q: Pick<QuoteRow, "charge_now_cents" | "detail">): number {
  const v = q.detail?.money?.pay_now_cents;
  return typeof v === "number" && v >= 0 ? v : q.charge_now_cents;
}