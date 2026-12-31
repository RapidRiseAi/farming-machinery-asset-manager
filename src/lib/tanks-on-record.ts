import "server-only";

import { captureError } from "@/lib/observability";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Names for the tanks of records THE READER HAS ALREADY READ, when the list no longer holds them: a tank that was taken
 * off keeps its name on every litre that went through it (30 Dec 2026, open request 48).
 */
export async function addTanksOnRecord(farmId: string, names: Map<string, string>, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const missing = [...new Set(ids)].filter((id): id is string => !!id && !names.has(id));
  if (!farmId || missing.length === 0) return names;
  const { data, error } = await createServiceClient().from("fuel_tanks").select("id, name").eq("farm_id", farmId).in("id", missing.slice(0, 100));
  // Without them the record still shows; it says "Tank".
  if (error) { captureError(error, { where: "fuel:tanks-on-record" }); return names; }
  for (const row of (data ?? []) as { id: string; name: string }[]) names.set(row.id, row.name);
  return names;
}
