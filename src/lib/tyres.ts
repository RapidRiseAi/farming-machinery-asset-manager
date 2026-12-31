/**
 * Tyres, as the screens read them.
 *
 * Pure functions. The COST arithmetic is SQL's (`app.tyre_life`), because it spans a
 * tyre's whole history across rotations and machines and the inputs live in three tables.
 * What is here is what the screen decides once it has that answer.
 *
 * == The unit is never assumed ===============================================
 * A tractor wears tyres in hours and a truck in kilometres. `tyre_life` returns the unit
 * alongside the number and returns NO unit for a tyre that has run on both, because hours
 * and kilometres cannot be added. Every function here that touches a rate carries that
 * through rather than defaulting to one.
 */

import type { BadgeTone } from "@/components/ui/badge";

/** `public.tyre_status`. */
export const TYRE_STATUSES = ["in_stock", "fitted", "removed", "scrapped"] as const;
/** `public.tyre_axle`. */
export const TYRE_AXLES = ["steer", "drive", "trailer", "implement", "spare", "other"] as const;

export type TyreStatus = (typeof TYRE_STATUSES)[number];
export type TyreAxle = (typeof TYRE_AXLES)[number];

/** One row of `public.tyre_life`. */
export type TyreLifeRow = {
  tyre_id: string;
  brand: string | null;
  pattern: string | null;
  size: string | null;
  serial_no: string | null;
  status: TyreStatus;
  /** Null for somebody who may not see what things cost. */
  purchase_cost_cents: number | null;
  new_tread_mm: number | null;
  latest_tread_mm: number | null;
  latest_checked_on: string | null;
  latest_pressure_kpa: number | null;
  machine_id: string | null;
  machine_name: string | null;
  position_label: string | null;
  axle: TyreAxle | null;
  fitted_on: string | null;
  units_run: number | null;
  meter_type: "hours" | "km" | "none" | null;
  cost_per_unit_cents: number | null;
};

/** One stretch of a tyre on one vehicle; still on it while `removed_on` is empty. */
export type TyreFitment = {
  id: string; machine_id: string; axle: TyreAxle; position_label: string | null; fitted_on: string; fitted_reading: number | null;
  removed_on: string | null; removed_reading: number | null; removal_reason: string | null;
};

/**
 * The legal minimum on a public road in South Africa is 1mm across the tread.
 *
 * Used as the point at which a tyre is REPLACE rather than WATCH, because below it a truck
 * on the R63 is not roadworthy. A farm implement never on a public road is a different
 * question, which is why this is a floor for the warning and not a rule about the machine.
 */
export const LEGAL_MIN_TREAD_MM = 1;

/** Below this a tyre is worth planning to replace rather than reacting to. */
export const WATCH_TREAD_MM = 4;
/** And with a quarter left of what it had: a tractor tyre starts at 40 mm and more, and is spent long before 4. */
export const WATCH_SHARE = 0.25;

export type TreadVerdict = "replace" | "watch" | "ok" | "unknown";

/**
 * What the tread reading means, for the screens and the assistant alike.
 *
 * `unknown` when nobody has measured it, which is NOT the same as fine. A tyre with no reading is
 * the one a farm should go and look at, so it is said rather than left silent.
 */
export function treadVerdict(row: Pick<TyreLifeRow, "latest_tread_mm" | "new_tread_mm">): TreadVerdict {
  const mm = row.latest_tread_mm;
  if (mm == null) return "unknown";
  if (mm <= LEGAL_MIN_TREAD_MM) return "replace";
  if (mm <= WATCH_TREAD_MM || (row.new_tread_mm != null && mm <= row.new_tread_mm * WATCH_SHARE)) return "watch";
  return "ok";
}

export function treadLook(v: TreadVerdict): { tone: BadgeTone; shape: "square" | "triangle" | "dot" | "ring"; labelKey: string } {
  switch (v) {
    case "replace":
      return { tone: "danger", shape: "square", labelKey: "tyres.treadReplace" };
    case "watch":
      return { tone: "warning", shape: "triangle", labelKey: "tyres.treadWatch" };
    case "ok":
      return { tone: "ok", shape: "dot", labelKey: "tyres.treadOk" };
    default:
      return { tone: "neutral", shape: "ring", labelKey: "tyres.treadUnknown" };
  }
}

