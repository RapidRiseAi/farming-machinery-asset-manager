// One recorded drive, from its stored positions to what a person reads: the route, how far,
// how long, how fast, and what it cost to run the vehicle that far (3 Dec 2026). Plain data in,
// plain data out, so every rule is tested without a database or a browser.

import { routeSegments, segmentsKm, routeKm, type Point } from "@/lib/map-data";
import { ROUTE_GAP_MS } from "@/lib/limits";
import type { FuelIssueRow } from "@/lib/fuel";
import { computeConsumption } from "@/lib/fuel";

export type DrivePoint = Point & { speed?: number | null };

export type DriveSummary = {
  /** The route in pieces, split at every gap in the recording (map-data routeSegments). */
  segments: [number, number][][];
  /** Kilometres along the pieces, never across a gap. Null when nothing was recorded. */
  km: number | null;
  /** Gaps in the recording: places where the route is unknown. */
  gaps: number;
  firstAt: string | null;
  lastAt: string | null;
  /** Minutes the vehicle was moving, inside the pieces. */
  movingMinutes: number;
  /** Average while moving, km/h. Null below a minute of movement. */
  avgKmh: number | null;
  /** The highest speed the phone reported, km/h. Null when it reported none. */
  maxKmh: number | null;
  points: number;
};

/** Slower than this between two positions counts as standing (GPS drifts a little at rest). */
const MOVING_KMH = 3;

export function summariseDrive(points: DrivePoint[], { gapMs = ROUTE_GAP_MS }: { gapMs?: number } = {}): DriveSummary {
  const ordered = [...points]
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0) && Number.isFinite(Date.parse(p.at)))
    .sort((a, b) => a.at.localeCompare(b.at));
  const segments = routeSegments(ordered, { gapMs });
  const km = segments.length > 0 ? segmentsKm(segments) : null;

  let movingMs = 0;
  for (let i = 1; i < ordered.length; i += 1) {
    const ms = Date.parse(ordered[i].at) - Date.parse(ordered[i - 1].at);
    if (ms <= 0 || ms > gapMs) continue;
    const stepKm = routeKm([[ordered[i - 1].lng, ordered[i - 1].lat], [ordered[i].lng, ordered[i].lat]]);
    const kmh = stepKm / (ms / 3_600_000);
    // Faster than any vehicle: a bad fix, not movement (map-data drops it from the route too).
    if (kmh >= MOVING_KMH && kmh <= 250) movingMs += ms;
  }
  const movingMinutes = Math.round(movingMs / 60_000);
  const reported = ordered.map((p) => p.speed).filter((s): s is number => typeof s === "number" && Number.isFinite(s) && s >= 0 && s <= 250);

  return {
    segments,
    km,
    gaps: Math.max(0, segments.length - 1),
    firstAt: ordered[0]?.at ?? null,
    lastAt: ordered.at(-1)?.at ?? null,
    movingMinutes,
    avgKmh: km != null && movingMs >= 60_000 ? km / (movingMs / 3_600_000) : null,
    maxKmh: reported.length ? Math.max(...reported) : null,
    points: ordered.length,
  };
}

/**
 * A line with at most `max` points, for drawing: the first and last are always kept and the rest
 * evenly spaced. A two-hour drive is thousands of positions; a phone draws a few hundred just as
 * well. Distances are always measured on the full line, never on this one.
 */
export function thinLine(line: [number, number][], max = 800): [number, number][] {
  if (line.length <= max || max < 2) return line;
  const step = (line.length - 1) / (max - 1);
  const out: [number, number][] = [];
  for (let i = 0; i < max; i += 1) out.push(line[Math.round(i * step)]);
  return out;
}

/** Thin every piece of a route so that all of them together stay under `max` points. */
export function thinSegments(segments: [number, number][][], max = 1500): [number, number][][] {
  const total = segments.reduce((n, s) => n + s.length, 0);
  if (total <= max) return segments;
  return segments.map((s) => thinLine(s, Math.max(2, Math.round((s.length / total) * max))));
}

// == What the drive cost ===========================================================================

export type DriveCostInputs = {
  /** Litres per km, from the vehicle's own fill-ups. */
  litresPerKm: number | null;
  /** What a litre cost, from its recent fill-ups, in cents. */
  centsPerLitre: number | null;
  /** Parts, labour, repair invoices and other running costs per km over the last year, cents. */
  upkeepCentsPerKm: number | null;
};

