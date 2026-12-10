/**
 * Sentry and UptimeRobot on the admin home (10 December 2026), read with READ-ONLY keys the
 * founder creates and puts in Vercel himself (never pasted in chat):
 *
 *   SENTRY_READ_TOKEN     a Sentry auth token with event:read, org:read, project:read
 *   UPTIMEROBOT_READ_KEY  UptimeRobot's "read-only API key"
 *
 * Without a key the tile says "not connected" and how to connect it; with one, a failure says
 * "could not be read" rather than showing a healthy zero. Both are fetched on the server only,
 * each with a short timeout, so a slow provider never holds the admin home.
 *
 * The parsers are pure and tested (monitors.test.ts); `readMonitors` is the only part that
 * touches the network.
 */

import "server-only";

/** Sentry's EU region, where the Rapid Rise AI organisation lives. */
const SENTRY_API = process.env.SENTRY_API_BASE || "https://de.sentry.io";
const SENTRY_ORG = process.env.SENTRY_ORG || "rapid-rise-ai";
const TIMEOUT_MS = 4000;

export type SentryIssue = { id: string; title: string; permalink: string; firstSeen: string; lastSeen: string; count: number };
export type SentrySummary =
  | { state: "off" }
  | { state: "error" }
  | { state: "ok"; open: number; capped: boolean; new24h: number; top: SentryIssue[] };

export type UptimeMonitor = { name: string; up: boolean; paused: boolean; ratio7d: number | null; ratio30d: number | null };
export type UptimeSummary =
  | { state: "off" }
  | { state: "error" }
  | { state: "ok"; monitors: UptimeMonitor[]; down: number; worst30d: number | null; worst7d: number | null };

const SENTRY_LIMIT = 100;

/** Unresolved issues as Sentry lists them (newest activity first). */
export function summariseSentry(raw: unknown, now: Date): SentrySummary {
  if (!Array.isArray(raw)) return { state: "error" };
  const issues: SentryIssue[] = raw.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.title !== "string") return [];
    return [{
      id: o.id,
      title: o.title,
      permalink: typeof o.permalink === "string" ? o.permalink : "",
      firstSeen: typeof o.firstSeen === "string" ? o.firstSeen : "",
      lastSeen: typeof o.lastSeen === "string" ? o.lastSeen : "",
      count: Number(o.count ?? 0) || 0,
    }];
  });
  const dayAgo = now.getTime() - 86_400_000;
  return {
    state: "ok",
    open: issues.length,
    capped: issues.length >= SENTRY_LIMIT,
    new24h: issues.filter((i) => Date.parse(i.firstSeen) >= dayAgo).length,
    top: [...issues].sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen)).slice(0, 3),
  };
}

/** UptimeRobot v2 getMonitors with custom_uptime_ratios=7-30. Status 2 is up, 0 paused. */
export function summariseUptime(raw: unknown): UptimeSummary {
  if (!raw || typeof raw !== "object" || (raw as { stat?: unknown }).stat !== "ok") return { state: "error" };
  const list = (raw as { monitors?: unknown }).monitors;
  if (!Array.isArray(list)) return { state: "error" };
  const monitors: UptimeMonitor[] = list.flatMap((m) => {
    if (!m || typeof m !== "object") return [];
    const o = m as Record<string, unknown>;
    const [r7, r30] = String(o.custom_uptime_ratio ?? "").split("-").map((x) => (x === "" ? NaN : Number(x)));
    const status = Number(o.status);
    return [{
      name: typeof o.friendly_name === "string" ? o.friendly_name : "?",
      up: status === 2,
      paused: status === 0,
      ratio7d: Number.isFinite(r7) ? r7 : null,
      ratio30d: Number.isFinite(r30) ? r30 : null,
    }];
  });
  const live = monitors.filter((m) => !m.paused);
  const worst = (k: "ratio7d" | "ratio30d") => {
    const v = live.map((m) => m[k]).filter((x): x is number => x != null);
    return v.length ? Math.min(...v) : null;
  };
  return { state: "ok", monitors, down: live.filter((m) => !m.up).length, worst30d: worst("ratio30d"), worst7d: worst("ratio7d") };
}

async function readSentry(now: Date): Promise<SentrySummary> {
  const token = process.env.SENTRY_READ_TOKEN;
  if (!token) return { state: "off" };
  try {
    const url = `${SENTRY_API}/api/0/organizations/${encodeURIComponent(SENTRY_ORG)}/issues/?query=${encodeURIComponent("is:unresolved")}&statsPeriod=14d&limit=${SENTRY_LIMIT}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { state: "error" };
    return summariseSentry(await res.json(), now);
  } catch {
    return { state: "error" };
  }
}

async function readUptime(): Promise<UptimeSummary> {
  const key = process.env.UPTIMEROBOT_READ_KEY;
  if (!key) return { state: "off" };
  try {
    const body = new URLSearchParams({ api_key: key, format: "json", custom_uptime_ratios: "7-30" });
    const res = await fetch("https://api.uptimerobot.com/v2/getMonitors", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "cache-control": "no-cache" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { state: "error" };
    return summariseUptime(await res.json());
  } catch {
    return { state: "error" };
  }
}

/** Both at once; never throws. */
export async function readMonitors(now = new Date()): Promise<{ sentry: SentrySummary; uptime: UptimeSummary }> {
  const [sentry, uptime] = await Promise.all([readSentry(now), readUptime()]);
  return { sentry, uptime };
}

/** The build that is live: its date and short commit, as next.config sets them. */
export function liveVersion(): { date: string | null; commit: string | null } {
  const date = process.env.NEXT_PUBLIC_BUILD_DATE || null;
  const commit = process.env.NEXT_PUBLIC_BUILD_COMMIT || null;
  return { date, commit: commit ? commit.slice(0, 7) : null };
}