/**
 * How much of the tread is LEFT, as a percentage, or null when it cannot be known.
 *
 * Needs both the baseline and a reading: 9mm means nothing without the 20 it started at.
 * Clamped to 0-100 so a reading taken on the wrong tyre cannot render a bar off the end
 * of its track.
 */
export function treadLeftPct(row: Pick<TyreLifeRow, "new_tread_mm" | "latest_tread_mm">): number | null {
  const { new_tread_mm: base, latest_tread_mm: now } = row;
  if (base == null || now == null || base <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((now / base) * 100)));
}

/**
 * How much further a tyre goes before the legal minimum, by how it has worn on this vehicle; null when that cannot be
 * said. `points` are what the tread and the meter read together, oldest first. A meter that went backwards was replaced
 * or typed wrong, and less than half a millimetre is less than a gauge tells: neither is a rate.
 */
export function treadForecast(
  points: readonly { reading: number | null; tread: number | null }[],
  now: number | null,
): number | null {
  const known = points.filter((p): p is { reading: number; tread: number } => p.reading != null && p.tread != null);
  const first = known[0];
  const last = known.at(-1);
  if (!first || !last || known.some((p, i) => i > 0 && p.reading < known[i - 1].reading)) return null;
  const worn = first.tread - last.tread;
  if (worn < 0.5 || last.reading <= first.reading) return null;
  const perMm = (last.reading - first.reading) / worn;
  const since = Math.max(0, (now ?? last.reading) - last.reading);
  return Math.max(0, (last.tread - LEGAL_MIN_TREAD_MM) * perMm - since);
}

/** What a tyre is called: "Bridgestone Dueler A/T 001", else its size; null when nothing was written down. */
export function tyreName(row: Pick<TyreLifeRow, "brand" | "pattern" | "size">): string | null {
  return [row.brand, row.pattern].filter(Boolean).join(" ") || row.size || null;
}

/** What to write under the name: the size, unless the size is the name. */
export function tyreSize(row: Pick<TyreLifeRow, "brand" | "pattern" | "size">): string | null {
  return row.brand || row.pattern ? row.size : null;
}

/** Badge for a tyre that is on nothing. One that is "fitted" to nothing was on a vehicle that has been removed since. */
export function statusLook(s: TyreStatus): { tone: BadgeTone; labelKey: string } {
  switch (s) {
    case "fitted":
      return { tone: "warning", labelKey: "tyres.gone" };
    case "in_stock":
      return { tone: "info", labelKey: "tyres.statusInStock" };
    case "removed":
      return { tone: "neutral", labelKey: "tyres.statusRemoved" };
    default:
      return { tone: "neutral", labelKey: "tyres.statusScrapped" };
  }
}

/**
 * The rate, as a key and its substitutions, or null when it cannot be stated.
 *
 * Null covers three cases that all mean "do not print a number": no cost recorded, nothing
 * run yet, and a tyre that has been on both an hours machine and a km machine. The last is
 * the one worth being careful about, because a sum of hours and kilometres looks exactly
 * like an answer.
 */
export function ratePhrase(
  row: Pick<TyreLifeRow, "cost_per_unit_cents" | "meter_type">,
): { key: string; cents: number } | null {
  if (row.cost_per_unit_cents == null || row.meter_type == null) return null;
  if (row.meter_type === "hours") return { key: "tyres.ratePerHour", cents: row.cost_per_unit_cents };
  if (row.meter_type === "km") return { key: "tyres.ratePerKm", cents: row.cost_per_unit_cents };
  return null;
}

// == Places on a vehicle ===========================================================================================

/** What the form sends for "no vehicle yet", and for a place there is no word for. */
export const IN_STORE = "store";
export const OTHER_PLACE = "other";

/** A place somebody can tap instead of typing. `key` is its word under `tyrePlace.*`. */
export type WheelPlace = { key: string; axle: TyreAxle };

