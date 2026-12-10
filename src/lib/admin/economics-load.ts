import "server-only";

import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { todayLocal } from "@/lib/format";
import type { createClient } from "@/lib/supabase/server";
import {
  customerEconomics,
  type EconCost,
  type EconFarm,
  type EconInvoice,
  type EconPayment,
  type EconSub,
  type Economics,
} from "@/lib/admin/economics";

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * The rows behind the economics (lib/admin/economics.ts), read with Rapid Rise's own access,
 * as /admin/billing reads them, and the month's direct costs through admin_customer_costs
 * (20261210110000). A failed read is the error screen, never a smaller figure.
 */
export async function loadEconomics(supabase: Client, now: Date, includeTest: boolean): Promise<Economics> {
  const monthStart = `${todayLocal(now).slice(0, 7)}-01`;
  const results = await Promise.all([
    readAll<EconFarm>(() => supabase.from("farms").select("id, name, is_test, deleted_at, billed_through").order("name")),
    readAll<EconSub>(() =>
      supabase.from("billing_subscriptions").select("id, farm_id, status, created_at, trial_ends_on").is("deleted_at", null).order("created_at"),
    ),
    readAll<EconInvoice>(() =>
      supabase
        .from("billing_invoices")
        .select("id, farm_id, kind, status, billing_period, period_start, issued_on, total_incl_cents, ai_usage_incl_cents, storage_incl_cents")
        .in("status", ["open", "paid", "uncollectible"])
        .is("deleted_at", null)
        .order("issued_on"),
    ),
    readAll<EconPayment>(() =>
      supabase.from("billing_payments").select("id, farm_id, amount_incl_cents, paid_at").is("deleted_at", null).order("paid_at"),
    ),
    supabase.rpc("admin_customer_costs", { p_month: monthStart }),
  ]);
  mustAll(results, "admin-economics:reads");
  return customerEconomics({
    farms: (results[0].data ?? []) as EconFarm[],
    subs: (results[1].data ?? []) as EconSub[],
    invoices: (results[2].data ?? []) as EconInvoice[],
    payments: (results[3].data ?? []) as EconPayment[],
    costs: ((results[4].data ?? []) as EconCost[]),
    now,
    includeTest,
  });
}
