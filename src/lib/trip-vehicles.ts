import { captureError } from "@/lib/observability";
import { must } from "@/lib/supabase/must";
import { readByIds } from "@/lib/supabase/read-all";
import { createServiceClient } from "@/lib/supabase/service";

/** A vehicle or trailer a trip names: its name and what its clock says, and nothing else about it. */
export type TripVehicle = { id: string; name: string; meter_type: string | null; current_reading: number | null; current_reading_date: string | null };
type Named = { machine_id: string; trailer_id?: string | null; second_trailer_id?: string | null };

/**
 * The vehicles of trips THE READER HAS ALREADY READ with their own session (29 Dec 2026, open request 48; trailers
 * since 6 Dec 2026). A driver may open only the vehicles assigned to them, so a trip planned for them on any other one
 * named it "-", and its distance was counted in hours. The trip itself is theirs; what it is driven with is part of it.
 */
export async function tripVehicles(farmId: string, trips: Named[]): Promise<Map<string, TripVehicle>> {
  const ids = [...new Set(trips.flatMap((x) => [x.machine_id, x.trailer_id, x.second_trailer_id]).filter((id): id is string => !!id))];
  const found = new Map<string, TripVehicle>();
  if (!farmId || ids.length === 0) return found;
  const service = createServiceClient();
  for (let at = 0; at < ids.length; at += 100) {
    const { data, error } = await service.from("machines")
      .select("id, name, meter_type, current_reading, current_reading_date")
      .in("id", ids.slice(at, at + 100)).eq("farm_id", farmId);
    // Without them the trip still opens; a vehicle without its name reads "-", as before.
    if (error) { captureError(error, { where: "trips:vehicles" }); break; }
    for (const row of (data ?? []) as TripVehicle[]) found.set(row.id, row);
  }
  return found;
}

/** A vehicle as a logbook names it: with its registration, which an audit goes by. */
export type LogbookVehicle = { id: string; name: string; reg_no: string | null; meter_type: string };

/**
 * The vehicles of the diesel records THE READER HAS ALREADY READ, sold and removed ones too (30 Dec 2026). It raises
 * where the two above carry on: a logbook that cannot say which vehicle the diesel went into is not a logbook.
 */
export async function logbookVehicles(farmId: string, ids: Iterable<string | null>): Promise<Map<string, LogbookVehicle>> {
  const named = [...new Set(ids)].filter((id): id is string => !!id);
  const rows = must(await readByIds<LogbookVehicle>(named, (chunk) => createServiceClient()
    .from("machines").select("id, name, reg_no, meter_type").eq("farm_id", farmId).in("id", chunk)), "logbook:vehicles");
  return new Map((rows ?? []).map((v) => [v.id, v]));
}

/** Names for the vehicles of these drives that the list to choose from no longer holds: sold, or taken off since. */
export async function addVehiclesOnRecord(farmId: string, names: Map<string, string>, ids: Iterable<string>): Promise<Map<string, string>> {
  const missing = [...new Set(ids)].filter((id) => !names.has(id)).map((id) => ({ machine_id: id }));
  for (const v of (await tripVehicles(farmId, missing)).values()) names.set(v.id, v.name);
  return names;
}