const at = (axle: TyreAxle, ...keys: string[]): WheelPlace[] => keys.map((key) => ({ key, axle }));
const FOUR = ["leftFront", "rightFront", "leftRear", "rightRear"];
const DUALS = ["leftRearOuter", "leftRearInner", "rightRearInner", "rightRearOuter"];
const SPARE: WheelPlace = { key: "spare", axle: "spare" };

/**
 * The places a kind of vehicle has, in the order somebody walks round it. Only a start: a rig with five axles names its
 * own, and the place is kept as words.
 */
export function wheelPlaces(machineType: string | null | undefined): WheelPlace[] {
  switch (machineType) {
    case "motorcycle":
      return [...at("steer", "front"), ...at("drive", "rear")];
    case "truck":
    case "truck_tractor":
    case "bus":
      return [...at("steer", "leftFront", "rightFront"), ...at("drive", ...DUALS), SPARE];
    case "trailer":
      return [...at("trailer", ...FOUR), SPARE];
    case "implement":
      return [...at("implement", "left", "right"), SPARE];
    default:
      return [...at("steer", "leftFront", "rightFront"), ...at("drive", "leftRear", "rightRear"), SPARE];
  }
}

/** Every place there is a word for. */
export const PLACE_KEYS: readonly string[] = ["leftFront", "rightFront", "leftRear", "rightRear", ...DUALS, "front", "rear", "left", "right", "spare"];

/** Front to back, the spare last: the order somebody walks round a vehicle. */
const WALK: readonly TyreAxle[] = ["steer", "drive", "trailer", "implement", "other", "spare"];

/** The tyres that are ON a vehicle, vehicle by vehicle, and those that are not. */
export function groupByMachine(rows: readonly TyreLifeRow[]): {
  machines: { id: string; name: string; tyres: TyreLifeRow[] }[];
  unfitted: TyreLifeRow[];
} {
  const machines = new Map<string, { id: string; name: string; tyres: TyreLifeRow[] }>();
  const unfitted: TyreLifeRow[] = [];
  for (const r of rows) {
    if (!r.machine_id || !r.machine_name) {
      unfitted.push(r);
      continue;
    }
    const entry = machines.get(r.machine_id) ?? { id: r.machine_id, name: r.machine_name, tyres: [] };
    entry.tyres.push(r);
    machines.set(r.machine_id, entry);
  }
  for (const m of machines.values()) {
    m.tyres.sort((a, b) =>
      WALK.indexOf(a.axle ?? "other") - WALK.indexOf(b.axle ?? "other")
      || (a.position_label ?? "").localeCompare(b.position_label ?? "", undefined, { numeric: true }));
  }
  return {
    machines: [...machines.values()].sort((a, b) => a.name.localeCompare(b.name)),
    unfitted: unfitted.sort((a, b) => TYRE_STATUSES.indexOf(a.status) - TYRE_STATUSES.indexOf(b.status)
      || (tyreName(a) ?? "").localeCompare(tyreName(b) ?? "")),
  };
}

/** The figures above the list. Only a tyre that is on something is a job: one that was scrapped needs no replacing. */
export function tyreTotals(rows: readonly TyreLifeRow[]): { fitted: number; replace: number; watch: number; unknown: number; spendCents: number } {
  const totals = { fitted: 0, replace: 0, watch: 0, unknown: 0, spendCents: 0 };
  for (const r of rows) {
    totals.spendCents += r.purchase_cost_cents ?? 0;
    if (r.status !== "fitted") continue;
    totals.fitted += 1;
    const v = treadVerdict(r);
    if (v !== "ok") totals[v] += 1;
  }
  return totals;
}

/** What the list can be cut down to; `machine` is one vehicle's. */
export const TYRE_SHOWS = ["replace", "watch", "unknown", "on", "off", "scrapped"] as const;
export type TyreShow = (typeof TYRE_SHOWS)[number];

export function tyreShown(row: TyreLifeRow, show: TyreShow | undefined): boolean {
  if (show === "scrapped") return row.status === "scrapped";
  if (row.status === "scrapped") return false;
  if (show === "off") return row.status !== "fitted";
  if (show === "on") return row.status === "fitted";
  return show ? row.status === "fitted" && treadVerdict(row) === show : true;
}
