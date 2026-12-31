/**
 * The Pay button on the stopped-farm pages, `/activate` and `/suspended`, decided in one
 * place so the two say the same thing about the same money.
 *
 * Both pages start the same hosted checkout (`beginCheckout`), and it charges ONE invoice:
 * `openInvoiceForFarm`'s oldest owed one, for its total less what is already paid. So a
 * page must show that amount next to the button, and must not offer the button at all
 * while money is already moving on that invoice.
 *
 * Everything here reads with the SERVICE client, after the page has established that the
 * person may pay (owner or manager on that farm). RLS on the billing tables is
 * `app.is_farm_billing_admin`, which is owner and Rapid Rise only (20260903160000), so a
 * manager, whom both checkout actions admit, read nothing through their own session and
 * was offered a bare Pay button with no amount (review finding app-9).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { must, soft } from "@/lib/supabase/must";
import { addDays, billingToday } from "./policy";
import { openInvoiceForFarm } from "./service";
import { STALE_PENDING_MINUTES } from "./worker";

/**
 * Money already moving on the invoice the Pay button would charge: a checkout open at the
 * bank, since when, and whether it may be gone back to. There used to be a second state,
 * "received", for a `succeeded` attempt, and it could only ever be wrong (review round 5,
 * finding app-1; `settlingOnInvoice` says why).
 */
export type Settling = {
  since: string;
  /** A payment page somebody opened: `beginCheckout` gives the same one again, so going back to it cannot pay twice. */
  resume: boolean;
};

export type SettlingAttempt = { status: string; requested_at: string; kind?: string | null };

/**
 * What the latest pending attempt on the invoice means for the page.
 *
 * A `pending` attempt older than the reconciler's own staleness window is not somebody at
 * a payment page; it is a checkout that was abandoned. Showing "waiting for your bank" for
 * ever would strand them with no way to try again, so the same 30 minutes the worker uses
 * decides it here, and `beginCheckout` asks Paystack about that attempt when Pay is
 * pressed instead of refusing it as "already in progress" until the nightly run (review
 * round 5, finding app-2). One definition, not two.
 *
 * Anything but `pending` is nothing. The read asks for pending only; this holds the line
 * if it is ever handed something else.
 */
export function settlingFrom(attempt: SettlingAttempt | null, nowMs: number): Settling | null {
  if (!attempt || attempt.status !== "pending") return null;
  const ageMinutes = (nowMs - new Date(attempt.requested_at).getTime()) / 60000;
  return ageMinutes < STALE_PENDING_MINUTES ? { since: attempt.requested_at, resume: attempt.kind === "initial_checkout" } : null;
}

/**
 * Is money moving on this invoice right now?
 *
 * The Paystack callback sends the payer to `/billing?checkout=paid`, inside `(app)`, whose
 * layout runs the gate, and the gate keeps answering `pending` or `suspended` until the
 * webhook settles the attempt. So they bounce back to the stopped page, and somebody who
 * had just handed over a card was shown the Pay button again; pressing it was refused by
 * the in-flight index with "a payment on this bill is already in progress", an alarming
 * sentence at the worst moment. The state is read from the LEDGER rather than a query
 * parameter, so it holds however they arrived.
 *
 * PENDING attempts only (review round 5, finding app-1). The read also took `succeeded`
 * ones and answered "payment received, refresh and you will be straight in" with no Pay
 * button. But `app.settle_billing_attempt` marks the attempt succeeded, records the payment
 * and restores the farm in ONE transaction, so by the time a page can see a success the
 * invoice is already paid and is no longer the one being offered. A success on an invoice
 * that is still owed is never "paid seconds ago": the invoice is owed again (an EFT on it
 * was reversed after the card paid the rest), and that farm was told to refresh for ever
 * with no way to pay.
 *
 * Only attempts on THE invoice being paid count (review finding app-1, round 4): the farm's
 * latest attempt of any invoice could belong to a bill long since settled. With no invoice
 * there is nothing that can be settling, so nothing is read.
 *
 * `must`: a failed read here would show the Pay button to somebody whose money was moving.
 */
export async function settlingOnInvoice(
  svc: SupabaseClient,
  farmId: string,
  invoiceId: string | null,
  where: string,
  nowMs: number = Date.now(),
): Promise<Settling | null> {
  if (!invoiceId) return null;
  const data = must(
    await svc
      .from("billing_payment_attempts")
      .select("status, requested_at, kind")
      .eq("farm_id", farmId)
      .eq("invoice_id", invoiceId)
      .eq("status", "pending")
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    where,
  );
  return settlingFrom(data as SettlingAttempt | null, nowMs);
}

/**
 * Days after its due date that an unpaid invoice keeps the farm working
 * (`billing_settings.access_grace_days`, 20261029090100). 7 when it cannot be read, the
 * same default `app.farm_billing_gate` falls back to. Soft: it only decides whether the
 * page adds that more is still overdue, and the decided value is 7.
 */
