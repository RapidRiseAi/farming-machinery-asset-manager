import { providerForFarm } from "./routing";
/**
 * SaaS billing, the service-role data layer.
 *
 * Everything in this file runs with the service key. `billing_*` tables grant the
 * browser SELECT only (and `billing_payment_methods` withholds the credential columns at
 * the COLUMN level), so every write in the billing system passes through here after a
 * route or action has already re-checked the caller's role.
 *
 * == Why these are RPC names and not `app.*` calls ============================
 * PostgREST exposes `public` and `graphql_public` only; a call into schema `app` answers
 * PGRST106. Every engine function the migrations define lives in `app`, so the ones the
 * worker needs are reached through thin `public.*` wrappers, exactly as the fourteen
 * nightly engines already are. `BILLING_RPC` is the single place those names appear, so
 * a rename is one edit rather than a hunt.
 *
 * That gap was real and shipped: `app.due_billing_charges`, `app.claim_billing_charge`,
 * `app.settle_billing_attempt` and `app.generate_billing_invoices(uuid)` went out with no
 * `public.*` wrapper at all, so every call on the charging path answered PGRST202 and the
 * whole feature was unreachable. Migration `20260906120000` adds them. Nothing here
 * caught it, the tests in this directory mock the Supabase client, so they assert the
 * ARGUMENTS and never that the function exists, which is why the isolation suite now
 * carries section (m), asserting each name AND its parameter names against `pg_proc`.
 * If you add an entry below, add it there in the same commit.
 *
 * == The credential rule ======================================================
 * `authorization_code` / `authorization_email` are a charging credential. They are read
 * in exactly one function here, passed straight to the adapter, and never returned to a
 * caller, put in an error, or logged. `redactMessage` exists so that a provider or
 * Postgres message can be recorded as evidence without carrying one along with it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { captureError } from "@/lib/observability";
import { must, ReadFailed } from "@/lib/supabase/must";

import type {
  ChargeRequest,
  CheckoutInit,
  SaasBillingProvider,
  VerifiedTransaction,
} from "./types";

/** Names of the `public.*` wrappers over the `app.*` billing engine. */
export const BILLING_RPC = {
  dueCharges: "billing_due_charges",
  // The MANUAL path (20260910140000). Deliberately a separate function rather than a
  // flag on `dueCharges`: it drops the retry timer, which paces the nightly pass and
  // must never be relaxed by something that could be passed the wrong way round.
  invoiceChargeableNow: "billing_invoice_chargeable_now",
  // Changing plan (20260910180000). The quote is separate from the commit so a screen can
  // price the change before anybody presses anything, and BOTH are service-role only -
  // they are SECURITY DEFINER, so a grant to `authenticated` would let any signed-in user
  // price a change on somebody else's subscription and learn their fleet size on the way.
  planQuote: "billing_plan_quote",
  changePlan: "billing_change_plan",
  // Disputes and refunds, addressed to Rapid Rise rather than the farm (20260910200000).
  notifyRr: "billing_notify_rr",
  // How many vehicle slots are left (20260910230000), and whether the farm has paid at
  // all (20260911100000). The only two wrappers here a signed-in user may call, see the
  // v_pub_auth_ok note in the suite's section (j) for the four tests they had to pass.
  vehicleAllowance: "farm_vehicle_allowance",
  billingGate: "farm_billing_gate",
  // Coming back after lapsing (20260911180000). Service-role only: it clears the
  // cancellation fields, which is precisely what S5 stops a stray charge from doing, so it
  // must only ever be reached from an action that has established who is asking.
  reopenSubscription: "billing_reopen_subscription",
  // Money we gave back (20260911210000). Named here rather than inlined at the call site
  // so suite section (m), which asserts every RPC name AND its parameter names against
  // pg_proc, covers it: PostgREST resolves overloads by named argument, so a rename
  // breaks the call as completely as a deletion.
  recordRefund: "billing_record_refund",
  claimCharge: "billing_claim_charge",
  settleAttempt: "billing_settle_attempt",
  generateInvoices: "billing_generate_invoices",
  captureSnapshots: "cron_capture_billing_snapshots",
  cronGenerateInvoices: "cron_generate_billing_invoices",
  // AI and voice use billed on its own (20261010090000), for a farm no period invoice will
  // reach this month. A no-op until billing_settings.ai_billing_starts_on is set.
  cronGenerateAiUsageInvoices: "cron_generate_ai_usage_invoices",
  applyDowngrades: "cron_apply_billing_downgrades",
  // Seven days' grace, then suspended until paid (20261029090100). Replaces the downgrade
  // step in the nightly run; the downgrade wrapper stays for the history it explains.
  applySuspensions: "cron_apply_billing_suspensions",
  extendAccess: "admin_extend_billing_access",
  // Payments made outside the app (20261029100000), service role only.
  recordManualPayment: "billing_record_manual_payment",
  reverseManualPayment: "billing_reverse_manual_payment",
  raiseServiceInvoice: "billing_raise_service_invoice",
  closeCancellations: "cron_close_billing_cancellations",
  enqueueReminders: "cron_enqueue_billing_reminders",
  // Telling a farm BEFORE the money comes off (20260918140000). Every other billing
  // message in this product is about something that has already gone wrong; this is the
  // only one that arrives while the customer can still do something about it.
  enqueueRenewalNotices: "cron_enqueue_billing_renewal_notices",
  // The card that is about to stop working (20260909120000). exp_month/exp_year had
  // been stored since the table was created and read by nothing.
  cardExpiry: "cron_enqueue_billing_card_expiry",
  // Scheduled downgrades and term changes (20260910180000). Runs BEFORE the generator:
  // a change due today has to land before today's invoice is priced, or the farm is
  // billed one more period at the plan they asked to leave.
  applyPendingPlans: "cron_apply_pending_plan_changes",
  applyServiceAgreements: "cron_apply_service_agreements",
  // Vehicle slots bought or given back (20260911140000), and the tidy-up after a sign-up
  // nobody finished.
  quotaQuote: "billing_quota_quote",
  changeQuota: "billing_change_quota",
  sweepDormant: "cron_sweep_dormant_signups",
  // Putting a farm ON a subscription (20260906120000). Nothing did this before, so a
  // farm could never start paying: `beginCheckout` refuses without one.
  startSubscription: "billing_start_subscription",
  // Telling the customer (20260907120000). Claiming is what makes a send exactly-once
  // across the webhook/verify race; `release` hands the claim back when a send failed,
  // so a receipt nobody received does not stay marked as sent.
  receiptsDue: "billing_receipts_due",
  claimReceipt: "billing_claim_receipt",
  releaseReceipt: "billing_release_receipt",
  failureNoticesDue: "billing_failure_notices_due",
  claimFailureNotice: "billing_claim_failure_notice",
  releaseFailureNotice: "billing_release_failure_notice",
  // Founding Farmer pricing (20260920150000/160000). Service-role only, and deliberately:
  // a wrapper a browser could call to set its own discount could set it to 100%.
  //
  // `checkPromoCode` reads and takes nothing, so the sign-up route can answer a typo
  // before it has created an auth user. `billing_take_promo_code`, the one that locks the
  // code's row and spends a place on the offer, is NOT listed, because no TypeScript
  // calls it: it is invoked from inside `app.create_pending_signup`, between creating the
  // subscription and raising the first invoice, which is the only window where a code can
  // reach the invoice the visitor is about to pay.
  checkPromoCode: "billing_check_promo_code",
  setSubscriptionDiscount: "billing_set_subscription_discount",
  // Mid-period changes (20261115110000): priced, accepted, paid, and only then made. All
  // service-role only; the owner is checked in the action and again in the engine (p_by).
  changePreview: "billing_change_preview",
  quoteChange: "billing_quote_change",
  acceptQuote: "billing_accept_quote",
  cancelQuote: "billing_cancel_quote",
  creditBalance: "billing_credit_balance",
  expireQuotes: "cron_expire_billing_quotes",
  // The lifecycle (20261115120000): where a business stands, for the stopped screens, and the
  // owner's notices (the first day of grace, before reading closes).
  lifecycle: "farm_lifecycle",
  lifecycleNotices: "cron_enqueue_billing_lifecycle_notices",
  // More than 200 full spaces at sign-up (decision 39, 20261115130000): a quote request.
  requestCapacityQuote: "billing_request_capacity_quote",
  // Storage blocks (20261118120100): priced and kept as an A2 quote (change 'storage'), then
  // accepted, paid and cancelled through the same three wrappers as every change. Service role
  // only; the owner is checked in the action and again in the engine (p_by).
  quoteStorage: "billing_quote_storage",
  storagePreview: "storage_change_preview",
} as const;

/** `billing_attempt_kind`. */
export type AttemptKind = "initial_checkout" | "charge_authorization" | "manual_retry";

/** `billing_attempt_status`. */
type AttemptStatus = "pending" | "succeeded" | "failed" | "abandoned" | "unknown";

/** One row of `app.due_billing_charges`. */
export type DueCharge = {
  invoice_id: string;
  farm_id: string;
  subscription_id: string | null;
  payment_method_id: string | null;
  amount_incl_cents: number;
  invoice_ref: string;
  attempt_number: number;
};

/** The columns of `billing_payment_attempts` this layer works with. */
export type AttemptRow = {
  id: string;
  farm_id: string;
  invoice_id: string | null;
  subscription_id: string | null;
  payment_method_id: string | null;
  attempt_ref: string;
  kind: AttemptKind;
  status: AttemptStatus;
  amount_incl_cents: number;
  currency: string;
  provider: string;
  provider_transaction_id: number | null;
  requested_at: string;
  reconciled_at: string | null;
  reconcile_note: string | null;
};

