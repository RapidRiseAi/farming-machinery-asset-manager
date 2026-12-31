import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { TyrePlaces, TyreVehicle } from "@/components/tyres/tyre-place-fields";
import { lastReadingLine } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { must, mustAll } from "@/lib/supabase/must";
import { readAll } from "@/lib/supabase/read-all";
import { placeKey, tyreTitle } from "@/lib/tyre-words";
import { wheelPlaces, type TyreFitment, type TyreLifeRow } from "@/lib/tyres";

export type TyreMachine = {
  id: string; name: string; type: string; status: string; meter_type: string | null; current_reading: number | null; current_reading_date: string | null;
};

/** A tyre stays with a vehicle that was sold or taken out of use; it is no job of this business any more. */
export const vehicleGone = (m: Pick<TyreMachine, "status"> | undefined) => m?.status === "sold" || m?.status === "retired";

/**
 * Every tyre of a business and the vehicles they can go on. A failed read raises: it showed "no tyres yet" and R0 spent.
 * Tyres of a vehicle the reader may not see have no vehicle here (row security): a driver is not told of them at all.
 */
export async function readTyres(supabase: SupabaseClient, farmId: string, { all }: { all: boolean }): Promise<{ rows: TyreLifeRow[]; machines: TyreMachine[] }> {
  const results = await Promise.all([
    readAll<TyreLifeRow>(() => supabase.rpc("tyre_life", { p_farm: farmId }), { key: "tyre_id" }),
    readAll<TyreMachine>(() => supabase
      .from("machines").select("id, name, type, status, meter_type, current_reading, current_reading_date")
      .eq("farm_id", farmId).is("deleted_at", null)
      // Detailed tyre fitment is a full asset's (20261114090200).
      .eq("profile", "full").order("name")),
  ]);
  mustAll(results, "tyres");
  const rows = results[0].data ?? [];
  return { rows: all ? rows : rows.filter((r) => r.status !== "fitted" || r.machine_id), machines: results[1].data ?? [] };
}

/** The vehicles and their places for the forms, with who stands where; `except` is the tyre that is being moved. */
export function tyreVehicles({ rows, machines }: { rows: readonly TyreLifeRow[]; machines: readonly TyreMachine[] }, locale: Lang, except?: string): {
  vehicles: TyreVehicle[]; places: TyrePlaces;
} {
  const taken = new Map<string, Record<string, string>>();
  for (const r of rows) {
    const key = placeKey(r.position_label);
    if (!r.machine_id || !key || r.tyre_id === except) continue;
    taken.set(r.machine_id, { ...taken.get(r.machine_id), [key]: tyreTitle(r, locale) });
  }
  const vehicles = machines.filter((m) => !vehicleGone(m)).map((m) => ({
    id: m.id, name: m.name, kind: m.type, taken: taken.get(m.id) ?? {},
    last: lastReadingLine(m.current_reading, m.meter_type, m.current_reading_date, locale),
  }));
  const places = Object.fromEntries([...new Set(vehicles.map((v) => v.kind))].map((kind) => [
    kind, wheelPlaces(kind).map((p) => ({ key: p.key, label: t(`tyrePlace.${p.key}`, locale) })),
  ]));
  return { vehicles, places };
}

export type TyreDetailRow = {
  id: string; farm_id: string; brand: string | null; pattern: string | null; size: string | null; serial_no: string | null;
  purchase_date: string | null; supplier: string | null; new_tread_mm: number | null; notes: string | null;
};
export type TyreCheckRow = { id: string; checked_on: string; tread_mm: number | null; reading: number | null; pressure_kpa: number | null; notes: string | null; checked_by: string | null };

/** How many measurements a tyre's own page lists: one a week for ten years. */
export const CHECKS_SHOWN = 500;

/** One tyre with its measurements and the places it has been, newest first; null when it is not here for this reader. */
export async function readTyre(supabase: SupabaseClient, id: string) {
  const tyre = must(await supabase
    .from("tyres").select("id, farm_id, brand, pattern, size, serial_no, purchase_date, supplier, new_tread_mm, notes")
    .eq("id", id).is("deleted_at", null).maybeSingle(), "tyre:tyre") as TyreDetailRow | null;
  if (!tyre) return null;
  const results = await Promise.all([
    supabase.rpc("tyre_life", { p_farm: tyre.farm_id }).eq("tyre_id", id).limit(1),
    supabase.from("tyre_checks").select("id, checked_on, tread_mm, reading, pressure_kpa, notes, checked_by").eq("tyre_id", id).is("deleted_at", null)
      .order("checked_on", { ascending: false }).order("created_at", { ascending: false }).limit(CHECKS_SHOWN),
    supabase.from("tyre_fitments").select("id, machine_id, axle, position_label, fitted_on, fitted_reading, removed_on, removed_reading, removal_reason")
      .eq("tyre_id", id).is("deleted_at", null).order("fitted_on", { ascending: false }).order("created_at", { ascending: false }).limit(200),
  ]);
  mustAll(results, "tyre:page");
  const life = (results[0].data as TyreLifeRow[] | null)?.[0];
  if (!life) return null;
  return { tyre, life, checks: (results[1].data as TyreCheckRow[] | null) ?? [], fitments: (results[2].data as TyreFitment[] | null) ?? [] };
}