export async function accessGraceDays(svc: SupabaseClient): Promise<number> {
  const data = soft(
    await svc.from("billing_settings").select("access_grace_days").eq("singleton", true).maybeSingle(),
    "billing:access-grace-days",
  );
  const days = (data as { access_grace_days?: unknown } | null)?.access_grace_days;
  return typeof days === "number" && Number.isInteger(days) && days >= 0 ? days : 7;
}

/** An open, non-service invoice as `/suspended` reads it. */
export type OpenInvoice = {
  id: string;
  total_incl_cents: number;
  amount_paid_cents: number;
  due_on: string | null;
  issued_on: string | null;
};

/**
 * What is still overdue past the grace once `payingId` is paid, in cents: the money that
 * keeps the farm paused after this one checkout (review finding app-4).
 *
 * `/suspended` added up every open invoice, printed that total and "everything comes back
 * the moment it is", above a Pay now that charges one invoice. A farm with two overdue
 * invoices paid what the button asked and was still locked out. The checkout stays one
 * invoice per payment; the page now says what this payment covers and, from this, that
 * more remains.
 *
 * The rule is `app.farm_overdue_since` plus the gate's grace: an invoice counts when it is
 * still owed, not refunded (a refund reopens an invoice that is deliberately not owed), and
 * its due date (or issue date) plus the grace is before today. `today` is the UTC date, as
 * the gate's `current_date` is. The one difference is an invoice with a payment in flight,
 * which the gate leaves out and this counts: the page may then say more remains when that
 * payment is about to clear it, which is the safe way round to be wrong.
 */
export function overdueAfterPaying(
  rows: readonly OpenInvoice[],
  refunded: ReadonlySet<string>,
  payingId: string | null,
  graceDays: number,
  today: string,
): number {
  const before = addDays(today, -graceDays);
  return rows
    .filter((r) => r.id !== payingId && !refunded.has(r.id))
    .filter((r) => r.total_incl_cents > r.amount_paid_cents)
    .filter((r) => {
      const since = r.due_on ?? r.issued_on;
      return since !== null && since < before;
    })
    .reduce((sum, r) => sum + (r.total_incl_cents - r.amount_paid_cents), 0);
}

/**
 * What Pay now charges, what else keeps the farm stopped, and whether money is already
 * moving, for somebody who may pay (service client, see the top of this file).
 *
 * The invoice is chosen by the checkout's own rule (`openInvoiceForFarm`: the oldest owed,
 * not a service invoice, not a refunded one) and its amount is what is still owed on it,
 * exactly what `beginCheckout` charges. The page used to print the total of every open
 * invoice over a button that charges one (review finding app-4); the checkout stays one
 * invoice per payment, and `overdueAfterPaying` says what is left after it.
 *
 * Every read here is `must`. They decide what the page offers and promises, so a failed
 * one shows the error screen and its retry, not an amount, a promise or a Pay button that
 * may be wrong.
 */
export async function stoppedBill(svc: SupabaseClient, farmId: string, where: string) {
  const [paying, openRead, graceDays] = await Promise.all([
    openInvoiceForFarm(svc, farmId),
    svc
      .from("billing_invoices")
      .select("id, total_incl_cents, amount_paid_cents, due_on, issued_on")
      .eq("farm_id", farmId)
      .eq("status", "open")
      // What keeps the farm paused: not a once-off service invoice, nor a change invoice
      // (20261115110000), which is closed rather than owed when it is not paid.
      .not("kind", "in", "(service,change)")
      .is("deleted_at", null)
      .order("due_on", { ascending: true })
      // A farm has a handful of open invoices at most; the cap is for the read guard.
      .limit(50),
    accessGraceDays(svc),
  ]);
  const open = (must(openRead, `${where}:invoices`) ?? []) as OpenInvoice[];
  // A refunded invoice reopens, and is deliberately not owed (the pause and the charge both
  // leave it out): it is not counted as keeping the farm paused.
  const refunds = open.length
    ? ((must(
        await svc
          .from("billing_payments")
          .select("invoice_id")
          .in("invoice_id", open.map((i) => i.id))
          .lt("amount_incl_cents", 0)
          .is("deleted_at", null)
          .limit(100),
        `${where}:refunds`,
      ) ?? []) as { invoice_id: string }[])
    : [];
  const refunded = new Set(refunds.map((r) => r.invoice_id));

  return {
    paying,
    payCents: paying ? Math.max(0, paying.total_incl_cents - paying.amount_paid_cents) : 0,
    dueOn: open.find((i) => i.id === paying?.id)?.due_on ?? null,
    // The South African date, as the gate decides it (20261115120000).
    stillOverdueCents: overdueAfterPaying(open, refunded, paying?.id ?? null, graceDays, billingToday()),
    settling: await settlingOnInvoice(svc, farmId, paying?.id ?? null, `${where}:payment-attempt`),
  };
}