const ATTEMPT_COLUMNS =
  "id, farm_id, invoice_id, subscription_id, payment_method_id, attempt_ref, kind, " +
  "status, amount_incl_cents, currency, provider, provider_transaction_id, " +
  "requested_at, reconciled_at, reconcile_note";

/** A settle call, named rather than positional so an argument cannot slide. */
export type SettleInput = {
  attemptId: string;
  status: AttemptStatus;
  transactionId?: number | null;
  providerRef?: string | null;
  gatewayResponse?: string | null;
  failureReason?: string | null;
  paidCents?: number | null;
  channel?: string | null;
  /**
   * Whether a `failed` settle should start the dunning ladder. False for a REVERSAL: the
   * money came back so the invoice is not paid, but the customer's card worked and they
   * must not be walked towards a downgrade for a refund we issued (20260910200000).
   */
  dun?: boolean;
};

/** Anything this layer can return instead of throwing. */
export type ServiceError = { message: string; code?: string };

/**
 * Paystack's floor for a ZAR transaction: R1.00.
 *
 * The engine already raises nothing for a farm with no billable vehicles, so this only
 * bites a farm with a real bill under a rand, a one-vehicle farm on a promotional price,
 * say. Checked here so the refusal is OUR sentence with a reason attached, rather than a
 * provider rejection arriving as a settled `failed` attempt that starts the dunning
 * machinery over ninety cents.
 */
export const PAYSTACK_MIN_CHARGE_CENTS = 100;

// == Redaction ================================================================

/**
 * A message safe to store or report.
 *
 * Provider and Postgres messages are useful evidence and are occasionally handed the
 * thing we most need never to keep: a Paystack authorization code (`AUTH_xxxx`), an
 * email address, or a bearer token. Anything matching one of those shapes is replaced
 * before the string reaches `processing_error`, `reconcile_note` or an error report.
 */
export function redactMessage(raw: unknown, max = 500): string {
  const text =
    raw instanceof Error ? raw.message : typeof raw === "string" ? raw : String(raw ?? "");
  return text
    .replace(/AUTH_[A-Za-z0-9]+/g, "[authorization]")
    .replace(/sk_(?:live|test)_[A-Za-z0-9]+/gi, "[secret]")
    .replace(/[Bb]earer\s+[A-Za-z0-9._~+/-]+=*/g, "[token]")
    .replace(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/g, "[email]")
    .slice(0, max);
}

// == References ===============================================================

/**
 * OUR reference for a charge attempt, minted before the provider is contacted.
 *
 * Restricted to `[A-Za-z0-9-]` because Paystack echoes the reference back in a URL path
 * (`/transaction/verify/:reference`) and a character needing escaping there is a
 * reconciliation bug waiting to happen. `randomUUID` supplies the entropy: the reference
 * is the only handle on a charge whose HTTP response was lost, so a collision would mean
 * verifying somebody else's transaction.
 */
