import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { readMachineFinancials } from "@/lib/cost-visibility";
import { captureError } from "@/lib/observability";
import { readAll, type Pageable } from "@/lib/supabase/read-all";

type Row = Record<string, unknown>;

/**
 * Adds the amounts that the tables themselves do not give out, for somebody who may see the farm's costs: what a vehicle
 * cost and still owes (`machine_financials`, 20260903074350) and what a tyre cost (`tyre_life`, 20261230120000). The
 * caller has asked whether this person may see costs; the database asks again.
 */
export async function addWithheldCosts(session: SupabaseClient, table: string, farmId: string, rows: Row[]): Promise<void> {
  if (table === "machines") {
    // One question for each vehicle, ten at a time.
    for (let i = 0; i < rows.length; i += 10) {
      const batch = rows.slice(i, i + 10);
      const figures = await Promise.all(batch.map((m) => readMachineFinancials(session, String(m.id))));
      batch.forEach((m, j) => {
        const money: Row = { ...figures[j] };
        delete money.machine_id;
        delete money.farm_id;
        Object.assign(m, money);
      });
    }
  }
  if (table === "tyres" && rows.length > 0) {
    const read = await readAll<Row>(() => session.rpc("tyre_life", { p_farm: farmId }) as unknown as Pageable, { key: "tyre_id" });
    if (read.error) captureError(read.error, { where: "export:tyre-costs", farmId });
    const cost = new Map((read.data ?? []).map((r) => [r.tyre_id, r.purchase_cost_cents]));
    for (const row of rows) row.purchase_cost_cents = cost.get(row.id) ?? null;
  }
}
