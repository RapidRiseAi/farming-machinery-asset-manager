import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { captureError } from "@/lib/observability";
import { setupSteps, type SetupStep } from "@/lib/setup-steps";
import { ReadFailed } from "@/lib/supabase/must";
import { teamOf } from "@/lib/team";

/**
 * How far a business is with setting up, for the card on its first screen (the dashboard, or
 * the vehicle list on a plan without one) and for `/onboarding`.
 *
 * Every count is of ONE business. A person with two used to see both added together, so the
 * second one's steps were ticked by the first one's vehicles (30 Dec 2026).
 */

/**
 * How many people are on this business's team: those whose home it is, and those who were
 * given access to it from another. Null when it could not be read.
 */
export async function teamSize(supabase: SupabaseClient, farmId: string): Promise<number | null> {
  const { data, error } = await teamOf(supabase, farmId);
  if (error) {
    // The card is a nudge: without the count it is left out, and somebody hears why.
    captureError(new ReadFailed("setup:team-size", error), { where: "setup:team-size", farmId });
    return null;
  }
  return data.length;
}

export type SetupProgress = { done: number; total: number; next: SetupStep };

/** The step to do next, or null when the owner hid the card or everything is done. */
export function setupProgress(
  settings: Record<string, unknown>,
  counts: { machines: number; plans: number; users: number | null },
): SetupProgress | null {
  if (settings.setup_card_dismissed_at || counts.users == null) return null;
  const steps = setupSteps({
    machines: counts.machines,
    plans: counts.plans,
    qrLabelsDone: !!settings.qr_labels_printed_at,
    users: counts.users,
  });
  const next = steps.find((s) => !s.done);
  return next ? { done: steps.filter((s) => s.done).length, total: steps.length, next } : null;
}
