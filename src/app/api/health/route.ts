import { NextResponse } from "next/server";

import { CRON_RPC } from "@/lib/cron/heartbeat";
import { createServiceClient } from "@/lib/supabase/service";
import { siteUrlWarning } from "@/lib/site-url-check";
import { deliveryWarnings } from "@/lib/delivery-health";
import { observabilityEnabled } from "@/lib/observability";
import { emailConfigProblem } from "@/lib/email/resend";
import { routingConfig } from "@/lib/routing/providers";
import { turnstileConfig } from "@/lib/security/turnstile";

/**
 * Is the product up, and is it running its scheduled work? For an external uptime monitor.
 *
 * 503 when the database does not answer, or a scheduled route has not started within its
 * window, or its last run started over an hour ago and never finished (it crashed or hung).
 * A cron that stops firing produces no error anywhere (the billing pass writes nothing on a
 * quiet night, see src/lib/cron/heartbeat.ts), so watching this one URL from outside is
 * what turns "nothing happened" into an alert.
 *
 * A run that finished with a failed step is a WARNING, still 200: one bounced report email
 * must not show the whole product as down all day. Failed steps are reported where they
 * happen (Sentry, and the nightly alert email).
 *
 * Open to anyone, so it says nothing anyone could use: route names, whether each last run
 * finished and succeeded, and hours since it started. No farm, user, count or row content.
 * The delivery warnings (lib/delivery-health.ts) say only that a piece is missing, as a code.
 */

export const dynamic = "force-dynamic";

/** The scheduled routes and the hours since their last start before the check fails: a
 *  daily schedule plus slack. */
const EXPECTED: Record<string, number> = {
  "/api/cron/nightly": 26,
  "/api/cron/billing": 26,
};

/** Long enough for a cold database, short enough that a monitor's own timeout is not hit. */
const DB_TIMEOUT_MS = 5_000;

type CronHealth = {
  route: string;
  last_finished_at: string | null;
  last_ok: boolean | null;
  hours_since: number | string | null;
};

export async function GET(request: Request) {
  const problems: string[] = [];
  const warnings: string[] = [];
  const siteWarning = siteUrlWarning(
    process.env.NEXT_PUBLIC_SITE_URL,
    request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
  );
  if (siteWarning) warnings.push(siteWarning);
  // Whether a problem would reach a person at all (error tracker, alert email, sender).
  warnings.push(
    ...deliveryWarnings({
      errorReports: observabilityEnabled(),
      alertEmail: process.env.OPS_ALERT_EMAIL || process.env.AI_ALERT_EMAIL,
      emailProblem: emailConfigProblem(),
      paymentKey: process.env.PAYSTACK_SECRET_KEY,
    }),
  );
  // Route planning (the map's trips) has no route service to ask. A code only, like the rest.
  if (routingConfig().problem) warnings.push("routing_not_configured");
  // No bot check on sign-up, sign-in or the partner form until both Turnstile keys are set.
  if (!turnstileConfig()) warnings.push("captcha_not_configured");
  let routes: CronHealth[] | null = null;
  try {
    const read = createServiceClient().rpc(CRON_RPC.health);
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("database did not answer in time")), DB_TIMEOUT_MS),
    );
    const { data, error } = await Promise.race([read, timeout]);
    if (error) throw new Error("database refused the health read");
    routes = (data as CronHealth[] | null) ?? [];
  } catch (err) {
    problems.push(err instanceof Error ? err.message : "database unreachable");
  }

  // The API watchdog (20261204090000): not armed without its token, and any restart it made in
  // the last day, so a self-healed outage is still seen. Warnings, never a failed health check.
  if (routes !== null) {
    const { data: watchdog } = await createServiceClient().rpc("api_watchdog_status");
    const w = watchdog as {
      armed?: boolean;
      live_probe_armed?: boolean;
      alerts_armed?: boolean;
      restarts_24h?: number;
      would_have_restarted_24h?: number;
      token_faults_1h?: number;
    } | null;
    if (w && !w.armed) warnings.push("watchdog_not_armed");
    // The minute's real sign-in and the founder's email when it acts (20261208090000). Compared
    // with false, so a database from before that migration raises neither.
    if (w && w.live_probe_armed === false) warnings.push("watchdog_live_probe_off");
    if (w && w.alerts_armed === false) warnings.push("watchdog_alerts_off");
    if (w && (w.restarts_24h ?? 0) > 0) warnings.push(`watchdog_restarted_24h:${w.restarts_24h}`);
    if (w && (w.would_have_restarted_24h ?? 0) > 0) warnings.push("watchdog_would_have_restarted");
    // New sign-ins refused as "issued at future" in the last hour (20261207090000).
    if (w && (w.token_faults_1h ?? 0) > 0) warnings.push(`api_token_refused_1h:${w.token_faults_1h}`);
  }

  const crons = Object.entries(EXPECTED).map(([route, maxHours]) => {
    const row = routes?.find((r) => r.route === route);
    const hours = row?.hours_since == null ? null : Number(row.hours_since);
    const finished = row?.last_finished_at != null;
    if (routes !== null) {
      if (!row || hours == null) problems.push(`${route} has no run on record`);
      else if (hours > maxHours) problems.push(`${route} last started ${hours} hours ago`);
      else if (!finished && hours > 1) problems.push(`${route} started ${hours} hours ago and never finished`);
      else if (finished && row.last_ok === false) warnings.push(`${route}: a step failed in the last run`);
    }
    return { route, hoursSince: hours, finished, lastOk: row?.last_ok ?? null };
  });

  const healthy = problems.length === 0;
  return NextResponse.json(
    { ok: healthy, checkedAt: new Date().toISOString(), problems, warnings, crons },
    { status: healthy ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
