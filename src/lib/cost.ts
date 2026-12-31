/**
 * Cost & TCO helpers shared by machine detail and reports, so both surfaces compute
 * the same numbers (fixes gap-analysis D-2/D-3). All money is integer cents, ex-VAT.
 */

/** The ledger's own kinds, which are the database's: what a budget can be set for. */
export const COST_TYPES = [
  "purchase",
  // Interest and fees only, per instalment as it falls due (20261028110400). Capital is
  // never a cost: the machine's price is already its "purchase" entry.
  "finance",
  // Lease, rental and hire payments as they fall due (20261028110000).
  "lease",
  "fuel",
  "parts",
  "labour",
  "invoice",
  "other",
] as const;
export type CostType = (typeof COST_TYPES)[number];

/**
 * What the money went on, as the screens say it: the ledger's kinds, with insurance and the other contracts on a vehicle
 * apart from "other". R22 680 of insurance read as "Other" and counted as repairs until 30 Dec 2026.
 */
export const COST_KINDS = ["purchase", "finance", "lease", "contract", "fuel", "parts", "labour", "invoice", "other"] as const;
export type CostKind = (typeof COST_KINDS)[number];

export type CostBreakdown = Record<CostKind, number>;

/** A row of the cost ledger, as far as these sums need it. */
export type CostEntry = { type: string; source_type?: string | null; amount_cents: number | string | null };

/** What an entry is for. */
export function costKind(row: Pick<CostEntry, "type" | "source_type">): CostKind {
  if (row.type === "other" && row.source_type === "asset_contract") return "contract";
  return (COST_TYPES as readonly string[]).includes(row.type) ? (row.type as CostType) : "other";
}

/**
 * What was spent: everything the ledger holds, except what was paid for the vehicle itself. The one meaning of "spent" on
 * the dashboard, a vehicle's page and the reports, so the three cannot show three figures for the same month.
 */
export function spentCents(rows: readonly CostEntry[]): number {
  return rows.reduce((total, r) => (costKind(r) === "purchase" ? total : total + Number(r.amount_cents ?? 0)), 0);
}

/** Keeping it going: parts, labour, workshops' invoices and the other lines of a job card. Not fuel, insurance or finance. */
export const REPAIR_KINDS: readonly CostKind[] = ["parts", "labour", "invoice", "other"];
export function repairCents(breakdown: CostBreakdown): number {
  return REPAIR_KINDS.reduce((total, kind) => total + breakdown[kind], 0);
}

function emptyBreakdown(): CostBreakdown {
  return { purchase: 0, finance: 0, lease: 0, contract: 0, fuel: 0, parts: 0, labour: 0, invoice: 0, other: 0 };
}

/** Sum the ledger's rows into what the money went on, and the total (cents). */
export function summariseCosts(
  rows: readonly CostEntry[],
): { total: number; breakdown: CostBreakdown } {
  const breakdown = emptyBreakdown();
  let total = 0;
  for (const r of rows) {
    const amt = Number(r.amount_cents ?? 0);
    total += amt;
    breakdown[costKind(r)] += amt;
  }
  return { total, breakdown };
}

/**
 * Cost per meter unit on a consistent lifetime basis: lifetime TCO ÷ lifetime meter
 * reading (Scope §23). This is the single definition used by BOTH machine detail and
 * reports, a lifetime numerator over a lifetime denominator, so cost-per-hour and
 * cost-per-km never disagree between the two surfaces (D-2). Returns integer cents, or
 * null when the reading is missing / zero. `reading` is the vehicle's whole life: with a meter
 * that was replaced that is `lifetimeReading` (lib/meter-life.ts), never the new meter alone.
 */
export function costPerMeter(tcoCents: number, reading: number | null | undefined): number | null {
  return reading != null && reading > 0 ? Math.round(tcoCents / reading) : null;
}
