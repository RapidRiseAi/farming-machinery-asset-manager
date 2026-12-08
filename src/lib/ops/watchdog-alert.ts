/**
 * The email the founder gets when the database's API watchdog acts (8 Dec 2026).
 *
 * The watchdog (20261204090000, 20261207090000) restarts the Supabase project by itself when the
 * API stops answering or refuses every new sign-in. Until now it did so silently: the only trace
 * was a warning on /api/health that nobody reads at three in the morning. Now each restart, and
 * each time it WOULD have restarted but has no management token, is posted by the database to
 * `/api/ops/watchdog-alert` (20261208090000), which sends this.
 *
 * Built from the posted message only, so it goes out while the API is down: the route reads
 * nothing from the database. Only known kinds and reasons are put in words; anything else is
 * refused, so the body of a forged or garbled post never reaches an inbox.
 */

export type WatchdogAlertKind = "restart_requested" | "restart_not_armed";
export type WatchdogReason = "db_down" | "token_clock";

const REASONS: Record<WatchdogReason, string> = {
  db_down: "the database stopped answering the app (three checks in a row, a minute apart)",
  token_clock:
    "Supabase's API refused fresh sign-ins as \"issued at future\" (PGRST303) in at least two different minutes, as on 7 December",
};

export type WatchdogAlert = { subject: string; text: string };

export function watchdogAlertEmail(payload: unknown): WatchdogAlert | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { kind?: unknown; reason?: unknown; at?: unknown };
  const kind = p.kind;
  if (kind !== "restart_requested" && kind !== "restart_not_armed") return null;
  // A post from before the reason existed (20261204090000) means the database check.
  if (p.reason !== undefined && p.reason !== "db_down" && p.reason !== "token_clock") return null;
  const reason: WatchdogReason = p.reason === "token_clock" ? "token_clock" : "db_down";
  const at = typeof p.at === "string" && !Number.isNaN(Date.parse(p.at)) ? new Date(p.at) : null;
  if (!at) return null;
  const when = `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const sast = new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(at);

  if (kind === "restart_requested") {
    return {
      subject: "FLEETWISE: the database restarted itself to fix the app",
      text: [
        `At ${when} (${sast} SAST) the watchdog asked Supabase to restart the project, because ${REASONS[reason]}.`,
        "",
        "A restart takes two to five minutes. Nothing else needs doing if the app works after that.",
        "",
        "To check:",
        "  https://app.fleet-wise.co.za/api/health (ok: true)",
        "  UptimeRobot's sign-in monitor should go green again within ten minutes.",
        "",
        "If the app is still down after ten minutes, restart the project by hand: Supabase dashboard,",
        "Project Settings, General, Restart project. The watchdog restarts at most three times a day and",
        "waits twenty minutes between restarts, so it will not keep trying on its own.",
      ].join("\n"),
    };
  }
  return {
    subject: "FLEETWISE: the app is down and the watchdog cannot restart it",
    text: [
      `At ${when} (${sast} SAST) the watchdog would have restarted the Supabase project, because ${REASONS[reason]}.`,
      "",
      "It has no Supabase access token, so it could not. Restart the project by hand now: Supabase",
      "dashboard, Project Settings, General, Restart project.",
      "",
      "Then re-arm it: create a Supabase access token (Account, Access tokens) and store it in the",
      "project's Vault as supabase_management_token. /api/health warns watchdog_not_armed until then.",
    ].join("\n"),
  };
}