export type DriveCost = {
  fuelLitres: number | null;
  fuelCents: number | null;
  upkeepCents: number | null;
  /** Fuel plus upkeep; null when neither is known. */
  totalCents: number | null;
};

export function driveCost(km: number | null, inputs: DriveCostInputs): DriveCost {
  if (km == null || km <= 0) return { fuelLitres: null, fuelCents: null, upkeepCents: null, totalCents: null };
  const fuelLitres = inputs.litresPerKm != null && inputs.litresPerKm > 0 ? km * inputs.litresPerKm : null;
  const fuelCents = fuelLitres != null && inputs.centsPerLitre != null && inputs.centsPerLitre > 0 ? Math.round(fuelLitres * inputs.centsPerLitre) : null;
  const upkeepCents = inputs.upkeepCentsPerKm != null && inputs.upkeepCentsPerKm > 0 ? Math.round(km * inputs.upkeepCentsPerKm) : null;
  const totalCents = fuelCents == null && upkeepCents == null ? null : (fuelCents ?? 0) + (upkeepCents ?? 0);
  return { fuelLitres, fuelCents, upkeepCents, totalCents };
}

/** Litres per km from a km-metered vehicle's fill-ups; null for hours-metered or too few fills. */
export function litresPerKmFrom(issues: FuelIssueRow[], meterType: string): number | null {
  if (meterType !== "km") return null;
  const c = computeConsumption(issues, meterType);
  // A single interval is one fill-up's guess; two or more is a consumption.
  return c.consumption != null && c.intervals >= 2 ? c.consumption : null;
}

/** The average price of a litre over the most recent fills that carry both a cost and litres. */
export function centsPerLitreFrom(issues: FuelIssueRow[], recent = 5): number | null {
  const priced = [...issues]
    .filter((i) => i.cost_cents != null && i.cost_cents > 0 && i.litres != null && i.litres > 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, recent);
  const litres = priced.reduce((n, i) => n + Number(i.litres), 0);
  const cents = priced.reduce((n, i) => n + Number(i.cost_cents), 0);
  return litres > 0 ? cents / litres : null;
}

/** Costs that come with using the vehicle, not with owning it. Fuel is counted on its own. */
const UPKEEP_TYPES = new Set(["parts", "labour", "invoice", "other"]);

/**
 * Upkeep per km over a window: those costs, dated inside it, over the km driven inside it (the
 * first and last meter readings of the window). Null without at least 100 km between readings:
 * a short span gives a figure nobody should believe.
 */
export function upkeepCentsPerKmFrom(
  costs: { type: string; amount_cents: number | null; occurred_on: string | null }[],
  readings: { reading: number; reading_date: string }[],
  fromYmd: string,
): number | null {
  const inWindow = readings.filter((r) => r.reading_date >= fromYmd && Number.isFinite(Number(r.reading)));
  if (inWindow.length < 2) return null;
  const values = inWindow.map((r) => Number(r.reading));
  const km = Math.max(...values) - Math.min(...values);
  if (km < 100) return null;
  const cents = costs
    .filter((c) => UPKEEP_TYPES.has(c.type) && c.occurred_on != null && c.occurred_on >= fromYmd)
    .reduce((n, c) => n + (c.amount_cents ?? 0), 0);
  return cents > 0 ? cents / km : null;
}

/** A drive still open with nothing heard from it for this long is probably finished. */
export const STALE_DRIVE_MS = 3 * 60 * 60 * 1000;

/** Whether a running drive looks forgotten: nothing recorded for `after` (forgottenAfter). */
export function isStaleDrive(lastHeardAt: string | null, startedAt: string, now: Date = new Date(), after: number = STALE_DRIVE_MS): boolean {
  const last = Date.parse(lastHeardAt ?? startedAt);
  return Number.isFinite(last) && now.getTime() - last > after;
}

/**
 * How long a drive may be quiet before anybody asks. One that belongs to a trip is given the time the trip was planned to
 * take on top, and half a day when nobody planned it: a truck on its way to Durban records nothing for hours.
 */
export function forgottenAfter(trip: { plannedSeconds?: number | null } | null): number {
  if (!trip) return STALE_DRIVE_MS;
  return trip.plannedSeconds ? STALE_DRIVE_MS + trip.plannedSeconds * 1000 : 4 * STALE_DRIVE_MS;
}

/** The last thing a drive was heard to do: a point of its route, a stop, a place. */
export function lastHeard(times: (string | null | undefined)[]): string | null {
  let last: string | null = null;
  for (const at of times) if (at && (!last || Date.parse(at) > Date.parse(last))) last = at;
  return last;
}
