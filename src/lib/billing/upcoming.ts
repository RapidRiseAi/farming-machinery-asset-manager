import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { CapacitySummary } from "@/components/machines/asset-views";
import { soft } from "@/lib/supabase/must";
import { createServiceClient } from "@/lib/supabase/service";
import { creditBalance } from "./service";
import { storageStatus, type StorageStatus } from "./storage";
import type { AcceptedAgreement, SubscriptionRow } from "./view";

const AGREEMENT_COLUMNS =
  "billing_period, space_period_incl_cents, min_spaces, assumed_full_assets, equipment_included, equipment_period_incl_cents, vat_rate_bps, effective_from";

/** What goes on the next bill besides the plan, and what comes off it (`upcomingBill` in ./view.ts adds it up). */
export type UpcomingParts = {
  /** The account's credit in cents. */
  credit: number;
  /** The customer's pooled storage (20261118120000); null where another site pays, or when it cannot be read. */
  storage: StorageStatus | null;
  /** A referral reward waiting (20261210100000), in basis points: the oldest free one is what the next regular bill takes. */
  rewardBps: number | null;
  /** A Done-For-You agreement accepted and not yet begun: the bill it starts with is raised on its price. */
  agreement: AcceptedAgreement | null;
  /** What is in use, with the sites billed through this one: that is what the invoice run counts. */
  capacity: CapacitySummary | null;
};

/**
 * Each part on its own: one that cannot be read leaves its line out and is reported, never the whole page with it.
 *
 * Read through the reader's own session (RLS: the payer and Rapid Rise only), except the credit, whose function is
 * service-role only like every billing RPC.
 */
export async function readUpcoming(
  supabase: SupabaseClient,
  farmId: string,
  sub: Pick<SubscriptionRow, "id"> | null,
  billedThrough: string | null,
): Promise<UpcomingParts> {
  const [credit, storage, reward, agreement, capacity] = await Promise.all([
    sub ? creditBalance(createServiceClient(), sub.id) : null,
    billedThrough ? null : storageStatus(supabase, farmId),
    sub ? supabase.from("referral_credits").select("percent_bps").eq("farm_id", farmId).is("invoice_id", null).order("created_at").limit(1) : null,
    sub ? supabase.from("done_for_you_quotes").select(AGREEMENT_COLUMNS).eq("farm_id", farmId).eq("status", "accepted")
      .order("effective_from").limit(1).maybeSingle() : null,
    sub ? supabase.rpc("asset_capacity_summary", { p_farm: farmId }) : null,
  ]);
  return {
    credit: credit ?? 0,
    storage,
    rewardBps: (reward ? (soft(reward, "billing:referral-credit") as { percent_bps: number }[] | null) : null)?.[0]?.percent_bps ?? null,
    agreement: (agreement ? (soft(agreement, "billing:agreement") as AcceptedAgreement | null) : null) ?? null,
    capacity: (capacity ? (soft(capacity, "billing:capacity") as CapacitySummary | null) : null) ?? null,
  };
}
