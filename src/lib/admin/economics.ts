/**
 * Monthly recurring revenue, sign-up to paid, and cost and margin per customer, for Rapid
 * Rise's admin (10 December 2026). Pure, so the arithmetic is tested on its own; the page reads
 * the rows with the admin's own access and the direct costs through admin_customer_costs.
 *
 *   customer  a billing root (a farm, or the main site its other sites are billed through):
 *             every figure of a site is added to its root's
 *   MRR       for each customer whose latest subscription is paying (active, past_due, grace,
 *             non_renewing), its latest regular bill's plan part (the bill less AI use and
 *             storage, after any deal and referral reward), a year's bill counted as a twelfth
 *   to paid   of the customers whose trial has ended, how many have ever paid
 *   margin    billed this month less the direct cost this month (what the providers charged
 *             Rapid Rise for the customer's AI help, voice and messages); hosting, the
 *             database and email are shared by everyone and not split
 *
 * Test accounts are left out unless asked for, as everywhere on the admin. Months are South
 * African (todayLocal).
 */

import { todayLocal } from "@/lib/format";

export type EconFarm = { id: string; name: string; is_test: boolean; deleted_at: string | null; billed_through: string | null };
export type EconSub = { farm_id: string; status: string; created_at: string; trial_ends_on: string | null };
export type EconInvoice = {
  farm_id: string;
  kind: string;
  status: string;
  billing_period: string;
  period_start: string | null;
  issued_on: string | null;
  total_incl_cents: number;
  ai_usage_incl_cents: number | null;
  storage_incl_cents: number | null;
};
export type EconPayment = { farm_id: string; amount_incl_cents: number; paid_at: string };
export type EconCost = { farm_id: string; cost_cents: number; billed_cents: number };

export type CustomerRow = {
  farmId: string;
  name: string;
  isTest: boolean;
  status: string | null;
  mrrCents: number;
  billedThisMonthCents: number;
  paidThisMonthCents: number;
  directCostCents: number;
  marginCents: number;
};

export type Economics = {
  mrrCents: number;
  payingCustomers: number;
  trialsEnded: number;
  trialsPaid: number;
  rows: CustomerRow[];
};

/** Statuses that are still being paid for (billing_subscription_status). */
export const PAYING_STATUSES = new Set(["active", "past_due", "grace", "non_renewing"]);
const BILLED_STATUSES = new Set(["open", "paid", "uncollectible"]);

/** A regular bill's recurring part, per month. */
export function monthlyRecurringCents(inv: EconInvoice): number {
  const plan = Number(inv.total_incl_cents) - Number(inv.ai_usage_incl_cents ?? 0) - Number(inv.storage_incl_cents ?? 0);
  const perMonth = inv.billing_period === "annual" ? plan / 12 : plan;
  return Math.max(0, Math.round(perMonth));
}

export function customerEconomics(input: {
  farms: readonly EconFarm[];
  subs: readonly EconSub[];
  invoices: readonly EconInvoice[];
  payments: readonly EconPayment[];
  costs: readonly EconCost[];
  now: Date;
  includeTest?: boolean;
}): Economics {
  const byId = new Map(input.farms.map((f) => [f.id, f]));
  const rootOf = (id: string) => byId.get(id)?.billed_through ?? id;
  const counted = (id: string) => {
    const f = byId.get(rootOf(id));
    return !!f && !f.deleted_at && (input.includeTest || !f.is_test);
  };
  const today = todayLocal(input.now);
  const month = today.slice(0, 7);

  const rows = new Map<string, CustomerRow>();
  const row = (id: string): CustomerRow => {
    const root = rootOf(id);
    let r = rows.get(root);
    if (!r) {
      const f = byId.get(root);
      r = { farmId: root, name: f?.name ?? "-", isTest: !!f?.is_test, status: null, mrrCents: 0, billedThisMonthCents: 0, paidThisMonthCents: 0, directCostCents: 0, marginCents: 0 };
      rows.set(root, r);
    }
    return r;
  };

  // The latest subscription of each customer.
  const latestSub = new Map<string, EconSub>();
  for (const s of input.subs) {
    if (!counted(s.farm_id)) continue;
    const root = rootOf(s.farm_id);
    const prev = latestSub.get(root);
    if (!prev || s.created_at > prev.created_at) latestSub.set(root, s);
  }
  for (const [root, s] of latestSub) row(root).status = s.status;

  // MRR from the latest regular bill of each paying customer.
  const latestPeriod = new Map<string, EconInvoice>();
  for (const inv of input.invoices) {
    if (!counted(inv.farm_id) || inv.kind !== "period" || !BILLED_STATUSES.has(inv.status)) continue;
    const root = rootOf(inv.farm_id);
    const prev = latestPeriod.get(root);
    if (!prev || (inv.period_start ?? "") > (prev.period_start ?? "")) latestPeriod.set(root, inv);
  }
  for (const [root, s] of latestSub) {
    const inv = latestPeriod.get(root);
    if (PAYING_STATUSES.has(s.status) && inv) row(root).mrrCents = monthlyRecurringCents(inv);
  }

  // Billed and paid this month.
  for (const inv of input.invoices) {
    if (!counted(inv.farm_id) || !BILLED_STATUSES.has(inv.status) || !inv.issued_on) continue;
    if (inv.issued_on.slice(0, 7) === month) row(inv.farm_id).billedThisMonthCents += Number(inv.total_incl_cents);
  }
  const everPaid = new Set<string>();
  for (const p of input.payments) {
    if (!counted(p.farm_id)) continue;
    if (Number(p.amount_incl_cents) > 0) everPaid.add(rootOf(p.farm_id));
    if (todayLocal(new Date(p.paid_at)).slice(0, 7) === month) row(p.farm_id).paidThisMonthCents += Number(p.amount_incl_cents);
  }

  // Direct cost this month.
  for (const c of input.costs) {
    if (!counted(c.farm_id)) continue;
    row(c.farm_id).directCostCents += Number(c.cost_cents);
  }

  for (const r of rows.values()) r.marginCents = r.billedThisMonthCents - r.directCostCents;

  let trialsEnded = 0;
  let trialsPaid = 0;
  for (const [root, s] of latestSub) {
    if (!s.trial_ends_on || s.trial_ends_on >= today) continue;
    trialsEnded += 1;
    if (everPaid.has(root)) trialsPaid += 1;
  }

  const list = [...rows.values()].sort((a, b) => a.marginCents - b.marginCents || a.name.localeCompare(b.name));
  return {
    mrrCents: list.reduce((s, r) => s + r.mrrCents, 0),
    payingCustomers: list.filter((r) => r.mrrCents > 0).length,
    trialsEnded,
    trialsPaid,
    rows: list,
  };
}