export function newAttemptReference(prefix = "FWB"): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${randomUUID().replace(/-/g, "").slice(0, 16).toUpperCase()}`;
}

// == The provider =============================================================

/**
 * The configured SaaS billing provider, or null when none is wired.
 *
 * Resolved through a DYNAMIC import so that importing this module (and therefore the
 * worker, and therefore its unit tests) never evaluates the adapter module. That matters
 * for two reasons: a real adapter may pull in `server-only`, which throws outside Next;
 * and a test must not be able to reach a module that holds a live secret key.
 *
 * The narrowing is structural rather than an `instanceof`. `getBillingAdapter()` is
 * typed to the older four-method `BillingAdapter`; `PaystackBillingAdapter` implements
 * both interfaces, so the presence of `initializeCheckout` is what distinguishes a
 * provider that can move money from the no-op that cannot.
 */
export async function getSaasProvider(): Promise<SaasBillingProvider | null> {
  const mod: { getBillingAdapter: () => unknown } = await import("./index");
  const adapter = mod.getBillingAdapter() as Partial<SaasBillingProvider> | null;
  if (!adapter) return null;
  if (
    typeof adapter.initializeCheckout !== "function" ||
    typeof adapter.verifyTransaction !== "function" ||
    typeof adapter.chargeAuthorization !== "function" ||
    typeof adapter.verifyWebhookSignature !== "function"
  ) {
    return null;
  }
  return adapter as SaasBillingProvider;
}

/** What the admin screen may see about the kill switch. Never a key, never a secret. */
export type ProviderState = {
  provider: string;
  enabled: boolean;
  chargingEnabled: boolean;
};

export async function providerState(): Promise<ProviderState> {
  const provider = await getSaasProvider();
  if (!provider) return { provider: "noop", enabled: false, chargingEnabled: false };
  return {
    provider: provider.provider,
    enabled: Boolean(provider.enabled),
    chargingEnabled: Boolean(provider.chargingEnabled),
  };
}

// == Engine calls =============================================================

/** Invoices a worker may attempt right now. Empty is the normal, healthy answer. */
export async function dueBillingCharges(
  supabase: SupabaseClient,
  limit = 50,
): Promise<{ rows: DueCharge[]; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.dueCharges, { p_limit: limit });
  if (error) return { rows: [], error: { message: redactMessage(error.message), code: error.code } };
  return { rows: (data ?? []) as DueCharge[], error: null };
}

/**
 * Is THIS invoice chargeable right now, because a person has asked?
 *
 * Same row shape as `dueBillingCharges`, so the worker hands it to identical code. The
 * difference is entirely in the SQL (see 20260910140000): no retry window, and `grace`,
 * `non_renewing` and `downgraded` are included, a farm being chased for money must be
 * able to pay, which was precisely what "Try again" could not do.
 *
 * Everything else is the same, the in-flight block included. It returns at most one row.
 */
export async function invoiceChargeableNow(
  supabase: SupabaseClient,
  invoiceId: string,
): Promise<{ row: DueCharge | null; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.invoiceChargeableNow, {
    p_invoice: invoiceId,
  });
  if (error) return { row: null, error: { message: redactMessage(error.message), code: error.code } };
  const rows = (data ?? []) as DueCharge[];
  return { row: rows[0] ?? null, error: null };
}

/**
 * Take the charge. Returns the attempt id, or null when somebody else already has it.
 *
 * A null is NOT an error and must never be reported as one: at most one attempt may be
 * in flight per invoice (`billing_payment_attempts_inflight_uq`), so a second worker
 * losing the insert is the constraint doing precisely its job. It also returns null when
 * the invoice already carries an `unknown` attempt, a standing instruction to reconcile
 * before anything else is tried.
 */
export async function claimBillingCharge(
  supabase: SupabaseClient,
  input: { invoiceId: string; reference: string; kind: AttemptKind; amountCents: number },
): Promise<{ attemptId: string | null; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.claimCharge, {
    p_invoice: input.invoiceId,
    p_ref: input.reference,
    p_kind: input.kind,
    p_amount: input.amountCents,
  });
  if (error) {
    return { attemptId: null, error: { message: redactMessage(error.message), code: error.code } };
  }
  const id = typeof data === "string" && data.length > 0 ? data : null;
  return { attemptId: id, error: null };
}

/** Record what the provider said. The only path to a `billing_payments` row. */
export async function settleBillingAttempt(
  supabase: SupabaseClient,
  input: SettleInput,
): Promise<{ error: ServiceError | null }> {
  const { error } = await supabase.rpc(BILLING_RPC.settleAttempt, {
    p_attempt: input.attemptId,
    p_status: input.status,
    p_transaction_id: input.transactionId ?? null,
    p_provider_ref: input.providerRef ?? null,
    p_gateway_response: input.gatewayResponse ? redactMessage(input.gatewayResponse, 300) : null,
    p_failure_reason: input.failureReason ? redactMessage(input.failureReason, 300) : null,
    p_paid_cents: input.paidCents ?? null,
    p_channel: input.channel ?? null,
    p_dun: input.dun ?? true,
  });
  if (error) return { error: { message: redactMessage(error.message), code: error.code } };
  return { error: null };
}

/**
 * Raise any invoice now due for one subscription.
 *
 * Idempotent twice over in SQL (`billing_invoices_farm_period_uq` for the race,
 * `next_billing_on` for the repeat), so pressing "pay now" twice cannot produce a second
 * bill. With no active price version this raises nothing and returns 0, which is the
 * state the product ships in.
 */
async function generateInvoicesFor(
  supabase: SupabaseClient,
  subscriptionId: string | null,
): Promise<{ made: number; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.generateInvoices, {
    p_only: subscriptionId,
  });
  if (error) return { made: 0, error: { message: redactMessage(error.message), code: error.code } };
  return { made: typeof data === "number" ? data : 0, error: null };
}

// == Reads ====================================================================

// The single-row reads below throw on a failed read (`must`) rather than answer null: null
// means "no such row" to every caller, and a webhook told "unknown reference", or a worker
// told "no stored card", would act on it. Server actions show the error screen; the
// callback and checkout routes catch; the worker catches per invoice. The webhook must not
// throw after it has stored the event's dedupe key (Paystack's redelivery would then be a
// duplicate and the event never processed), so it uses findAttemptByReference instead.
// A ReadFailed message carries a code, never a row.

export async function getAttemptByReference(
  supabase: SupabaseClient,
  reference: string,
): Promise<AttemptRow | null> {
  const data = must(
    await supabase
      .from("billing_payment_attempts")
      .select(ATTEMPT_COLUMNS)
      .eq("attempt_ref", reference)
      .maybeSingle(),
    "billing:attempt-by-reference",
  );
  return (data as AttemptRow | null) ?? null;
}

/**
 * getAttemptByReference for the webhook: the failure comes back instead of being thrown,
 * so the webhook can release the event it has stored and ask Paystack to send it again.
 */
export async function findAttemptByReference(
  supabase: SupabaseClient,
  reference: string,
): Promise<{ attempt: AttemptRow | null; error: ServiceError | null }> {
  const { data, error } = await supabase
    .from("billing_payment_attempts")
    .select(ATTEMPT_COLUMNS)
    .eq("attempt_ref", reference)
    .maybeSingle();
  if (error) {
    // Reported here, where the code is known: the webhook answers 500 and releases its
    // stored event so Paystack redelivers, which leaves no trace in the database and none
    // in the route (it reports only what is thrown). The code only, never the reference.
    captureError(new ReadFailed("billing:attempt-by-reference", error), { where: "billing:webhook:attempt-lookup" });
    return { attempt: null, error: { message: redactMessage(error.message), code: error.code } };
  }
  return { attempt: (data as AttemptRow | null) ?? null, error: null };
}

export async function getAttemptById(
  supabase: SupabaseClient,
  id: string,
): Promise<AttemptRow | null> {
  const data = must(
    await supabase
      .from("billing_payment_attempts")
      .select(ATTEMPT_COLUMNS)
      .eq("id", id)
      .maybeSingle(),
    "billing:attempt-by-id",
  );
  return (data as AttemptRow | null) ?? null;
}

/**
 * Attempts that need reconciling: every `unknown`, plus a `pending` old enough that the
 * request it belongs to cannot still be running.
 *
 * `unknown` first, and oldest first, because an unknown blocks its invoice entirely.
 */
export async function unresolvedAttempts(
  supabase: SupabaseClient,
  opts: { stalePendingMinutes?: number; limit?: number; now?: Date } = {},
): Promise<{ rows: AttemptRow[]; error: ServiceError | null }> {
  const stale = opts.stalePendingMinutes ?? 20;
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - stale * 60_000).toISOString();

  const { data, error } = await supabase
    .from("billing_payment_attempts")
    .select(ATTEMPT_COLUMNS)
    .in("status", ["unknown", "pending"])
    .lte("requested_at", cutoff)
    .order("requested_at", { ascending: true })
    .limit(opts.limit ?? 100);

  if (error) return { rows: [], error: { message: redactMessage(error.message), code: error.code } };

  // An `unknown` is reconciled before a merely stale `pending`: it is the one blocking a
  // farm's invoice, and a pending that has simply run long may still resolve itself.
  // `as unknown as` and not a bare cast: supabase-js parses the literal select string to
  // infer a row type, and for a multi-row `.in()` query it widens to `GenericStringError[]`
  // rather than to our shape, so TypeScript refuses the direct conversion (TS2352). The
  // column list and `AttemptRow` are kept in step by hand, see `ATTEMPT_COLUMNS`.
  const rows = ((data ?? []) as unknown as AttemptRow[]).slice().sort((a, b) => {
    if (a.status !== b.status) return a.status === "unknown" ? -1 : 1;
    return a.requested_at < b.requested_at ? -1 : 1;
  });
  return { rows, error: null };
}

/**
 * The charging credential for a stored card.
 *
 * The ONLY read of these two columns anywhere in the app. What it returns goes straight
 * into an adapter call and nowhere else, not into a log line, an error, a Sentry extra
 * or a response body.
 */
export async function paymentMethodCredential(
  supabase: SupabaseClient,
  paymentMethodId: string,
  farmId: string,
): Promise<{ authorizationCode: string; email: string } | null> {
  const data = must(
    await supabase
      .from("billing_payment_methods")
      .select("authorization_code, authorization_email, reusable, status, deleted_at")
      .eq("id", paymentMethodId)
      .eq("farm_id", farmId)
      .maybeSingle(),
    "billing:credential",
  );
  const row = data as
    | {
        authorization_code: string | null;
        authorization_email: string | null;
        reusable: boolean;
        status: string;
        deleted_at: string | null;
      }
    | null;
  if (!row || row.deleted_at || row.status !== "active" || !row.reusable) return null;
  if (!row.authorization_code || !row.authorization_email) return null;
  return { authorizationCode: row.authorization_code, email: row.authorization_email };
}

/** A farm's live subscription, or null. */
export type SubscriptionRow = {
  id: string;
  farm_id: string;
  plan: string;
  billing_period: string;
  status: string;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
  default_payment_method_id: string | null;
  plan_before_downgrade: string | null;
};

const SUBSCRIPTION_COLUMNS =
  "id, farm_id, plan, billing_period, status, cancel_at_period_end, current_period_end, " +
  "default_payment_method_id, plan_before_downgrade";

export async function farmSubscription(
  supabase: SupabaseClient,
  farmId: string,
): Promise<SubscriptionRow | null> {
  const data = must(
    await supabase
      .from("billing_subscriptions")
      .select(SUBSCRIPTION_COLUMNS)
      .eq("farm_id", farmId)
      .is("deleted_at", null)
      .maybeSingle(),
    "billing:subscription",
  );
  return (data as SubscriptionRow | null) ?? null;
}

export type InvoiceRow = {
  id: string;
  farm_id: string;
  subscription_id: string | null;
  invoice_ref: string;
  status: string;
  total_incl_cents: number;
  amount_paid_cents: number;
  currency: string;
};

const INVOICE_COLUMNS =
  "id, farm_id, subscription_id, invoice_ref, status, total_incl_cents, amount_paid_cents, currency";

/** The oldest open, unpaid invoice for a farm. */
export async function openInvoiceForFarm(
  supabase: SupabaseClient,
  farmId: string,
): Promise<InvoiceRow | null> {
  const data = must(
    await supabase
      .from("billing_invoices")
      .select(INVOICE_COLUMNS)
      .eq("farm_id", farmId)
      .eq("status", "open")
      // Not a once-off service invoice (20261029110000): the subscription's checkout pays
      // what keeps the farm running; stickers and training are paid by EFT or their link.
      // Nor a change invoice (20261115110000): it is paid by name from the change it buys,
      // and an unpaid one is closed rather than owed, so the stopped pages never present it.
      .not("kind", "in", "(service,change)")
      .is("deleted_at", null)
      .order("due_on", { ascending: true, nullsFirst: false })
      .limit(5),
    "billing:open-invoice",
  );
  const rows = ((data ?? []) as InvoiceRow[]).filter((r) => r.total_incl_cents > r.amount_paid_cents);
  if (rows.length === 0) return null;
  // A refunded invoice reopens, and is deliberately not owed: the pause and the nightly
  // charge both leave it out, so the checkout does too, or a paused farm would be sent to
  // pay back its refund while the invoice that paused it stayed open.
  const refunds = must(
    await supabase
      .from("billing_payments")
      .select("invoice_id")
      .in("invoice_id", rows.map((r) => r.id))
      .lt("amount_incl_cents", 0)
      .is("deleted_at", null)
      .limit(100),
    "billing:open-invoice:refunds",
  );
  const refunded = new Set(((refunds ?? []) as { invoice_id: string }[]).map((r) => r.invoice_id));
  return rows.find((r) => !refunded.has(r.id)) ?? null;
}

export async function getInvoiceById(
  supabase: SupabaseClient,
  invoiceId: string,
): Promise<InvoiceRow | null> {
  const data = must(
    await supabase
      .from("billing_invoices")
      .select(INVOICE_COLUMNS)
      .eq("id", invoiceId)
      .maybeSingle(),
    "billing:invoice-by-id",
  );
  return (data as InvoiceRow | null) ?? null;
}

// == Writes that have no engine function ======================================

/** Where the hosted checkout sent the customer. Evidence, not a credential, but a
 *  single-use payment URL all the same, so it is stored and never printed. */
async function recordCheckoutSession(
  supabase: SupabaseClient,
  attemptId: string,
  session: { authorizationUrl: string; accessCode: string },
): Promise<void> {
  const { error } = await supabase
    .from("billing_payment_attempts")
    .update({
      authorization_url: session.authorizationUrl,
      access_code: session.accessCode,
      updated_at: new Date().toISOString(),
    })
    .eq("id", attemptId);
  // Best effort: the reference is already persisted, which is what reconciles the payment.
  // Only this evidence is missing, so it is reported and the checkout goes on.
  if (error) captureError(error, { where: "billing:checkout:record-session" });
}

/**
 * Append a reconciliation note.
 *
 * `reconcile_note` is evidence, so it is appended to rather than overwritten: the second
 * pass's finding does not erase the first's. Truncated at a size the column will always
 * take, oldest trimmed first, so a farm stuck in a nightly reconcile loop cannot grow one
 * row without limit.
 */
export async function noteReconciliation(
  supabase: SupabaseClient,
  attemptId: string,
  note: string,
  existing: string | null,
): Promise<void> {
  const stamped = `${new Date().toISOString()} ${redactMessage(note, 240)}`;
  const combined = existing ? `${existing}\n${stamped}` : stamped;
  const { error } = await supabase
    .from("billing_payment_attempts")
    .update({
      reconciled_at: new Date().toISOString(),
      reconcile_note: combined.slice(-2000),
      updated_at: new Date().toISOString(),
    })
    .eq("id", attemptId);
  // Evidence, not the settlement: the outcome stands either way, and the lost note is reported.
  if (error) captureError(error, { where: "billing:reconcile:note" });
}

/**
 * Store (or refresh) the card an authorization represents, and make it the farm's
 * default.
 *
 * Refuses a non-reusable authorization outright. Paystack marks an authorization
 * reusable only when it may be charged again; storing a one-off as if it were a
 * subscription card produces a farm that looks set up and then fails every renewal, and
 * `billing_payment_methods_reusable_ck` would reject the row anyway. Doing it here as
 * well means the refusal has a reason attached rather than arriving as a constraint
 * violation.
 *
 * Idempotent on `(farm_id, provider, signature)`: the same card captured twice, a
 * webhook and a callback racing, say, updates the one row.
 */
export async function storeAuthorization(
  supabase: SupabaseClient,
  farmId: string,
  txn: VerifiedTransaction,
  opts: { subscriptionId?: string | null; createdBy?: string | null } = {},
): Promise<{ paymentMethodId: string | null; reason?: string }> {
  const auth = txn.authorization;
  if (!auth || !auth.authorizationCode) return { paymentMethodId: null, reason: "no_authorization" };
  if (!auth.reusable) return { paymentMethodId: null, reason: "authorization_not_reusable" };
  const email = txn.customerEmail;
  if (!email) return { paymentMethodId: null, reason: "no_authorization_email" };

  // Both callers (the webhook and the reconcile worker) ignore the result, so a database
  // failure here is reported where it happens; otherwise the card silently goes unsaved and
  // the next renewal has nothing to charge.
  const failed = (error: { message: string }, step: string) => {
    captureError(error, { where: `billing:save-card:${step}`, farmId });
    return { paymentMethodId: null, reason: redactMessage(error.message) };
  };

  const nowIso = new Date().toISOString();
  const payload = {
    farm_id: farmId,
    provider: "paystack",
    authorization_code: auth.authorizationCode,
    authorization_email: email,
    card_brand: auth.brand,
    last4: auth.last4,
    exp_month: auth.expMonth,
    exp_year: auth.expYear,
    card_type: auth.cardType,
    bank: auth.bank,
    country_code: auth.countryCode,
    bin: auth.bin,
    signature: auth.signature,
    reusable: true,
    paystack_customer_code: txn.customerCode,
    is_default: true,
    status: "active",
    updated_at: nowIso,
    ...(opts.createdBy ? { created_by: opts.createdBy } : {}),
  };

  // An existing card for this farm with the same Paystack fingerprint is the same card.
  let existingId: string | null = null;
  if (auth.signature) {
    const { data, error: lookupError } = await supabase
      .from("billing_payment_methods")
      .select("id")
      .eq("farm_id", farmId)
      .eq("provider", "paystack")
      .eq("signature", auth.signature)
      .is("deleted_at", null)
      .maybeSingle();
    // Unknown is not "a new card": refused before the incumbent is stood down.
    if (lookupError) return failed(lookupError, "lookup");
    existingId = (data as { id: string } | null)?.id ?? null;
  }

  // Only one card per farm may be the default, and it is a partial unique index, so the
  // incumbent stands down before the newcomer claims it. Which card stood down is kept: if
  // the newcomer then fails to save, the incumbent is put back, or the farm would be left
  // with no default card and the next renewal with nothing to charge.
  const { data: demoted, error: demoteError } = await supabase
    .from("billing_payment_methods")
    .update({ is_default: false, updated_at: nowIso })
    .eq("farm_id", farmId)
    .eq("is_default", true)
    .is("deleted_at", null)
    .select("id");
  if (demoteError) return failed(demoteError, "demote");
  const restoreIncumbent = async () => {
    const ids = ((demoted ?? []) as { id: string }[]).map((row) => row.id);
    if (!ids.length) return;
    const { error } = await supabase
      .from("billing_payment_methods")
      .update({ is_default: true, updated_at: nowIso })
      .in("id", ids);
    if (error) captureError(error, { where: "billing:save-card:restore-default", farmId });
  };

  let id = existingId;
  if (existingId) {
    const { error } = await supabase
      .from("billing_payment_methods")
      .update(payload)
      .eq("id", existingId);
    if (error) {
      await restoreIncumbent();
      return failed(error, "update");
    }
  } else {
    const { data, error } = await supabase
      .from("billing_payment_methods")
      .insert(payload)
      .select("id")
      .maybeSingle();
    if (error) {
      await restoreIncumbent();
      return failed(error, "insert");
    }
    id = (data as { id: string } | null)?.id ?? null;
  }

  if (id && opts.subscriptionId) {
    const { error } = await supabase
      .from("billing_subscriptions")
      .update({ default_payment_method_id: id, updated_at: nowIso })
      .eq("id", opts.subscriptionId)
      .eq("farm_id", farmId);
    // The card is saved; only the subscription's pointer to it did not move. Reported, as a
    // renewal would otherwise charge the card this replaced.
    if (error) captureError(error, { where: "billing:save-card:subscription-default", farmId });
  }
  return { paymentMethodId: id };
}

// == Checkout =================================================================

/** Where the browser should go next, or why it cannot. */
export type CheckoutStart =
  | { ok: true; url: string; reference: string; invoiceId: string }
  | { ok: false; code: string };

/** `NEXT_PUBLIC_SITE_URL`, normalised, or null. Never the Host header. */
function siteOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_SITE_URL;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/**
 * Only ever hand the browser somewhere the provider is entitled to send it.
 *
 * `authorization_url` arrives over the network. Redirecting to it unchecked would make a
 * compromised or mistyped adapter response into an open redirect the customer is
 * following with a payment in mind, the most credible phishing context there is.
 */
function isPaystackCheckoutUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return host === "paystack.com" || host.endsWith(".paystack.com") || host === "paystack.co" || host.endsWith(".paystack.co");
  } catch {
    return false;
  }
}

/**
 * The claim's refusal of a stale amount: errcode 22023, 'BILLING: the amount owed has
 * changed' (review finding app-11). Matched on the code AND the words, because 22023 is
 * Postgres's general "invalid parameter value" and another refusal must not be retried as
 * if it were this one.
 */
export function amountOwedChanged(error: ServiceError | null): boolean {
  return error?.code === "22023" && /amount owed has changed/i.test(error.message);
}

/**
 * What became of the attempt that beat a checkout's claim (review round 5, finding app-2):
 * `freed` when Paystack says no money moved under it and the invoice may be claimed again,
 * `paid` when it says the money did move (the invoice is now paid), and `busy` for
 * everything else, which keeps the "already in progress" answer.
 *
 * Only a `pending` hosted checkout at least STALE_PENDING_MINUTES old is asked about, the
 * same window after which the stopped pages offer Pay again (`settlingFrom`) and the
 * nightly reconcile collects it. A younger one may be somebody at Paystack's page right
 * now. An `unknown`, or a stored-card charge, stays the reconciler's and Rapid Rise's to
 * resolve.
 *
 * The asking is `reconcileAttempt` itself, with the provider this checkout was given, so a
 * customer's press settles an attempt exactly as the nightly pass would: verified by its
 * own reference, matched on the same five fields, never charged. The worker is reached by
 * a dynamic import because it imports this module, and this path is rare.
 *
 * Every failure is `busy` and reported: the read, the verify, a transaction that does not
 * match (`refused`), or an answer that leaves it open. Being wrong towards "in progress"
 * costs a customer a wait; being wrong the other way could charge them twice.
 */
async function resolveStaleCheckout(
  supabase: SupabaseClient,
  provider: SaasBillingProvider,
  farmId: string,
  invoiceId: string,
  amountCents: number,
): Promise<"freed" | "paid" | "busy" | { resume: string; reference: string }> {
  const { reconcileAttempt, STALE_PENDING_MINUTES } = await import("./worker");

  const { data, error } = await supabase
    .from("billing_payment_attempts")
    .select(`${ATTEMPT_COLUMNS}, authorization_url`)
    .eq("farm_id", farmId)
    .eq("invoice_id", invoiceId)
    .in("status", ["pending", "unknown"])
    .order("requested_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    captureError(new ReadFailed("billing:checkout:in-flight", error), { where: "billing:checkout:in-flight", farmId });
    return "busy";
  }
  // No row: it settled between the claim and this read. The next press reads what it
  // settled as, which is the honest answer to "give it a moment".
  const attempt = (data as (AttemptRow & { authorization_url?: string | null }) | null) ?? null;
  if (!attempt || attempt.status !== "pending" || attempt.kind !== "initial_checkout") return "busy";
  const ageMinutes = (Date.now() - new Date(attempt.requested_at).getTime()) / 60_000;
  // Written so an unreadable date is "too young", never "old enough".
  if (!(ageMinutes >= STALE_PENDING_MINUTES)) {
    // == Pay pressed again while the first checkout is still open (repeat-tap follow-up) ==
    // The owner closed Paystack's tab, or the answer to the first press was lost, and
    // pressed Pay again. That was refused as "in progress" for half an hour. The same
    // checkout is resumed instead: the page Paystack made for this attempt, its reference,
    // no second attempt and no second page. Only for the same invoice at the same amount
    // owed, and only with a Paystack address recorded; anything else is still in progress.
    // Paystack's documentation does not say how long a checkout page stays open (searched 18
    // November 2026). If it has closed, Paystack says so on its page; past the stale window the
    // path below asks Paystack about the attempt and frees the invoice, as before. The worst
    // case is the old answer, "in progress", for the same half hour.
    const url = attempt.authorization_url ?? null;
    if (url && isPaystackCheckoutUrl(url) && Number(attempt.amount_incl_cents) === amountCents) {
      return { resume: url, reference: attempt.attempt_ref };
    }
    return "busy";
  }

  let outcome: Awaited<ReturnType<typeof reconcileAttempt>>;
  try {
    outcome = await reconcileAttempt(supabase, provider, attempt);
  } catch (err) {
    outcome = { result: "error", attemptId: attempt.id, reason: redactMessage(err, 240) };
  }
  if (outcome.result === "succeeded") return "paid";
  if (outcome.result === "abandoned" || outcome.result === "failed") return "freed";
  // The outcome and its redacted reason, never the reference: the attempt id finds it.
  captureError(new Error(`billing:checkout:reconcile: ${outcome.result}: ${outcome.reason}`), {
    where: "billing:checkout:reconcile",
    farmId,
    extra: { attemptId: attempt.id },
  });
  return "busy";
}

/**
 * Begin a hosted checkout for a farm's open invoice.
 *
 * The order is the whole safety property, and it is the same order the contract sets out:
 * find the invoice, mint and PERSIST the reference (which is what `claim` does), and only
 * then contact Paystack. A response lost after that point is recoverable because the
 * reference already exists in our database.
 *
 * Shared by the route and the owner's server action so there is one sequence, not two
 * that can drift.
 */
export async function beginCheckout(
  supabase: SupabaseClient,
  input: {
    farmId: string;
    email: string | null;
    userId?: string | null;
    /** Injected in tests, as the worker's is. Never resolved from the environment there. */
    provider?: SaasBillingProvider | null;
    /**
     * Pay this invoice rather than the oldest owed: a change invoice (20261115110000), which
     * the generic pick leaves out. It must be this farm's, open and owed.
     */
    invoiceId?: string | null;
  },
): Promise<CheckoutStart> {
  const provider = input.provider !== undefined ? input.provider : await providerForFarm(supabase, input.farmId);
  if (!provider || !provider.enabled) return { ok: false, code: "billing-unavailable" };

  const origin = siteOrigin();
  if (!origin) return { ok: false, code: "billing-site-url-missing" };

  const email = (input.email ?? "").trim();
  // Paystack will only ever charge this authorization when presented with the SAME
  // address it was created against, so an absent one is a card that could be captured
  // and then never used.
  if (!email) return { ok: false, code: "billing-no-email" };

  const subscription = await farmSubscription(supabase, input.farmId);
  if (!subscription) return { ok: false, code: "billing-no-subscription" };

  const named = input.invoiceId ?? null;
  const pick = async (): Promise<InvoiceRow | null> => {
    if (!named) return openInvoiceForFarm(supabase, input.farmId);
    const row = await getInvoiceById(supabase, named);
    return row && row.farm_id === input.farmId && row.status === "open" && row.total_incl_cents > row.amount_paid_cents
      ? row
      : null;
  };

  let invoice = await pick();
  if (!invoice && !named) {
    // Nothing open: it may simply be time to raise this period's. With no active price
    // version this makes nothing, which is the shipped state.
    const generated = await generateInvoicesFor(supabase, subscription.id);
    // A failed run is not "nothing due": said as a failed checkout, and reported.
    if (generated.error) {
      captureError(new Error(`billing:checkout:generate: ${generated.error.code ?? "no code"}`), {
        where: "billing:checkout:generate",
        farmId: input.farmId,
      });
      return { ok: false, code: "billing-checkout-failed" };
    }
    invoice = await openInvoiceForFarm(supabase, input.farmId);
  }
  if (!invoice) return { ok: false, code: "billing-nothing-due" };

  let amount = invoice.total_incl_cents - invoice.amount_paid_cents;
  if (amount <= 0) return { ok: false, code: "billing-nothing-due" };
  // Paystack refuses a ZAR transaction under R1.00. Refused here, with a reason, rather
  // than at the provider, where it would arrive as a decline and be indistinguishable
  // from a card problem.
  if (amount < PAYSTACK_MIN_CHARGE_CENTS) return { ok: false, code: "billing-below-minimum" };

  let reference = newAttemptReference(provider.mode === "test" ? "FWT" : "FWB");
  let claim = await claimBillingCharge(supabase, {
    invoiceId: invoice.id,
    reference,
    kind: "initial_checkout",
    amountCents: amount,
  });

  // == The amount moved under us (review finding app-11) ========================
  // The outstanding above is read before the claim locks the invoice, and Rapid Rise can
  // record an EFT in between. A claim at the old amount sent the customer to Paystack to
  // pay more than was owed, so app.claim_billing_charge now compares the amount with what
  // is owed under its row lock and refuses a stale one. Read once more, by the same rule,
  // and claim what is owed now. Once, not in a loop: a second refusal means the bill is
  // still moving, and the person is asked to look at it again rather than charged a figure
  // nobody has seen.
  if (amountOwedChanged(claim.error)) {
    const fresh = await pick();
    if (!fresh) return { ok: false, code: "billing-nothing-due" };
    // The EFT paid this invoice in full and another is now the oldest owed. That is not
    // the bill the person pressed Pay for, so they see the page again before paying it.
    if (fresh.id !== invoice.id) return { ok: false, code: "billing-amount-changed" };
    invoice = fresh;
    amount = fresh.total_incl_cents - fresh.amount_paid_cents;
    if (amount <= 0) return { ok: false, code: "billing-nothing-due" };
    if (amount < PAYSTACK_MIN_CHARGE_CENTS) return { ok: false, code: "billing-below-minimum" };
    // A fresh reference as well. The refused claim rolled back and stored nothing, but the
    // reference is the only handle on a charge, and a new one cannot collide with anything.
    reference = newAttemptReference(provider.mode === "test" ? "FWT" : "FWB");
    claim = await claimBillingCharge(supabase, {
      invoiceId: invoice.id,
      reference,
      kind: "initial_checkout",
      amountCents: amount,
    });
    if (amountOwedChanged(claim.error)) return { ok: false, code: "billing-amount-changed" };
  }
  if (claim.error) return { ok: false, code: "billing-claim-failed" };
  // Null means another attempt is already in flight on this invoice, possibly an
  // `unknown` one, which must be reconciled before anything else is tried.
  //
  // == A checkout left at Paystack (review round 5, finding app-2) ==============
  // Somebody who backed out of Paystack's page left a `pending` attempt that only the
  // nightly reconcile would ever close, and the stopped pages offer Pay again after
  // STALE_PENDING_MINUTES. Pressing it was refused as "already in progress" for up to a
  // day. So an old enough checkout is asked about by its own reference, the reconciler's
  // way, and only an answer that no money moved frees the invoice for one more claim. A
  // payment that went through means the invoice is paid: nothing is charged again.
  if (!claim.attemptId) {
    const blocked = await resolveStaleCheckout(supabase, provider, input.farmId, invoice.id, amount);
    if (typeof blocked === "object") return { ok: true, url: blocked.resume, reference: blocked.reference, invoiceId: invoice.id };
    if (blocked === "paid") return { ok: false, code: "billing-nothing-due" };
    if (blocked === "busy") return { ok: false, code: "billing-in-flight" };
    reference = newAttemptReference(provider.mode === "test" ? "FWT" : "FWB");
    claim = await claimBillingCharge(supabase, {
      invoiceId: invoice.id,
      reference,
      kind: "initial_checkout",
      amountCents: amount,
    });
    // Once more and no further: an EFT in the meantime is the bill moving again, said as
    // such, and a second loss is somebody else's claim, said as in flight.
    if (amountOwedChanged(claim.error)) return { ok: false, code: "billing-amount-changed" };
    if (claim.error) return { ok: false, code: "billing-claim-failed" };
    if (!claim.attemptId) return { ok: false, code: "billing-in-flight" };
  }
  const attemptId = claim.attemptId;

  const init: CheckoutInit = {
    farmId: input.farmId,
    invoiceId: invoice.id,
    reference,
    amountCents: amount,
    email,
    callbackUrl: `${origin}/api/billing/callback?reference=${encodeURIComponent(reference)}`,
    metadata: {
      farm_id: input.farmId,
      invoice_id: invoice.id,
      invoice_ref: invoice.invoice_ref,
      subscription_id: subscription.id,
    },
  };

  const session = await provider.initializeCheckout(init);
  if (!session.ok) {
    // `transaction/initialize` moves no money, it creates a page. A failure here cannot
    // have charged anybody, so the attempt is ABANDONED rather than left `unknown`: an
    // unknown would block every later attempt on this invoice for a request that never
    // could have taken a rand.
    const abandoned = await settleBillingAttempt(supabase, {
      attemptId,
      status: "abandoned",
      failureReason: session.reason,
    });
    // A refusal from the provider (not "charging is off") is money a customer tried to pay
    // and could not, and until 18 Dec 2026 nobody heard: Paystack's live account had no card
    // channel ("No active channel to process transaction") and only the founder's own test
    // found it. Reported, so the Sentry alert emails Rapid Rise. The reason is the adapter's,
    // already redacted.
    if (!session.deferred) {
      captureError(new Error("billing:checkout:refused"), {
        where: "billing:checkout:refused",
        farmId: input.farmId,
        extra: { reason: session.reason.slice(0, 200), retryable: session.retryable ?? null },
      });
    }
    // The checkout has failed either way; an attempt left pending is verified by the
    // reconciler later, so the stuck settle is reported rather than shown.
    if (abandoned.error) {
      captureError(new Error(`billing:checkout:abandon: ${abandoned.error.code ?? "no code"}`), {
        where: "billing:checkout:abandon",
        farmId: input.farmId,
      });
    }
    return { ok: false, code: session.deferred ? "billing-unavailable" : "billing-checkout-failed" };
  }

  if (!isPaystackCheckoutUrl(session.authorizationUrl)) {
    const abandoned = await settleBillingAttempt(supabase, {
      attemptId,
      status: "abandoned",
      failureReason: "checkout url rejected",
    });
    if (abandoned.error) {
      captureError(new Error(`billing:checkout:abandon: ${abandoned.error.code ?? "no code"}`), {
        where: "billing:checkout:abandon",
        farmId: input.farmId,
      });
    }
    return { ok: false, code: "billing-checkout-failed" };
  }

  await recordCheckoutSession(supabase, attemptId, {
    authorizationUrl: session.authorizationUrl,
    accessCode: session.accessCode,
  });

  return { ok: true, url: session.authorizationUrl, reference, invoiceId: invoice.id };
}

/** Build a `ChargeRequest` for a stored card. Kept here so the shape is written once. */
export function chargeRequestFor(
  row: { farm_id: string; invoice_id: string; invoice_ref: string; subscription_id: string | null },
  reference: string,
  amountCents: number,
  credential: { authorizationCode: string; email: string },
): ChargeRequest {
  return {
    farmId: row.farm_id,
    invoiceId: row.invoice_id,
    reference,
    amountCents,
    authorizationCode: credential.authorizationCode,
    email: credential.email,
    metadata: {
      farm_id: row.farm_id,
      invoice_id: row.invoice_id,
      invoice_ref: row.invoice_ref,
      ...(row.subscription_id ? { subscription_id: row.subscription_id } : {}),
    },
  };
}

// == Webhook events ===========================================================
//
// `billing_webhook_events` is granted to `service_role` and to nothing else, not even
// SELECT for `authenticated`, because a payload carries the customer's email and the
// full authorization object. Every function below therefore requires the service client.

export type WebhookRecord = {
  /** Row id, or null when the insert itself failed. */
  id: string | null;
  /** True when this exact `(provider, dedupe_key)` had already been delivered. */
  duplicate: boolean;
  error: ServiceError | null;
};

/**
 * Persist a delivery, idempotently, BEFORE anything is acted on.
 *
 * The uniqueness is the database's (`billing_webhook_events_dedupe_uq`), not a
 * read-then-write here: the route is precisely the thing being delivered to more than
 * once, sometimes concurrently, so "have we seen this before?" would lose the very race
 * it exists to win. The insert is attempted first and a duplicate-key error IS the
 * answer, at which point the only thing that happens is `delivery_count` going up, which
 * makes a redelivery storm visible instead of silent.
 */
export async function recordWebhookEvent(
  supabase: SupabaseClient,
  input: {
    provider: string;
    dedupeKey: string;
    eventType: string;
    signatureVerified: boolean;
    payload: unknown;
  },
): Promise<WebhookRecord> {
  const { data, error } = await supabase
    .from("billing_webhook_events")
    .insert({
      provider: input.provider,
      dedupe_key: input.dedupeKey,
      event_type: input.eventType,
      signature_verified: input.signatureVerified,
      payload: input.payload ?? null,
    })
    .select("id")
    .maybeSingle();

  if (!error) {
    return { id: (data as { id: string } | null)?.id ?? null, duplicate: false, error: null };
  }

  // 23505 = unique_violation: this exact delivery is already on file. Anything else is a
  // genuine failure to record, and a caller must not perform a side effect it cannot
  // prove it wrote down first.
  if (error.code !== "23505") {
    return {
      id: null,
      duplicate: false,
      error: { message: redactMessage(error.message), code: error.code },
    };
  }

  // It IS a duplicate whatever happens next, the unique index said so. The count is only
  // visibility, so a failure to read or bump it is reported and the answer stands.
  const { data: existing, error: existingError } = await supabase
    .from("billing_webhook_events")
    .select("id, delivery_count")
    .eq("provider", input.provider)
    .eq("dedupe_key", input.dedupeKey)
    .maybeSingle();
  if (existingError) captureError(existingError, { where: "billing:webhook:duplicate-read" });
  const row = existing as { id: string; delivery_count: number } | null;
  if (row) {
    const { error: countError } = await supabase
      .from("billing_webhook_events")
      .update({ delivery_count: (row.delivery_count ?? 1) + 1 })
      .eq("id", row.id);
    if (countError) captureError(countError, { where: "billing:webhook:delivery-count" });
  }
  return { id: row?.id ?? null, duplicate: true, error: null };
}

/**
 * Close a delivery out.
 *
 * `processing_error` is redacted on the way in. It is read by a human working out why a
 * payment did not land, and the two things a provider message is most likely to quote
 * back at us are a customer's email address and an authorization code.
 */
/**
 * Forget a stored event that could not be processed (before any side effect), so Paystack's
 * redelivery is treated as new instead of as a duplicate. Reports when even that fails.
 */
export async function releaseWebhookEvent(supabase: SupabaseClient, eventId: string | null): Promise<void> {
  if (!eventId) return;
  const { error } = await supabase.from("billing_webhook_events").delete().eq("id", eventId);
  if (error) captureError(error, { where: "billing:webhook:release" });
}

export async function finishWebhookEvent(
  supabase: SupabaseClient,
  eventId: string | null,
  input: {
    error?: string | null;
    farmId?: string | null;
    invoiceId?: string | null;
    attemptId?: string | null;
  } = {},
): Promise<void> {
  if (!eventId) return;
  const { error } = await supabase
    .from("billing_webhook_events")
    .update({
      processed_at: new Date().toISOString(),
      processing_error: input.error ? redactMessage(input.error, 400) : null,
      ...(input.farmId ? { farm_id: input.farmId } : {}),
      ...(input.invoiceId ? { invoice_id: input.invoiceId } : {}),
      ...(input.attemptId ? { attempt_id: input.attemptId } : {}),
    })
    .eq("id", eventId);
  // Best effort: the event was acted on, and a non-200 would only bring a redelivery that
  // is then a duplicate. The row stays unprocessed, and we hear why.
  if (error) captureError(error, { where: "billing:webhook:finish" });
}

// == Subscription writes the owner and Rapid Rise screens need ================

/**
 * Ask for a cancellation.
 *
 * Period-end is the default and the only one an owner normally reaches: they have paid
 * for the period, so `non_renewing` keeps them fully entitled until `current_period_end`
 * and `app.billing_close_cancellations()` closes it on the night it expires. Immediate
 * cancellation ends it now. Nothing is deleted either way, that is the promise the whole
 * downgrade path is built on.
 *
 * A SUSPENDED subscription is refused, for the owner and Rapid Rise alike (review finding
 * money-4): `refused` comes back as `billing-cancel-suspended` and nothing is written. Only
 * paying lifts a suspension (app.billing_restore_after_payment), and the gate answers
 * `suspended` from farms.status before it looks at the subscription at all. So a paused
 * farm that was cancelled stayed paused for good: paying no longer brought it back, the
 * gate never said `closed`, and /closed's reopen refused it.
 *
 * PENDING and CANCELLED are refused the same way (review round 5, finding money-8). A
 * sign-up that has not paid has nothing to cancel, and the period-end patch on one made it
 * `non_renewing`, which the gate judges by what is overdue: an unpaid farm was let in for
 * the grace, the dormant sweep (pending only) never removed it, and it then sat paused
 * with nobody chasing it. A cancelled one is done, and patching it again would rewrite
 * when it ended. `CANCEL_REFUSALS` names each status and its code.
 */
const CANCEL_REFUSALS = {
  suspended: "billing-cancel-suspended",
  pending: "billing-cancel-pending",
  cancelled: "billing-already-cancelled",
} as const;

export type CancelRefusal = (typeof CANCEL_REFUSALS)[keyof typeof CANCEL_REFUSALS];

export async function setCancellation(
  supabase: SupabaseClient,
  input: {
    subscriptionId: string;
    farmId: string;
    immediate: boolean;
    reason?: string | null;
  },
): Promise<{ error: ServiceError | null; refused: CancelRefusal | null }> {
  const nowIso = new Date().toISOString();
  const patch = input.immediate
    ? {
        status: "cancelled",
        cancel_at_period_end: false,
        cancellation_reason: input.reason ?? null,
        cancelled_at: nowIso,
        ended_on: nowIso.slice(0, 10),
        updated_at: nowIso,
      }
    : {
        status: "non_renewing",
        cancel_at_period_end: true,
        cancellation_reason: input.reason ?? null,
        cancelled_at: nowIso,
        updated_at: nowIso,
      };

  // The status condition is on the UPDATE itself rather than on a read before it, so a
  // suspension that lands between the page and the press is refused as well.
  const { data, error } = await supabase
    .from("billing_subscriptions")
    .update(patch)
    .eq("id", input.subscriptionId)
    .eq("farm_id", input.farmId)
    .not("status", "in", `(${Object.keys(CANCEL_REFUSALS).join(",")})`)
    .select("id");
  if (error) return { error: { message: redactMessage(error.message), code: error.code }, refused: null };
  if (((data ?? []) as unknown[]).length > 0) return { error: null, refused: null };

  // No row changed. Say why only when it is one of the refused statuses; anything else
  // (the row went between the caller's read and this write) is a failed save, never a
  // silent success.
  const { data: row, error: readError } = await supabase
    .from("billing_subscriptions")
    .select("status")
    .eq("id", input.subscriptionId)
    .eq("farm_id", input.farmId)
    .maybeSingle();
  if (readError) {
    return { error: { message: redactMessage(readError.message), code: readError.code }, refused: null };
  }
  const status = (row as { status?: string } | null)?.status;
  if (status && Object.hasOwn(CANCEL_REFUSALS, status)) {
    return { error: null, refused: CANCEL_REFUSALS[status as keyof typeof CANCEL_REFUSALS] };
  }
  return { error: { message: "billing:cancel: no subscription row changed" }, refused: null };
}

/** Undo a period-end cancellation that has not yet closed. */
export async function resumeSubscription(
  supabase: SupabaseClient,
  input: { subscriptionId: string; farmId: string },
): Promise<{ error: ServiceError | null }> {
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("billing_subscriptions")
    .update({
      status: "active",
      cancel_at_period_end: false,
      cancellation_reason: null,
      cancelled_at: null,
      updated_at: nowIso,
    })
    .eq("id", input.subscriptionId)
    .eq("farm_id", input.farmId)
    .eq("status", "non_renewing")
    .is("ended_on", null);
  if (error) return { error: { message: redactMessage(error.message), code: error.code } };
  return { error: null };
}

/**
 * May this farm be used at all?
 *
 * `"pending"` means a subscription row exists and has not been paid for. Everything else -
 * including NO subscription row at all, is `"ok"`, and that is the load-bearing half:
 * Weltevrede has twelve vehicles and no subscription, as does every farm onboarded before
 * billing existed, so a gate written as "no active subscription" would lock out the whole
 * customer base. See 20260911100000.
 *
 * A read failure returns `"ok"`. Shutting a paying farm out of their own records because a
 * query failed is a far worse outcome than letting an unpaid one through for one page
 * load, and the unpaid case has no data to reach anyway.
 */
export type BillingGate = "ok" | "pending" | "suspended" | "closed";

export async function farmBillingGate(
  supabase: SupabaseClient,
  farmId: string,
): Promise<BillingGate> {
  const { data, error } = await supabase.rpc(BILLING_RPC.billingGate, { p_farm: farmId });
  // Fail OPEN, deliberately and unchanged. This runs in the layout of every authenticated
  // farm screen, so a transient database error must not lock the entire customer base out
  // of a product they have paid for. The gate's job is to stop somebody who has not paid,
  // and the cost of missing one of those for a few minutes is far below the cost of
  // shutting everybody out. Reported, so failing open is something we hear about.
  if (error) {
    captureError(error, { where: "billing:gate", farmId });
    return "ok";
  }
  if (data === "pending") return "pending";
  if (data === "suspended") return "suspended";
  if (data === "closed") return "closed";
  return "ok";
}

/**
 * Put a lapsed farm back to PENDING with an invoice to pay.
 *
 * Deliberately not a payment path of its own: it produces exactly the state a fresh
 * sign-up is in, so `/activate` and `app.settle_billing_attempt` take the money down the
 * one route that has been driven end to end on production. A second route would be a
 * second thing to keep correct.
 */
export async function reopenFarmSubscription(
  supabase: SupabaseClient,
  farmId: string,
  byUserId: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.rpc(BILLING_RPC.reopenSubscription, {
    p_farm: farmId,
    p_by: byUserId,
  });
  // A lapsed farm that cannot come back is a lost customer we would otherwise never hear
  // of: the page only says "could not save". Reported here, and the words redacted.
  if (error) {
    captureError(error, { where: "billing:reopen", farmId });
    return { ok: false, error: redactMessage(error.message) };
  }
  return { ok: true };
}

/** What buying or giving back vehicle slots would do, and cost, before anybody commits. */
export type QuotaQuote = {
  /** 'increase_now' | 'scheduled' | 'no_change' | 'unavailable' */
  kind: string;
  effective_on: string | null;
  current_quota: number | null;
  new_quota: number;
  in_use: number;
  days_remaining: number;
  days_in_period: number;
  charge_now_cents: number;
  reason: string | null;
};

/**
 * Quote a change to the number of vehicle slots.
 *
 * Buying more is an upgrade and is charged pro-rata immediately; giving some back waits
 * for the period already paid for; and asking for fewer slots than the farm is actually
 * running is refused, because honouring it would mean deleting real vehicles.
 */
export async function quotaQuote(
  supabase: SupabaseClient,
  subscriptionId: string,
  quota: number,
): Promise<{ quote: QuotaQuote | null; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.quotaQuote, {
    p_sub: subscriptionId,
    p_quota: quota,
  });
  if (error) return { quote: null, error: { message: redactMessage(error.message), code: error.code } };
  const row = Array.isArray(data) ? data[0] : data;
  return { quote: (row as QuotaQuote) ?? null, error: null };
}

/** Apply it. Returns what actually happened, which is not always what was asked for. */
export async function changeQuota(
  supabase: SupabaseClient,
  subscriptionId: string,
  quota: number,
): Promise<{ result: Record<string, unknown> | null; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.changeQuota, {
    p_sub: subscriptionId,
    p_quota: quota,
  });
  if (error) return { result: null, error: { message: redactMessage(error.message), code: error.code } };
  return { result: (data as Record<string, unknown>) ?? null, error: null };
}

/** How many vehicle slots a farm has, and how many are left. */
type VehicleAllowance = {
  /** FALSE means no quota was ever bought: no ceiling, and `remaining` is meaningless. */
  enforced: boolean;
  quota: number | null;
  used: number;
  remaining: number | null;
};

/**
 * Ask how much room a farm has left for another vehicle.
 *
 * This is NOT the guarantee. `app.billing_enforce_vehicle_quota` is a trigger on
 * `machines`, so the ceiling holds for every creation path, including ones nobody has
 * written yet, and cannot be raced by two tabs adding the same vehicle. This exists so
 * the refusal is a sentence a farmer can act on instead of a Postgres error, and if the
 * two ever disagree the trigger wins.
 *
 * Returns null when the answer cannot be established, and callers treat that as "do not
 * block": refusing a farmer because a read failed would be the wrong way to be careful.
 */
async function vehicleAllowance(
  supabase: SupabaseClient,
  farmId: string,
): Promise<VehicleAllowance | null> {
  const { data, error } = await supabase.rpc(BILLING_RPC.vehicleAllowance, { p_farm: farmId });
  // "Do not block" stands, and the trigger still holds the ceiling; the failure is reported.
  if (error) {
    captureError(error, { where: "billing:vehicle-allowance", farmId });
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  return {
    enforced: r.enforced === true,
    quota: typeof r.quota === "number" ? r.quota : null,
    used: typeof r.used === "number" ? r.used : 0,
    remaining: typeof r.remaining === "number" ? r.remaining : null,
  };
}

/**
 * How many more vehicles this farm may add, or null when there is no ceiling.
 *
 * Reads `enforced` rather than `remaining`, deliberately. A caller that tested
 * `remaining <= 0` would block every farm that never bought a quota, which is every farm
 * that existed before the quota model, and every farm an administrator creates.
 */
export async function vehicleSlotsFree(
  supabase: SupabaseClient,
  farmId: string,
): Promise<number | null> {
  const a = await vehicleAllowance(supabase, farmId);
  if (!a || !a.enforced) return null;
  return a.remaining ?? 0;
}

/**
 * Tell Rapid Rise something about a farm's billing that only they can act on.
 *
 * Shaped like `app.notify_farm` and landing in the same alert centre, but addressed to
 * the rr_admins rather than the farm's owners and managers: a dispute or a refund is our
 * problem, not the farmer's. No quiet hours either, a dispute carries roughly 48 business
 * hours, and holding the alert until 07:00 spends part of a clock that cannot be paused.
 *
 * A failure to alert is deliberately NOT thrown. The webhook has to answer 200: Paystack
 * retries anything else for 72 hours, and our failing to raise an in-app notice is not a
 * reason to be sent the same dispute forty times.
 */
export async function notifyRapidRise(
  supabase: SupabaseClient,
  input: { farmId: string; template: string; payload: Record<string, unknown> },
): Promise<number> {
  const { data, error } = await supabase.rpc(BILLING_RPC.notifyRr, {
    p_farm: input.farmId,
    p_template: input.template,
    p_payload: input.payload,
  });
  // Not thrown (see above), but a dispute nobody was alerted to must be heard of somewhere.
  if (error) {
    captureError(error, { where: "billing:notify-rr", farmId: input.farmId });
    return 0;
  }
  return typeof data === "number" ? data : 0;
}

/** What a plan change would do, and cost, before anybody commits to it. */
export type PlanChangeQuote = {
  /** upgrade_now | scheduled | no_change | unavailable */
  kind: string;
  effective_on: string | null;
  vehicles: number;
  days_remaining: number;
  days_in_period: number;
  old_period_cents: number;
  new_period_cents: number;
  charge_now_cents: number;
  new_unit_cents: number;
  new_months: number;
  reason: string | null;
};

/**
 * Price a plan change without making it.
 *
 * The owner's screen has to be able to say "R42,00 now, then R267,00 a month" before they
 * press anything, and the engine must then charge exactly that, a screen and an engine
 * that disagree about a price is worse than either number alone.
 */
export async function planChangeQuote(
  supabase: SupabaseClient,
  input: { subscriptionId: string; plan: string; billingPeriod: string },
): Promise<{ quote: PlanChangeQuote | null; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.planQuote, {
    p_sub: input.subscriptionId,
    p_plan: input.plan,
    p_period: input.billingPeriod,
  });
  if (error) return { quote: null, error: { message: redactMessage(error.message), code: error.code } };
  const rows = (data ?? []) as PlanChangeQuote[];
  return { quote: rows[0] ?? null, error: null };
}

/** What actually happened, as `app.change_billing_plan` reports it. */
export type PlanChangeResult = {
  applied: "now" | "scheduled" | "no_change";
  plan?: string;
  billing_period?: string;
  charged_cents?: number;
  invoice_id?: string;
  invoice_ref?: string;
  effective_on?: string;
  reason?: string | null;
};

/**
 * Change what a farm is billed for AND what it can use, together.
 *
 * This replaced `adminSetSubscriptionPlan`, which wrote `billing_subscriptions.plan` and
 * nothing else, so an upgrade charged more and granted nothing, and a downgrade charged
 * less and took nothing away. Its reasoning for writing only half was sound: an admin
 * screen that wrote both would be the one place able to silently un-downgrade a farm that
 * has not paid. That concern is now handled INSIDE the engine, which writes
 * `plan_before_downgrade` instead of `farms.plan` for a farm in that state, so the
 * upgrade is honoured when they pay and not before.
 *
 * Everything else that makes this safe also lives in SQL, the rank rule, the proration,
 * the refusal to raise an unpayable invoice, because two screens call it and a rule in
 * one screen is a rule the other does not have.
 */
export async function changeSubscriptionPlan(
  supabase: SupabaseClient,
  input: { subscriptionId: string; plan: string; billingPeriod: string },
): Promise<{ result: PlanChangeResult | null; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.changePlan, {
    p_sub: input.subscriptionId,
    p_plan: input.plan,
    p_period: input.billingPeriod,
  });
  if (error) return { result: null, error: { message: redactMessage(error.message), code: error.code } };
  return { result: (data ?? null) as PlanChangeResult | null, error: null };
}

// == Mid-period changes (20261115110000) ======================================

/** One side of a priced change: what the package is, or becomes. */
export type ChangeSide = {
  plan: string;
  period: string;
  price_version?: string | null;
  full: number | null;
  equipment_extra: number;
  equipment_included: number;
  equipment_capacity: number;
};

/**
 * What `app.billing_change_state` answers: a change priced on today's basis. `now` is made
 * once paid (more spaces, a higher plan); `renewal` is scheduled (fewer spaces, a lower plan,
 * a change of term); `unavailable` carries a reason slug that `errors.ts` translates.
 */
export type ChangeState = {
  kind: "now" | "renewal" | "no_change" | "unavailable";
  reason: string | null;
  change: "capacity" | "plan" | "storage";
  subscription_id?: string;
  status?: string;
  exempt?: boolean;
  metered?: boolean;
  today?: string;
  effective_on?: string | null;
  from?: ChangeSide;
  to?: ChangeSide;
  in_use?: { full: number; equipment: number };
  period?: {
    start: string | null;
    end: string | null;
    renewal_on: string | null;
    days_remaining: number;
    days_in_period: number;
  };
  money?: {
    charge_now_cents: number;
    credit_now_cents: number;
    waived_cents: number;
    unit_full_cents: number;
    unit_equipment_cents: number;
    credit_balance_cents: number;
    pay_now_cents: number;
    current_renewal_cents: number | null;
    next_renewal_cents: number | null;
  };
  /** Present once a quote has been kept for acceptance. */
  quote_id?: string;
  expires_at?: string;
};

/** A change somebody asked to price. Null keeps the present value. */
export type ChangeRequest = {
  subscriptionId: string;
  plan?: string | null;
  billingPeriod?: string | null;
  fullSpaces?: number | null;
  equipmentExtra?: number | null;
  /** Move the agreement to today's price list at the same plan. */
  currentList?: boolean;
};

function changeArgs(input: ChangeRequest) {
  return {
    p_sub: input.subscriptionId,
    p_plan: input.plan ?? null,
    p_period: input.billingPeriod ?? null,
    p_full: input.fullSpaces ?? null,
    p_equipment_extra: input.equipmentExtra ?? null,
    p_current_list: input.currentList ?? false,
  };
}

/**
 * Price a change and keep the price for the owner to accept (it expires in 30 minutes, or at
 * midnight in South Africa). An `unavailable` or `no_change` answer keeps nothing.
 */
export async function quoteChange(
  supabase: SupabaseClient,
  input: ChangeRequest & { by: string },
): Promise<{ state: ChangeState | null; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.quoteChange, { ...changeArgs(input), p_by: input.by });
  if (error) return { state: null, error: { message: redactMessage(error.message), code: error.code } };
  return { state: (data as ChangeState | null) ?? null, error: null };
}

/** What accepting a quote did. */
export type AcceptResult = {
  applied: "now" | "scheduled" | "awaiting_payment";
  quote_id: string;
  invoice_id?: string | null;
  charge_cents?: number;
  credit_cents?: number;
  outstanding_cents?: number;
  effective_on?: string | null;
  repeat?: boolean;
};

/**
 * Accept a quote at the amounts shown. The engine prices it again under the subscription
 * lock and refuses a moved basis (`quote-changed`) or an old price (`quote-expired`); the
 * refusal's message is the slug.
 */
export async function acceptQuote(
  supabase: SupabaseClient,
  input: { quoteId: string; by: string; chargeCents: number; creditCents: number; nextRenewalCents: number | null },
): Promise<{ result: AcceptResult | null; error: ServiceError | null }> {
  const { data, error } = await supabase.rpc(BILLING_RPC.acceptQuote, {
    p_quote: input.quoteId,
    p_by: input.by,
    p_charge_cents: input.chargeCents,
    p_credit_cents: input.creditCents,
    p_next_renewal_cents: input.nextRenewalCents,
  });
  if (error) return { result: null, error: { message: redactMessage(error.message), code: error.code } };
  return { result: (data as AcceptResult | null) ?? null, error: null };
}

/** Cancel a quote, a change waiting for its payment, or a change scheduled for the renewal. */
export async function cancelQuote(
  supabase: SupabaseClient,
  input: { quoteId: string; by: string },
): Promise<{ error: ServiceError | null }> {
  const { error } = await supabase.rpc(BILLING_RPC.cancelQuote, { p_quote: input.quoteId, p_by: input.by });
  if (error) return { error: { message: redactMessage(error.message), code: error.code } };
  return { error: null };
}

/**
 * Where a business stands (20261115120000), from the person's own session: active, grace
 * (a payment late, extras paused), pending, retrieval (stopped; the owner reads and exports
 * until `retrieval_ends_on`) or closed. `outstanding_cents` is present for the payer only.
 * Null when it cannot be read: callers decide whether that fails open or closed.
 */
export type FarmLifecycle = {
  state: "active" | "grace" | "pending" | "retrieval" | "closed";
  gate: BillingGate;
  reason: "unpaid" | "cancelled" | "rapid_rise" | null;
  today: string;
  overdue_since: string | null;
  grace_ends_on: string | null;
  paid_through: string | null;
  ended_on: string | null;
  retrieval_ends_on: string | null;
  outstanding_cents?: number;
};

export async function farmLifecycle(supabase: SupabaseClient, farmId: string): Promise<FarmLifecycle | null> {
  const { data, error } = await supabase.rpc(BILLING_RPC.lifecycle, { p_farm: farmId });
  if (error) {
    captureError(error, { where: "billing:lifecycle", farmId });
    return null;
  }
  return (data as FarmLifecycle | null) ?? null;
}
/** The account's credit, in cents. Null when it cannot be read (the page then shows none). */
export async function creditBalance(supabase: SupabaseClient, subscriptionId: string): Promise<number | null> {
  const { data, error } = await supabase.rpc(BILLING_RPC.creditBalance, { p_sub: subscriptionId });
  if (error) {
    captureError(error, { where: "billing:credit-balance" });
    return null;
  }
  return typeof data === "number" ? data : Number(data ?? 0);
}
/**
 * The engine's refusals are raised with a slug as the message (`quote-changed`, `forbidden`,
 * `billing-in-flight`). Anything else is a failed save, never shown as it came.
 */
const CHANGE_REFUSALS = new Set([
  "quote-changed",
  "quote-expired",
  "quote-not-open",
  "quote-not-found",
  "quote-awaiting-payment",
  "billing-in-flight",
  "billing-no-subscription",
  "forbidden",
]);

export function changeRefusal(error: ServiceError | null): string | null {
  if (!error) return null;
  const word = error.message.trim();
  return CHANGE_REFUSALS.has(word) ? word : null;
}

/**
 * Stand a stored card down.
 *
 * The credential columns are never touched from a browser-initiated path; this changes
 * only the usability state, so `app.due_billing_charges` (which requires an `active`,
 * reusable method) stops choosing it. The row and its evidence stay.
 */
export async function deactivatePaymentMethod(
  supabase: SupabaseClient,
  input: { paymentMethodId: string; farmId: string },
): Promise<{ error: ServiceError | null }> {
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("billing_payment_methods")
    .update({ status: "inactive", is_default: false, removed_at: nowIso, updated_at: nowIso })
    .eq("id", input.paymentMethodId)
    .eq("farm_id", input.farmId);
  if (error) return { error: { message: redactMessage(error.message), code: error.code } };
  return { error: null };
}

/**
 * The farm's default (or any active) stored card, display columns only.
 *
 * Never selects `*`: `authorization_code` and `authorization_email` are withheld from
 * `authenticated` at the COLUMN level, so a `select=*` from a browser session errors -
 * and this runs as the service role, where it would succeed and quietly carry a charging
 * credential into whatever the caller does next.
 */
export async function activePaymentMethod(
  supabase: SupabaseClient,
  farmId: string,
): Promise<{ id: string; card_brand: string | null; last4: string | null } | null> {
  const data = must(
    await supabase
      .from("billing_payment_methods")
      .select("id, card_brand, last4, is_default")
      .eq("farm_id", farmId)
      .eq("status", "active")
      .is("deleted_at", null)
      .order("is_default", { ascending: false })
      .limit(1),
    "billing:active-card",
  );
  const rows = (data ?? []) as unknown as {
    id: string;
    card_brand: string | null;
    last4: string | null;
  }[];
  return rows[0] ?? null;
}

/**
 * The address a NEW hosted checkout is raised against for a farm.
 *
 * == Read this before using it anywhere else ==================================
 * This is for `initializeCheckout` ONLY, the first payment, where no authorization
 * exists yet. It must NEVER be used to charge a stored card. Paystack's rule is explicit:
 * "only the email used to create an authorization can be used to charge it", so a
 * recurring charge takes `billing_payment_methods.authorization_email` (part of the
 * credential, stored beside the code for exactly this reason) and nothing else. Looking
 * the address up again at charge time is how a farm ends up with a card that was captured
 * successfully and can then never be used, because somebody changed their email in
 * between.
 *
 * The farm's OWNER is the billing contact, not whoever happens to be pressing the button.
 * That matters when Rapid Rise starts a checkout on a customer's behalf from support: the
 * transaction must belong to the farmer, not to a staff member.
 *
 * `fallback` is the caller's own address, used only when the farm has no active owner on
 * file, which is a broken farm, but not a reason to refuse a payment.
 */
export async function billingContactEmail(
  supabase: SupabaseClient,
  farmId: string,
  fallback?: string | null,
): Promise<string | null> {
  // Must, not the fallback: a failed read would raise the checkout against whoever pressed
  // the button, which is exactly what the owner rule above exists to stop.
  const data = must(
    await supabase
      .from("users")
      .select("email")
      .eq("farm_id", farmId)
      .eq("role", "owner")
      .eq("active", true)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1),
    "billing:contact-email",
  );
  const rows = (data ?? []) as unknown as { email: string | null }[];
  const owner = rows[0]?.email;
  const chosen = (owner ?? fallback ?? "").trim();
  return chosen === "" ? null : chosen;
}
