import "server-only";

import { soft } from "@/lib/supabase/must";
import type { createClient } from "@/lib/supabase/server";

/**
 * The vehicle this person is driving now, for a form that asks which one (31 Dec 2026, open request 48): fuel, a problem.
 * Only a drive begun in the last day; one that somebody forgot to finish says nothing about today. It is a first choice in
 * a box, so a failed read leaves the box empty and the page goes on.
 */
export async function drivingNow(supabase: Awaited<ReturnType<typeof createClient>>, farmId: string | null, personId: string): Promise<string | null> {
  if (!farmId) return null;
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const rows = soft(
    await supabase.from("driving_sessions").select("machine_id").eq("farm_id", farmId).eq("driver_id", personId)
      .is("ended_at", null).gte("started_at", since).limit(1),
    "driving-now",
  ) as { machine_id: string }[] | null;
  return rows?.[0]?.machine_id ?? null;
}
