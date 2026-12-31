"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireProfile } from "@/lib/auth";
import { PLANS, BILLING_PERIODS } from "@/lib/entitlements";
import {
  BILLING_RPC,
  changeSubscriptionPlan,
  getAttemptById,
  getInvoiceById,
} from "@/lib/billing/service";
import { reconcileAttemptById, retryInvoiceCharge } from "@/lib/billing/worker";
import { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { isIsoDate, isUuid } from "@/lib/ids";
import { classifyFailure, errorCode, type DbFailure } from "@/lib/action-errors";
import { parseRandsToCents } from "@/lib/money";
import { captureError } from "@/lib/observability";
import { maxBytesForMime } from "@/lib/limits";
import { commitUpload, failUpload, verifiedIntentFor } from "@/lib/upload/server";
import { runOnce } from "@/lib/request-claim";
import { typedNumber } from "@/lib/typed-number";

/**
 * Rapid Rise's own billing controls.
 *
 * == Two ways money comes in, each with its evidence ==========================
 * A card payment is written only by `app.settle_billing_attempt`, reached only from a
 * VERIFIED provider answer. Since 20261029100000 a payment made outside the app (EFT,
 * cash) can be recorded by hand (`adminRecordPayment`), because the founder decided such
 * payments are allowed, and a farm that paid by EFT could otherwise never be activated.
 * It carries its own evidence instead: the proof of payment is stored, the admin who
 * recorded it is named, the bank reference cannot be recorded twice, it cannot exceed what
 * is owed or overlap a card payment in flight, and a reversal names who and why. There is
 * still no "clear this attempt": a card attempt is only ever settled by asking Paystack.
 *
 * What Rapid Rise can do instead is ASK: reconcile an attempt against Paystack, retry a
 * charge through the same locked sequence the worker uses, change what a farm has bought,
 * and read the kill switch. Every one of those either produces evidence or is evidence.
 *
 * == The role check ===========================================================
 * `rr_admin`, re-checked server-side in every action. Not "the admin area rendered, so
 * they must be an admin", a server action is an endpoint, reachable by anyone who knows
 * its id, and it is authorized on its own or it is not authorized at all.
 */

/**
 * Back to the console with an error code, and to the farm the admin was on when it is known.
 *
 * `code` is the code itself, and it is URL-encoded HERE, exactly once. `errorCode()` already
 * returns its code encoded for a template string, and bouncing that encoded it a second
 * time (app-2): Next decodes the query once, so `errorMessage()` was handed
 * `BILLING%3A%20that%20bank...`, matched nothing, and every refusal the database explained
 * (a duplicate bank reference, more than is owed) read "Something did not work. Please try
 * again", which no retry could fix. A database failure therefore goes through `failure()`,
 * which hands back the plain code.
 *
 * The farm (app-7): the farm panel and its dialogs exist only while `?farm=` is set, so a
 * refusal without it left the admin on the list, to find the farm again and retype the
 * amount, the reference, the date and the proof. Only a well-formed id is carried.
 */
function bounce(code: string, farmId?: string | null): never {
  redirect(`/admin/billing?error=${encodeURIComponent(code)}${isUuid(farmId) ? `&farm=${farmId}` : ""}`);
}

/**
 * The same for what was saved. A customer's bill is a page of its own since 31 Dec 2026 (`?farm=`), so an answer without
 * the customer put the admin back on the list, away from the bill they had just changed.
 */
function done(code: string, farmId?: string | null): string {
  return `/admin/billing?${isUuid(farmId) ? `farm=${farmId}&` : ""}saved=${code}`;
}

/**
 * The code for a failed database call, NOT URL-encoded (`bounce` encodes it). A refusal our
 * SQL raises keeps its words for `errorMessage()` to map; anything else is reported by
 * `errorCode()` and becomes "try again".
 */
function failure(error: DbFailure, where: string): string {
  return decodeURIComponent(errorCode(error, where, "billing-save-failed"));
}

/**
 * A typed amount in rands, as cents, or null when it cannot be read one way only (app-5).
 *
 * This was `Number(raw.replace(",", "."))`, which read "1,500", a common way to write one
 * thousand five hundred, as R1,50: the database then recorded that EFT, or raised that
 * training line, 1 000 times smaller than typed, under a success banner. The shared reading
 * in `parseRandsToCents` takes "1,500" and "1 500,00" as R1 500 and "250,50" as R250,50, and
 * refuses "1,2345". It reads a lone dot as the decimal point and keeps two places, so
 * "1.500" would still be R1,50: more than two digits after a dot is refused here as well,
 * since no amount of money is written that way and a thousands dot is the likelier meaning.
 *
 * And only the three shapes money is written in (review round 5, finding app-7): plain
 * ("1500", "250,50"), comma thousands with a dot decimal ("1,500.50") and dot thousands
 * with a comma decimal ("1.500,50"). "0,005" was read as R5,00 and "1,50.00" as R150,00,
 * both saved under a success banner. A grouped number never starts with a 0 group, and no
 * number starts with a 0 unless it is the 0 before a decimal. A leading minus is let
 * through so the caller's "more than zero" check answers it.
 */
function randsToCents(raw: string): number | null {
  const s = String(raw).trim().replace(/^R\s*/i, "").replace(/[\s   ']/g, "");
  const shaped =
    /^-?\d+([.,]\d{1,2})?$/.test(s) ||
    /^-?[1-9]\d{0,2}(,\d{3})+(\.\d{1,2})?$/.test(s) ||
    /^-?[1-9]\d{0,2}(\.\d{3})+(,\d{1,2})?$/.test(s);
  if (!shaped || /^-?0\d/.test(s)) return null;
  const cents = parseRandsToCents(raw);
  if (cents == null || !Number.isSafeInteger(cents)) return null;
  if (/\.\d{3,}$/.test(raw.replace(/[\s']/g, ""))) return null;
  return cents;
}

/**
 * Why `app.change_billing_plan` refused, as one of our own sentences. It answers in words, and until 31 Dec 2026 every
 * one of them read "That did not save. Please try again", which no second try could change.
 */
function planRefusal(message: string): string {
  if (/paused subscription/i.test(message)) return "billing-change-paused";
  if (/needs at least/i.test(message)) return "billing-plan-needs-slots";
  if (/has ended/i.test(message)) return "billing-subscription-ended";
  if (/no confirmed price/i.test(message)) return "billing-plan-unpriced";
  return "billing-save-failed";
}

/** Today as YYYY-MM-DD on the farm calendar (Johannesburg). */
function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Rapid Rise only. Not exported, a `"use server"` file exports only actions. */
async function requireRrAdmin(): Promise<void> {
  const profile = await requireProfile();
  if (profile.role !== "rr_admin") bounce("forbidden");
}

/**
 * Ask Paystack what happened to one attempt.
 *
 * The ONLY safe resolution for an `unknown`, the status a lost HTTP response leaves
 * behind, which blocks its invoice precisely so that nobody charges again to find out.
 * This verifies THAT EXACT REFERENCE and settles from the answer, so the outcome is
 * whatever actually happened rather than whatever we assumed.
 *
 * A verified success is checked against the same five fields the webhook checks: our
 * reference, the expected amount, ZAR, `status: success`, and the farm and invoice in the
 * metadata. A reconciler that were even slightly more trusting than the webhook would be
 * the way around the webhook.
 */
export async function adminReconcileAttempt(formData: FormData): Promise<void> {
  await requireRrAdmin();
  const attemptId = String(formData.get("attempt_id") ?? "").trim();
  if (!attemptId) bounce("missing-id");

  const supabase = createServiceClient();
  const attempt = await getAttemptById(supabase, attemptId);
  if (!attempt) bounce("not-found");

  const outcome = await reconcileAttemptById(supabase, attemptId);
  revalidatePath("/admin/billing");

  switch (outcome.result) {
    case "succeeded":
      redirect(done("reconciled-paid", attempt.farm_id));
    case "failed":
    case "abandoned":
      redirect(done("reconciled-closed", attempt.farm_id));
    case "refused":
      // The provider described a transaction that is not the charge we raised. Recorded
      // on the attempt, not settled, and surfaced as its own outcome rather than folded
      // into a generic failure, this is the case somebody has to look at.
      bounce("billing-mismatch", attempt.farm_id);
    case "still-open":
      redirect(done("reconciled-open", attempt.farm_id));
    default:
      bounce("billing-reconcile-failed", attempt.farm_id);
  }
}

/**
 * Retry a charge on a farm's behalf.
 *
 * Goes through exactly the same claim → charge → settle sequence as the nightly worker,
 * so it inherits the in-flight lock rather than sitting beside it. An invoice with an
 * `unknown` attempt cannot be retried from here either, it has to be reconciled first,
 * which is the correct order and the one a support ticket most wants to skip.
 */
export async function adminRetryCharge(formData: FormData): Promise<void> {
  await requireRrAdmin();
  const invoiceId = String(formData.get("invoice_id") ?? "").trim();
  if (!invoiceId) bounce("missing-id");

  const supabase = createServiceClient();
  const invoice = await getInvoiceById(supabase, invoiceId);
  if (!invoice) bounce("not-found");

  const outcome = await retryInvoiceCharge(supabase, {
    invoiceId: invoice.id,
    farmId: invoice.farm_id,
    kind: "manual_retry",
  });
  revalidatePath("/admin/billing");

  switch (outcome.result) {
    case "succeeded":
      redirect(done("charged", invoice.farm_id));
    case "failed":
      bounce("billing-declined", invoice.farm_id);
    case "unknown":
      redirect(done("checking", invoice.farm_id));
    case "abandoned":
      bounce("billing-checkout-failed", invoice.farm_id);
    case "skipped":
      bounce(
        outcome.reason === "charging-disabled" || outcome.reason === "provider-unavailable"
          ? "billing-unavailable"
          : outcome.reason === "no-stored-card"
            ? "billing-no-card"
            : outcome.reason === "claimed-elsewhere"
              ? "billing-in-flight"
              : outcome.reason === "below-minimum"
                ? "billing-below-minimum"
                : outcome.reason === "amount-changed"
                  ? "billing-amount-changed"
                  : "billing-nothing-due",
        invoice.farm_id,
      );
    default:
      bounce("billing-checkout-failed", invoice.farm_id);
  }
}

/**
 * Change a farm's plan, the bill and the features together.
 *
 * This used to write `billing_subscriptions.plan` alone, so an upgrade charged more and
 * granted nothing while a downgrade charged less and took nothing away. The rules now live
 * in `app.change_billing_plan`: a rank increase on the same term applies immediately and
 * raises a pro-rata invoice; everything else is scheduled for period end; and a farm
 * downgraded for NON-PAYMENT has the upgrade recorded as what it will be restored to
 * rather than handed back, which is the protection the old half-write was reaching for.
 *
 * Those rules are in SQL because two screens call them, and a rule in one screen is a rule
 * the other one does not have.
 *
 * The plan and the period are validated against the shipped vocabulary rather than passed
 * through: they arrive in a form body, and the column is an enum whose rejection would
 * otherwise reach a user as a Postgres error.
 */
export async function adminSetPlan(formData: FormData): Promise<void> {
  await requireRrAdmin();
  const farmId = String(formData.get("farmId") ?? "").trim();
  const subscriptionId = String(formData.get("subscription_id") ?? "").trim();
  const plan = String(formData.get("plan") ?? "").trim();
  const billingPeriod = String(formData.get("billing_period") ?? "").trim();
  if (!subscriptionId) bounce("missing-id", farmId);
  if (!(PLANS as readonly string[]).includes(plan)) bounce("billing-bad-plan", farmId);
  if (!(BILLING_PERIODS as readonly string[]).includes(billingPeriod)) bounce("billing-bad-period", farmId);

  const supabase = createServiceClient();
  const { result, error } = await changeSubscriptionPlan(supabase, {
    subscriptionId,
    plan,
    billingPeriod,
  });
  if (error) bounce(planRefusal(error.message), farmId);

  revalidatePath("/admin/billing");
  // Say which of the three things happened. "Saved" is not enough when one branch has
  // just charged somebody money and another has queued a change for three weeks' time.
  redirect(done(
    result?.applied === "scheduled" ? "plan-scheduled" : result?.applied === "no_change" ? "plan-unchanged" : "plan",
    farmId,
  ));
}

/**
 * Put a farm on a subscription.
 *
 * Nothing in the product did this. `beginCheckout` refuses with
 * `billing-no-subscription`, so a farm could never start paying and the whole feature was
 * reachable only by hand-writing a row into `billing_subscriptions`, which is not a way
 * to onboard a paying customer.
 *
 * The rules live in `app.start_billing_subscription`, not here: the trial length comes
 * from `billing_settings` so policy is set in one place, the "one live subscription per
 * farm" refusal is the unique index turned into a sentence, and `current_period_start` is
 * left null so the first BILLED period starts when billing starts rather than on the day
 * somebody pressed this button.
 *
 * `p_trial_days` is offered because the two cases that need it are real: a farm onboarded
 * mid-cycle who negotiated their own trial, and a test that needs an invoice today rather
 * than in a fortnight. Left blank, the farm gets the standard trial.
 *
 * This does NOT charge anything. It creates the subscription; the first invoice is raised
 * by the nightly pass (or immediately, when the trial is zero), and payment still needs
 * the farm to add a card.
 */
export async function adminStartSubscription(formData: FormData): Promise<void> {
  await requireRrAdmin();

  const farmId = String(formData.get("farm_id") ?? "").trim();
  const plan = String(formData.get("plan") ?? "").trim();
  const billingPeriod = String(formData.get("billing_period") ?? "").trim();
  const trialRaw = String(formData.get("trial_days") ?? "").trim();

  if (!/^[0-9a-f-]{36}$/i.test(farmId)) bounce("missing-id");
  if (!(PLANS as readonly string[]).includes(plan)) bounce("billing-bad-plan", farmId);
  if (!(BILLING_PERIODS as readonly string[]).includes(billingPeriod)) bounce("billing-bad-period", farmId);

  // Blank means "use the policy". A number means this farm, deliberately, gets that many
  // days, including zero, which is how a test gets an invoice it can actually pay.
  let trialDays: number | null = null;
  if (trialRaw !== "") {
    const n = Number(trialRaw);
    if (!Number.isInteger(n) || n < 0 || n > 365) bounce("billing-bad-trial", farmId);
    trialDays = n;
  }

  const supabase = createServiceClient();
  const { error } = await supabase.rpc(BILLING_RPC.startSubscription, {
    p_farm: farmId,
    p_plan: plan,
    p_period: billingPeriod,
    p_trial_days: trialDays,
  });
  if (error) {
    // The one refusal worth its own message: they already have one, and the admin should
    // be told that rather than "save failed".
    bounce(error.code === "23505" ? "billing-already-subscribed" : "billing-save-failed", farmId);
  }

  revalidatePath("/admin/billing");
  redirect(done("subscription", farmId));
}

/**
 * Give a farm a price nobody else has.
 *
 * `SCOPE.md` §12 sells a Founding Farmer rate "locked for life" to the first twenty farms
 * and there was no way to give one. Price PINNING, the only mechanism the engine had -
 * grandfathers a farm onto the version it signed up at, which stops a price rising; it
 * does not make one lower. So every founding promise made so far was one the billing
 * engine could not keep.
 *
 * == Why it does not write the columns directly ===============================
 * The rules live in `public.billing_set_subscription_discount`: percentage OR amount and
 * never both, a percentage inside 0,01-100%, an amount above zero. An `update` from here
 * would be a second place those rules have to be right, and the one that gets forgotten.
 *
 * == Blank clears it ==========================================================
 * Both fields empty removes the deal, which is the same call with two nulls. Ending a
 * discount by setting `until` to yesterday would leave a row that reads as a live deal to
 * anybody looking at the farm later.
 *
 * == What it does NOT touch ===================================================
 * Any invoice already raised. The discount is frozen onto an invoice while it is a draft,
 * so changing this today cannot restate a document the customer has already been sent or
 * paid. It applies from the next invoice, and the farm's own `/billing` screen quotes the
 * new figure immediately because it mirrors the same rule.
 */
export async function adminSetDiscount(formData: FormData): Promise<void> {
  await requireRrAdmin();

  const farmId = String(formData.get("farm_id") ?? "").trim();
  const subscriptionId = String(formData.get("subscription_id") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(subscriptionId)) bounce("missing-id", farmId);

  const percentRaw = String(formData.get("percent") ?? "").trim();
  const randsRaw = String(formData.get("rands") ?? "").trim();
  const label = String(formData.get("label") ?? "").trim();
  const untilRaw = String(formData.get("until") ?? "").trim();

  if (percentRaw !== "" && randsRaw !== "") bounce("billing-discount-both", farmId);

  // Entered as a percentage and as RANDS, because that is what the conversation was in.
  // Stored as basis points and cents, because that is what money is in this codebase.
  let percentBps: number | null = null;
  if (percentRaw !== "") {
    const n = typedNumber(percentRaw);
    if (n == null || n <= 0 || n > 100) bounce("billing-discount-bad", farmId);
    percentBps = Math.round(n * 100);
    if (percentBps < 1) bounce("billing-discount-bad", farmId);
  }

  // Read as the payment and service amounts are (app-5): "1,500" off is R1 500 off, never R1,50.
  let fixedCents: number | null = null;
  if (randsRaw !== "") {
    const cents = randsToCents(randsRaw);
    if (cents == null) bounce("billing-amount-unclear", farmId);
    if (cents < 1) bounce("billing-discount-bad", farmId);
    fixedCents = cents;
  }

  // Null is not "no end date I forgot to set", it is the Founding Farmer default, and it
  // is what "locked for life" means.
  let until: string | null = null;
  if (untilRaw !== "") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(untilRaw)) bounce("billing-discount-bad", farmId);
    until = untilRaw;
  }
  // A deal always has an end or review date (founder record of 26 October 2026: Founding
  // Farmer terms are negotiated per farm with a mandatory end or review date). "For life"
  // is a review date somebody chose, never an empty box. Clearing a deal needs none.
  if ((percentBps != null || fixedCents != null) && (until == null || until <= todayIso())) {
    bounce("billing-discount-needs-end", farmId);
  }

  const supabase = createServiceClient();
  const { error } = await supabase.rpc(BILLING_RPC.setSubscriptionDiscount, {
    p_subscription: subscriptionId,
    p_percent_bps: percentBps,
    p_fixed_cents: fixedCents,
    p_label: label || null,
    p_until: until,
  });
  if (error) bounce("billing-save-failed", farmId);

  revalidatePath("/admin/billing");
  revalidatePath("/billing");
  redirect(done(percentBps == null && fixedCents == null ? "discount-cleared" : "discount", farmId));
}

/** Proof files: a bank confirmation or a slip, the catalogue's limit for its type (src/lib/limits.ts). */
const PROOF_TYPES: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * Does a payment row name this proof (app-3)? "unknown" when the question fails too,
 * whether it answers with an error or throws, so the caller keeps the file.
 */
async function proofRecorded(
  supabase: ReturnType<typeof createServiceClient>,
  path: string,
  farmId: string,
): Promise<"yes" | "no" | "unknown"> {
  try {
    const { data, error } = await supabase.from("billing_payments").select("id").eq("proof_path", path).limit(1);
    if (error) {
      captureError(error, { where: "admin-billing:manual-payment-lookup", farmId });
      return "unknown";
    }
    return (data ?? []).length > 0 ? "yes" : "no";
  } catch (thrown) {
    captureError(thrown, { where: "admin-billing:manual-payment-lookup", farmId });
    return "unknown";
  }
}

/**
 * Record a payment made outside the app: an EFT, cash, or other (20261029100000).
 *
 * The proof is stored first (service-only bucket billing-proofs) and the payment recorded
 * second; if recording is refused, the stored proof is removed again, so no orphan file
 * outlives a payment that never was. The database refuses everything a person could get
 * wrong (more than is owed, the same bank reference twice, a card payment in flight, a
 * date in the future) and, once the invoice is paid in full, activates a sign-up or
 * resumes a suspended farm exactly as a card payment does.
 *
 * == Only a refusal proves nothing was recorded (app-3) =======================
 * The proof used to be removed on ANY error. When the connection drops after Postgres has
 * committed, supabase-js answers `{ message: "TypeError: fetch failed", code: "" }`: the
 * payment row exists, its `proof_path` names the file, and deleting the file then left the
 * payment that activated or resumed a farm with no evidence. A refusal (the database said
 * no, the classification `errorCode` already uses, or 42501 from the role check) rolled
 * everything back, so its file goes. Anything else is ASKED: the path is unique to this
 * request, so a payment row naming it is the payment, recorded, and the admin is told so;
 * no row and the file goes; a lookup that fails too keeps the file, as an orphan file
 * costs nothing and a payment without its proof cannot be put right. Each such case is
 * reported, a lost answer is ours to know about.
 */
export async function adminRecordPayment(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  const farmId = String(formData.get("farm_id") ?? "").trim();
  if (profile.role !== "rr_admin") bounce("forbidden", farmId);

  const invoiceId = String(formData.get("invoice_id") ?? "").trim();
  const method = String(formData.get("method") ?? "").trim();
  const reference = String(formData.get("reference") ?? "").trim();
  const received = String(formData.get("received_on") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();
  const randsRaw = String(formData.get("amount") ?? "").trim();
  const proof = formData.get("proof");
  if (!isUuid(farmId) || !isUuid(invoiceId)) bounce("missing-id", farmId);
  if (!isIsoDate(received) || !randsRaw) bounce("billing-manual-bad", farmId);
  const amountCents = randsToCents(randsRaw);
  if (amountCents == null) bounce("billing-amount-unclear", farmId);
  if (amountCents <= 0) bounce("billing-manual-bad", farmId);
  // The current page sent the proof straight to Storage (the upload pipeline, a PDF up to
  // 50 MB, unchanged): judge it here. An older page posts the file itself.
  const intentValue = formData.get("upload_intent_id");
  const direct = typeof intentValue === "string" && intentValue
    ? await verifiedIntentFor(intentValue, profile.id, { kind: "billing_payment" })
    : null;
  if (direct?.state === "refused") bounce(direct.code, farmId);
  if (direct?.state === "verified" && direct.intent.farm_id !== farmId) bounce("upload-target", farmId);
  if (!direct) {
    if (!(proof instanceof File) || proof.size === 0) bounce("billing-manual-proof", farmId);
    if (!PROOF_TYPES[proof.type]) bounce("billing-manual-proof-type", farmId);
    if (proof.size > maxBytesForMime(proof.type)) bounce("billing-manual-proof-big", farmId);
  }

  const supabase = createServiceClient();
  const legacy = proof instanceof File ? proof : null;
  const path = direct?.state === "verified"
    ? direct.intent.object_path
    : `${farmId}/${invoiceId}/${crypto.randomUUID()}.${PROOF_TYPES[legacy?.type ?? ""]}`;
  const stored = direct || !legacy
    ? { error: null }
    : await supabase.storage.from("billing-proofs").upload(path, legacy, { contentType: legacy.type });
  if (stored.error) {
    // Type and size are checked above, so a storage refusal here is ours (a bucket or a
    // limit out of step), and reported; the admin is told nothing was recorded.
    captureError(stored.error, { where: "admin-billing:manual-proof", farmId });
    bounce("billing-manual-proof-failed", farmId);
  }

  const { error } = await supabase.rpc(BILLING_RPC.recordManualPayment, {
    p_invoice: invoiceId,
    p_amount_cents: amountCents,
    p_method: method,
    p_bank_reference: reference,
    p_received_on: received,
    p_note: note || null,
    p_proof_path: path,
    p_by: profile.id,
  });
  // A direct upload's path is the same on every retry of this form, so even a refusal
  // (the same bank reference twice) may be the answer to an earlier attempt that recorded
  // the payment: its proof is never removed without asking first.
  const finishProof = async () => {
    if (direct?.state !== "verified") return;
    const committed = await commitUpload(await createClient(), direct.svc, direct.intent, { recordId: invoiceId });
    if (committed.state === "refused") captureError(new Error(committed.code), { where: "admin-billing:manual-proof-commit", farmId });
  };
  if (error) {
    const refused = !classifyFailure(error).report || error.code === "42501";
    if (!refused || direct) {
      const recorded = await proofRecorded(supabase, path, farmId);
      if (!refused) captureError(error, { where: "admin-billing:manual-payment", farmId, extra: { code: error.code || null, recorded } });
      if (recorded === "unknown") bounce("try-again", farmId);
      if (recorded === "yes") {
        await finishProof();
        revalidatePath("/admin/billing");
        redirect(`/admin/billing?farm=${farmId}&saved=payment-recorded`);
      }
    }
    if (direct?.state === "verified") {
      await failUpload(direct.svc, direct.intent, "refused");
    } else {
      const removed = await supabase.storage.from("billing-proofs").remove([path]);
      if (removed.error) captureError(removed.error, { where: "admin-billing:manual-proof-cleanup", farmId });
    }
    // The ambiguous case is already reported above, so it is not reported a second time.
    bounce(refused ? failure(error, "admin-billing:manual-payment") : "try-again", farmId);
  }

  await finishProof();
  revalidatePath("/admin/billing");
  redirect(`/admin/billing?farm=${farmId}&saved=payment-recorded`);
}

/**
 * Raise a once-off service invoice: onboarding, installation, training, QR stickers, or a
 * line of its own (20261029110000). One row per catalogue service: a quantity and a price
 * (rands) on a row includes it; an empty row is left out. Never charged to a card by the
 * nightly run and never a reason to pause the farm; paid by EFT or its link.
 */
export async function adminRaiseServiceInvoice(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  const farmId = String(formData.get("farm_id") ?? "").trim();
  if (profile.role !== "rr_admin") bounce("forbidden", farmId);
  if (!isUuid(farmId)) bounce("missing-id");
  const due = String(formData.get("due_on") ?? "").trim();
  if (due && !isIsoDate(due)) bounce("billing-service-bad", farmId);

  const lines: { code: string | null; description: string; qty: number; unit_price_cents: number }[] = [];
  for (let i = 0; i < 6; i += 1) {
    const description = String(formData.get(`line_${i}_description`) ?? "").trim();
    const qtyRaw = String(formData.get(`line_${i}_qty`) ?? "").trim();
    const priceRaw = String(formData.get(`line_${i}_price`) ?? "").trim();
    // A row is included by its quantity: a catalogue price is prefilled on its row, so a
    // price alone does not mean the service was meant.
    if (!qtyRaw) continue;
    const qty = Number(qtyRaw);
    // A blank price was `Number("")`, which is 0, so a line without one went out free.
    if (!description || !priceRaw || !Number.isInteger(qty) || qty < 1) bounce("billing-service-bad", farmId);
    // The database's own ceiling (20261029110000), checked here first only because a bigger
    // number does not fit its integer cast and came back as a failure, not as its sentence.
    if (qty > 10000) bounce("billing-service-qty", farmId);
    const priceCents = randsToCents(priceRaw);
    if (priceCents == null) bounce("billing-amount-unclear", farmId);
    if (priceCents < 0) bounce("billing-service-bad", farmId);
    const code = String(formData.get(`line_${i}_code`) ?? "").trim() || null;
    lines.push({ code, description, qty, unit_price_cents: priceCents });
  }
  if (lines.length === 0) bounce("billing-service-empty", farmId);

  // Once per request (review round 5, finding app-8): the same post twice, from a tap before
  // the page woke or a browser resubmitting a slow response, raised two identical invoices
  // the farm could then pay twice by EFT. A refusal releases the claim, so a corrected
  // retry is a new attempt; a repeat of one that saved lands on its result.
  const supabase = createServiceClient();
  return runOnce(
    formData,
    "admin-billing:service-invoice",
    async () => {
      const { error } = await supabase.rpc(BILLING_RPC.raiseServiceInvoice, {
        p_farm: farmId,
        p_lines: lines,
        p_due_on: due || null,
        p_by: profile.id,
      });
      if (error) bounce(failure(error, "admin-billing:service-invoice"), farmId);
      revalidatePath("/admin/billing");
      return `/admin/billing?farm=${farmId}&saved=service-invoice`;
    },
    { whileRunning: `/admin/billing?farm=${farmId}&error=still-saving` },
  );
}

/** Take back a payment recorded by hand (a bounced EFT, a typing mistake), with a reason. */
export async function adminReversePayment(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  const farmId = String(formData.get("farm_id") ?? "").trim();
  if (profile.role !== "rr_admin") bounce("forbidden", farmId);
  const paymentId = String(formData.get("payment_id") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  if (!isUuid(farmId) || !isUuid(paymentId)) bounce("missing-id", farmId);
  if (!reason) bounce("billing-manual-reason", farmId);

  const supabase = createServiceClient();
  const { error } = await supabase.rpc(BILLING_RPC.reverseManualPayment, {
    p_payment: paymentId,
    p_reason: reason,
    p_by: profile.id,
  });
  if (error) bounce(failure(error, "admin-billing:manual-reverse"), farmId);

  revalidatePath("/admin/billing");
  redirect(`/admin/billing?farm=${farmId}&saved=payment-reversed`);
}

/**
 * Keep a farm open past the seven days' grace, until a date and for a reason (an EFT the
 * bank has confirmed, a farmer in hospital). Lifts a suspension at once; the farm is
 * suspended again by the nightly run if it is still unpaid after the date. Up to 60 days.
 * Service role, with the acting admin passed in (20261029090100), like the discount setter.
 */
export async function adminExtendAccess(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  const farmId = String(formData.get("farm_id") ?? "").trim();
  if (profile.role !== "rr_admin") bounce("forbidden", farmId);

  const until = String(formData.get("until") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  if (!isUuid(farmId)) bounce("missing-id");
  if (!isIsoDate(until)) bounce("billing-extend-bad", farmId);
  if (!reason) bounce("billing-extend-reason", farmId);

  const supabase = createServiceClient();
  const { error } = await supabase.rpc(BILLING_RPC.extendAccess, {
    p_farm: farmId,
    p_until: until,
    p_reason: reason,
    p_by: profile.id,
  });
  // Every refusal by its own words. This used to turn any 22023 into the date sentence,
  // so "say why", "no subscription" and "only a paused or overdue farm" (app-8) all read
  // "Choose a date from today up to 60 days ahead".
  if (error) bounce(failure(error, "admin-billing:extend-access"), farmId);

  revalidatePath("/admin/billing");
  // Back to the farm it was done for (app-7), as the other admin actions return.
  redirect(`/admin/billing?farm=${farmId}&saved=access-extended`);
}

const QUOTE_REQUEST_STATUSES = ["new", "contacted", "quoted", "closed"];

/**
 * Where a larger customer's quote request stands (20261115130000). Answered ones leave the list: until 31 Dec 2026 no
 * screen could say so, and a request stood there for ever. Through the admin's own session: the table's policy is Rapid
 * Rise's alone, and its audit trail names who changed it.
 */
export async function adminUpdateQuoteRequest(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  if (profile.role !== "rr_admin") bounce("forbidden");
  const id = String(formData.get("quote_request") ?? "").trim();
  const status = String(formData.get("status") ?? "").trim();
  if (!isUuid(id) || !QUOTE_REQUEST_STATUSES.includes(status)) bounce("missing-id");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("capacity_quote_requests")
    .update({ status, handled_by: status === "new" ? null : profile.id, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) bounce(failure(error, "admin-billing:quote-request"));
  if (!data) bounce("not-found");
  revalidatePath("/admin/billing");
  redirect(done("quote"));
}

/**
 * Rapid Rise's EFT banking details, as customers see them on /activate beside their invoice
 * number (20261105100000). Saved through the admin's own session, so the audit trail names
 * who changed where customers send money. Empty clears it: card payment only.
 */
export async function adminSetEftDetails(formData: FormData): Promise<void> {
  await requireRrAdmin();
  const raw = String(formData.get("eft_instructions") ?? "").replace(/\r\n/g, "\n").trim();
  if (raw.length > 1000) bounce("billing-eft-too-long");
  const supabase = await createClient();
  const { error } = await supabase
    .from("billing_settings")
    .update({ eft_instructions: raw || null })
    .eq("singleton", true);
  if (error) bounce("billing-save-failed");
  revalidatePath("/admin/billing");
  redirect(done("eft"));
}
