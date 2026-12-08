import { NextResponse } from "next/server";

import { emailConfigured, sendEmail } from "@/lib/email/resend";
import { captureError } from "@/lib/observability";
import { watchdogAlertEmail } from "@/lib/ops/watchdog-alert";
import { bearerToken, secretMatches } from "@/lib/ops/secret";

/**
 * The database's API watchdog tells the founder it acted (20261208090000).
 *
 * Posted by `app.api_watchdog_tick()` through pg_net with `Authorization: Bearer
 * <OPS_ALERT_SECRET>` (the same value as the Vault secret `fleetwise_ops_alert_secret`) each time
 * it restarts the project, or would have but has no management token. The email goes to
 * OPS_ALERT_EMAIL (AI_ALERT_EMAIL when that is the only one set), like the cron failure alerts.
 * It is also reported to Sentry, so an alert rule there sees it too.
 *
 * Reads nothing from the database: this runs while Supabase's API is down, which is the point.
 * The middleware skips it for the same reason (src/middleware.ts).
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!secretMatches(bearerToken(request.headers.get("authorization")), process.env.OPS_ALERT_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  let payload: unknown = null;
  try {
    payload = await request.json();
  } catch {
    payload = null;
  }
  const mail = watchdogAlertEmail(payload);
  if (!mail) return NextResponse.json({ error: "unknown_alert" }, { status: 400 });

  const kind = (payload as { kind: string }).kind;
  const reason = (payload as { reason?: string }).reason ?? "db_down";
  captureError(new Error(`API watchdog: ${kind} (${reason})`), {
    where: "ops:watchdog",
    level: kind === "restart_requested" ? "warning" : "error",
    extra: { kind, reason },
  });

  const to = (process.env.OPS_ALERT_EMAIL || process.env.AI_ALERT_EMAIL || "").trim();
  if (!to || !emailConfigured()) return NextResponse.json({ sent: false, reason: "email_not_configured" }, { status: 503 });
  const escaped = mail.text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);
  const sent = await sendEmail({
    scope: "platform",
    to,
    from: process.env.EMAIL_FROM || "documents@fleetwise.app",
    subject: mail.subject,
    text: mail.text,
    html: `<pre style="font-family:inherit;white-space:pre-wrap">${escaped}</pre>`,
  }).catch(() => ({ ok: false as const }));
  return NextResponse.json({ sent: sent.ok }, { status: sent.ok ? 200 : 502 });
}
