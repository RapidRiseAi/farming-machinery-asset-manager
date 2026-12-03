/**
 * Turning stored points into what the map draws. Plain data in, plain data out, so it can be
 * tested without a browser.
 */

import { ROUTE_GAP_MS, ROUTE_JUMP_KM } from "@/lib/limits";

export type Point = { lat: number; lng: number; at: string };
export type TrackedPoint = Point & { machineId: string };

/** The newest point for each vehicle: where it was last seen. */
export function lastSeen<T extends TrackedPoint>(points: T[]): T[] {
  const latest = new Map<string, T>();
  for (const p of points) {
    const held = latest.get(p.machineId);
    if (!held || held.at < p.at) latest.set(p.machineId, p);
  }
  return [...latest.values()];
}

/** A route as map coordinates, oldest first. A point with no real position is left out. */
export function routeLine(points: Point[]): [number, number][] {
  return [...points]
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((p) => [p.lng, p.lat]);
}

/**
 * A route as separate pieces, split wherever the recording has a gap: two positions further apart
 * in time than ROUTE_GAP_MS, or a step longer than ROUTE_JUMP_KM that would need more than 250 km/h
 * (a bad fix). Nothing is drawn or counted across a gap: where the vehicle went there is unknown.
 * Pieces of a single position are left out (a dot is not a route).
 */
export function routeSegments(
  points: Point[],
  { gapMs = ROUTE_GAP_MS, jumpKm = ROUTE_JUMP_KM, maxKmh = 250 }: { gapMs?: number; jumpKm?: number; maxKmh?: number } = {},
): [number, number][][] {
  const ordered = [...points]
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0) && Number.isFinite(Date.parse(p.at)))
    .sort((a, b) => a.at.localeCompare(b.at));
  const segments: [number, number][][] = [];
  let current: [number, number][] = [];
  let previous: Point | null = null;
  for (const p of ordered) {
    if (previous) {
      const ms = Date.parse(p.at) - Date.parse(previous.at);
      const km = routeKm([[previous.lng, previous.lat], [p.lng, p.lat]]);
      const tooFast = km > jumpKm && km / Math.max(ms / 3_600_000, 1 / 3600) > maxKmh;
      if (ms > gapMs || tooFast) {
        if (current.length > 1) segments.push(current);
        current = [];
      }
    }
    current.push([p.lng, p.lat]);
    previous = p;
  }
  if (current.length > 1) segments.push(current);
  return segments;
}

/** The distance recorded along the pieces, never across the gaps between them. */
export function segmentsKm(segments: [number, number][][]): number {
  return segments.reduce((sum, s) => sum + routeKm(s), 0);
}

/** The box around some points, for fitting the map to them. Null with nothing to show. */
export function boundsOf(points: { lat: number; lng: number }[]): [[number, number], [number, number]] | null {
  if (points.length === 0) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

const EARTH_KM = 6371;
const radians = (d: number) => (d * Math.PI) / 180;

/** How far a route went, in kilometres, along the points recorded. */
export function routeKm(line: [number, number][]): number {
  let km = 0;
  for (let i = 1; i < line.length; i += 1) {
    const [lng1, lat1] = line[i - 1];
    const [lng2, lat2] = line[i];
    const a =
      Math.sin(radians(lat2 - lat1) / 2) ** 2
      + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(radians(lng2 - lng1) / 2) ** 2;
    km += 2 * EARTH_KM * Math.asin(Math.sqrt(a));
  }
  return km;
}

export type IncomingPoint = { lat: number; lng: number; at: string; speed?: number | null; accuracy?: number | null };

/** Positions less certain than this, in metres, are not kept (cleanPoints). */
export const MAX_FIX_ACCURACY_M = 100;

/**
 * What a phone may send. Only real coordinates, no time from the future, and nothing older
 * than a day: a phone with a wrong clock must not rewrite where a vehicle was. A tracker that
 * was out of signal sends its backlog, so it may go back further (`maxAgeHours`).
 */
export function cleanPoints(
  input: unknown,
  now: Date = new Date(),
  { maxAgeHours = 24, max = 200 }: { maxAgeHours?: number; max?: number } = {},
): IncomingPoint[] {
  if (!Array.isArray(input)) return [];
  const newest = now.getTime() + 5 * 60 * 1000;
  const oldest = now.getTime() - maxAgeHours * 60 * 60 * 1000;
  const out: IncomingPoint[] = [];
  for (const raw of input.slice(0, max)) {
    const p = raw as Partial<IncomingPoint> | null;
    const at = typeof p?.at === "string" ? Date.parse(p.at) : Number.NaN;
    const { lat, lng } = p ?? {};
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || !Number.isFinite(at) || at > newest || at < oldest) continue;
    // A fix rougher than MAX_FIX_ACCURACY_M is a phone guessing from cell towers (one arrived at
    // 50 km on 11 Nov 2026), not where the vehicle was: it would draw a line across the
    // province. A point with no accuracy reported (some trackers) is kept.
    if (typeof p?.accuracy === "number" && p.accuracy > MAX_FIX_ACCURACY_M) continue;
    out.push({
      lat,
      lng,
      at: new Date(at).toISOString(),
      speed: typeof p?.speed === "number" && p.speed >= 0 ? p.speed : null,
      accuracy: typeof p?.accuracy === "number" && p.accuracy >= 0 ? p.accuracy : null,
    });
  }
  return out;
}

/**
 * How current a reported position is. A phone stops sending when its screen locks and a
 * tracker when it loses signal, so the newest point is often old: past `recentMs` it is the
 * LAST KNOWN position, shown with its age, and nothing on the map ever calls it live
 * (BRIEF section 8). A position from the future (a wrong clock) is treated as just now.
 */
export function positionFreshness(at: string, now: Date, recentMs: number): { recent: boolean; ageMs: number } {
  const time = Date.parse(at);
  if (!Number.isFinite(time)) return { recent: false, ageMs: Number.POSITIVE_INFINITY };
  const ageMs = Math.max(0, now.getTime() - time);
  return { recent: ageMs <= recentMs, ageMs };
}
