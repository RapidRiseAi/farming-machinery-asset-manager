/**
 * The business at a glance, for Rapid Rise's admin home (9 December 2026): money collected,
 * money owed, sign-ups, cancellations and trials about to end. Pure, so the arithmetic is
 * tested on its own; the page reads the rows with the admin's own access, as /admin/billing
 * does, and test farms are left out unless asked for (as everywhere on the admin).
 *
 * Months and weeks are South African (todayLocal): a payment at 01:00 SAST on the 1st is
 * this month's, not last month's, whatever the server's clock says.
 */

import { todayLocal } from "@/lib/format";

export type BizFarm = { id: string; is_test: boolean; created_at: string; deleted_at: string | null };
export type BizSub = { farm_id: string; status: string; created_at: string; cancelled_at: string | null; trial_ends_on: string | null };
export type BizInvoice = { id: string; farm_id: string; status: string; total_incl_cents: number; amount_paid_cents: number };
export type BizPayment = { farm_id: string; amount_incl_cents: number; paid_at: string };

export type BusinessNumbers = {
  /** Paid in this calendar month (refunds, which are negative, taken off). */
  collectedThisMonthCents: number;
  collectedLastMonthCents: number;
  /** Still owed on issued invoices (status open), and how many. */
  owedCents: number;
  openInvoices: number;
  /** Businesses that signed up this calendar month. */
  newThisMonth: number;
  /** Subscriptions cancelled this calendar month. */
  cancelledThisMonth: number;
  /** Trials whose last day is within the next seven days, today included. */
  trialsEndingThisWeek: number;
};

/** "2026-12" for a moment, in South Africa. */
function monthOf(iso: string): string {
  return todayLocal(new Date(iso)).slice(0, 7);
}

function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function businessNumbers(input: {
  farms: readonly BizFarm[];
  subs: readonly BizSub[];
  invoices: readonly BizInvoice[];
  payments: readonly BizPayment[];
  /** Invoices with money paid back on them: open again, and not owed (`owedByFarm` in lib/billing/view.ts). */
  refunded?: ReadonlySet<string>;
  now: Date;
  includeTest?: boolean;
}): BusinessNumbers {
  const counted = new Set(
    input.farms.filter((f) => !f.deleted_at && (input.includeTest || !f.is_test)).map((f) => f.id),
  );
  const today = todayLocal(input.now);
  const thisMonth = today.slice(0, 7);
  const lastMonth = previousMonth(thisMonth);
  const weekEnd = addDays(today, 6);

  let collectedThisMonthCents = 0;
  let collectedLastMonthCents = 0;
  for (const p of input.payments) {
    if (!counted.has(p.farm_id)) continue;
    const month = monthOf(p.paid_at);
    if (month === thisMonth) collectedThisMonthCents += Number(p.amount_incl_cents);
    else if (month === lastMonth) collectedLastMonthCents += Number(p.amount_incl_cents);
  }

  let owedCents = 0;
  let openInvoices = 0;
  for (const i of input.invoices) {
    if (!counted.has(i.farm_id) || i.status !== "open" || input.refunded?.has(i.id)) continue;
    openInvoices += 1;
    owedCents += Math.max(0, Number(i.total_incl_cents) - Number(i.amount_paid_cents));
  }

  const newThisMonth = input.farms.filter(
    (f) => counted.has(f.id) && monthOf(f.created_at) === thisMonth,
  ).length;
  const cancelledThisMonth = input.subs.filter(
    (s) => counted.has(s.farm_id) && s.cancelled_at && monthOf(s.cancelled_at) === thisMonth,
  ).length;
  const trialsEndingThisWeek = input.subs.filter(
    (s) => counted.has(s.farm_id) && s.status === "trialing" && s.trial_ends_on != null
      && s.trial_ends_on >= today && s.trial_ends_on <= weekEnd,
  ).length;

  return { collectedThisMonthCents, collectedLastMonthCents, owedCents, openInvoices, newThisMonth, cancelledThisMonth, trialsEndingThisWeek };
}
