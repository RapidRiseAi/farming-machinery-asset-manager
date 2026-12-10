import { finishClosureFiles } from "@/lib/farm-closure";
import { cleanExportArchives, runExportWorker } from "@/lib/farm-export/job";
import { finishClosureLogins, runRetention } from "@/lib/retention";
import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { captureError } from "@/lib/observability";
import { bearerMatches } from "@/lib/security/bearer";
import { finishCronRun, startCronRun } from "@/lib/cron/heartbeat";
import { drainNotifications } from "@/lib/notifications/drain-delivery";
import { alertCronFailure } from "@/lib/cron/alert";
import { runDueReportSchedules } from "@/lib/scheduled-reports";
import { sweepCommandAudio, sweepUploads } from "@/lib/upload/sweep";
import {
  checkGatewayCredits,
  detectModelFailures,
  detectVoiceUnderReporting,
  refreshFxRate,
  refreshPrices,
} from "@/lib/ai-usage/nightly";

/**
 * Nightly maintenance cron (Scope §4.3 nightly recompute, §4.7 alerts).
 *
 * Runs, in order, as the service role (bypasses RLS via trusted server code):
 *   1. cron_recalc_all_due           , recompute calendar/hour dues (calendar drifts nightly)
 *   2. cron_enqueue_service_notifications, due-soon/overdue in-app notifications (deduped)
 *   3. cron_enqueue_stale_meter_nudges   , one "reading outdated" nudge per farm
 *   4. cron_enqueue_fuel_anomalies       , fuel leak/theft anomalies (deduped, F4)
 *   5. cron_enqueue_expiry_notifications , warranty/licence expiry reminders (deduped, F6)
 *   6. cron_enqueue_work_request_reminders, outstanding quote/invoice chasers (deduped, F13)
 *   7. cron_enqueue_aarto_nominations    , AARTO nomination-deadline reminders (deduped, G2)
 *   7b. cron_enqueue_driver_credentials , driver licence / PrDP / medical expiry (2.3)
 *   7c. cron_enqueue_claim_chases       , insurance claims lodged and still unpaid (2.4)
 *   8. cron_enqueue_document_reminders  , expire stale quotes, chase overdue invoices (G2)
 *   9. cron_generate_recurring_invoices  , standing invoices due today (idempotent, G8)
 *  10. cron_generate_recurring_expenses   , costs that repeat (idempotent, G19)
 *  11. cron_enqueue_low_stock            , parts at or below their reorder point (0451)
 *  12. cron_enqueue_stock_shortfall      , parts the next N days of services need (0503)
 *  12b. cron_asset_finance_nightly       , debit orders paid, contracts rolled on or ended,
 *                                         interest and lease costs booked (idempotent)
 *  12c. cron_enqueue_asset_finance_reminders, instalments and contract dates coming up
 *  13. cron_enqueue_weekly_digest        , Monday to Wednesday, once a week per business (Africa/Johannesburg)
 *  13b. cron_enqueue_customer_nudges    , Tips from FLEETWISE to owners, at most one a week (20261210120000)
 *  14. scheduled report delivery         , emailed report schedules now due (0506)
 *  15. push delivery                     , Web Push for the freshly-queued rows (F6)
 *  16. email delivery                    , the same alerts by email, for whoever asked
 *
 * Step 14 is a TypeScript call rather than an RPC because it renders a report and sends
 * mail; it runs after the database steps so every attachment reflects the same final state
 * a person would see on /reports.
 *
 * A failed step is reported to the observability layer and the pass CONTINUES, step 7
 * failing must not stop steps 8 through 15. Until that was added the failure went only into
 * this route's JSON response, which Vercel's scheduler reads and nobody else does.
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. Vercel Cron automatically
 * sends this header when a CRON_SECRET env var is set (see docs/CRON.md), so the same
 * check covers Vercel's scheduler and any external pinger.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The complete export worker's share of the nightly run. */
const EXPORT_BUDGET_MS = 45_000;
/** Notification delivery's share of the nightly run, after the reports' 40 seconds. */
const NOTIFY_BUDGET_MS = 40_000;
/** The nights the weekly digest is asked for: Monday, and two catch-up nights after it. */
const DIGEST_DAYS: readonly string[] = ["Mon", "Tue", "Wed"];

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  // Constant-time. A plain `!==` stops at the first wrong byte, so how long the refusal
  // takes says how much of the token was right, and this route runs the whole billing
  // pass and is reachable from the public internet.
  if (!bearerMatches(authHeader, secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();
  const steps: Record<string, string> = {};

  // This pass IS currently observable, its engines write notifications, which is how it
  // was proved to be firing on Vercel's schedule. But that is a side effect, not a record:
  // on a quiet night every engine correctly writes nothing and the evidence vanishes. Both
  // routes keep the same ledger so the two can be compared.
  const trigger =
    new URL(request.url).searchParams.get("trigger") === "manual" ? "manual" : "schedule";
  const runId = await startCronRun(supabase, "/api/cron/nightly", trigger);

  const run = async (name: string, fn: string): Promise<void> => {
    const { error } = await supabase.rpc(fn);
    steps[name] = error ? `error: ${error.message}` : "ok";
    if (error) {
      // A step failing at 03:01 has been completely invisible until now: this response body
      // goes back to Vercel's scheduler and nobody ever reads it, so a broken engine could
      // stay broken for weeks while the other twelve kept working.
      //
      // Reported, and deliberately NOT rethrown, step 7 failing must not stop steps 8
      // through 13. A partial night is worth much more than no night.
      captureError(new Error(error.message), { where: `cron:${name}`, extra: { rpc: fn } });
    }
  };

  await run("recalc_all_due", "cron_recalc_all_due");
  await run("service_notifications", "cron_enqueue_service_notifications");
  await run("stale_meter_nudges", "cron_enqueue_stale_meter_nudges");
  await run("fuel_anomalies", "cron_enqueue_fuel_anomalies");
  await run("expiry_notifications", "cron_enqueue_expiry_notifications");
  await run("work_request_reminders", "cron_enqueue_work_request_reminders");
  await run("aarto_nominations", "cron_enqueue_aarto_nominations");
  // The licence in the DRIVER's pocket (20260921090000). Beside the AARTO step on
  // purpose: the farm is about to name somebody to the authority, and this is what tells
  // them first that the person they are naming has not been licensed since March.
  await run("driver_credentials", "cron_enqueue_driver_credentials");
  // An insurance claim nobody chased (20260921100000). This is money the farm is owed and
  // the only thing that makes it arrive is somebody asking.
  await run("claim_chases", "cron_enqueue_claim_chases");
  // A warranty claim sent to a dealer and never chased (20260921120000). The same money,
  // from the other kind of counterparty.
  await run("warranty_chases", "cron_enqueue_warranty_chases");
  await run("document_reminders", "cron_enqueue_document_reminders");
  // Standing invoices whose date has come round. Safe to re-run: the generator keys on
  // the period it last raised, so a double-fired night cannot bill anybody twice.
  await run("recurring_invoices", "cron_generate_recurring_invoices");

  // Costs that repeat (G19). Same idempotency shape as the invoice generator above: it
  // keys on the period it last covered, so a double-fired night cannot book rent twice.
  await run("recurring_expenses", "cron_generate_recurring_expenses");

  // What the store is running out of (0451). Weekly per item, quiet hours honoured.
  await run("low_stock", "cron_enqueue_low_stock");

  // What the schedule has already spoken for (0503). Weekly per item, quiet hours honoured.
  await run("stock_shortfall", "cron_enqueue_stock_shortfall");

  // Finance agreements and contracts (20261028110800). The engine first (debit orders
  // marked paid, contracts past their end rolled on or ended, costs booked as they fall
  // due; idempotent, so a double-fired night books nothing twice), then the reminders, so
  // a debit order paid tonight is not also chased as overdue.
  await run("asset_finance", "cron_asset_finance_nightly");
  await run("asset_finance_reminders", "cron_enqueue_asset_finance_reminders");

  // AI and voice usage (docs/AI_USAGE.md). Close voice sessions the browser never finished
  // and holds the server never settled; then the day's rate, prices, Gateway credit and
  // failure rates. Before push delivery, so a health alert can go out the same night.
  await run("ai_settle_stale", "ai_settle_stale");
  const step = async (name: string, work: () => Promise<string>): Promise<void> => {
    try {
      steps[name] = await work();
    } catch (err) {
      steps[name] = `error: ${err instanceof Error ? err.message : "unknown"}`;
      captureError(err, { where: `cron:${name}` });
    }
  };
  // Files a permanent closure could not remove, then what five years have released.
  await step("closure_files", () => finishClosureFiles(supabase));
  await run("closure_purge", "purge_expired_closures");
  // Logins a closure could not remove, then the deletion schedule after the reading window
  // (20261120120000): a dry run with nothing deleted and nobody warned until the founder switches
  // it on in the database AND RETENTION_DELETION=enabled is set on the deployment.
  await step("closure_logins", () => finishClosureLogins(supabase));
  await step("retention", () => runRetention(supabase));
  // Route trails older than six months (20261107120000).
  await run("positions_purge", "cron_purge_positions");
  // Place search answers older than a month (20261111130000).
  await run("place_cache_purge", "cron_purge_place_cache");
  // Direct uploads that lapsed or were refused: reservations released, objects removed
  // (20261115090000).
  await step("upload_sweep", () => sweepUploads(supabase));
  // Temporary spoken-command audio: done, cancelled, or past its recovery window (20261115100000).
  await step("command_audio_sweep", () => sweepCommandAudio(supabase));
  // Complete exports (20261120110000): the files and manifest of jobs nobody is watching, then
  // archives past their keeping time and objects whose job is gone, in bounded batches.
  await step("export_worker", () => runExportWorker(supabase, EXPORT_BUDGET_MS));
  await step("export_cleanup", () => cleanExportArchives(supabase));
  // Request claims older than the two-day retry window, with any answer a replay kept (20261119110000).
  await run("request_claims_sweep", "cron_sweep_request_claims");
  // What each customer stores, for the day (20261118120000): files with no upload intent count
  // against the pool from here, the 80% and 95% warnings go out, and the day's row is the
  // record of storage for the billing period. After the sweeps, so removed files are gone.
  await run("storage_measure", "cron_storage_measure");

  await step("ai_fx_rate", () => refreshFxRate(supabase));
  await step("ai_prices", () => refreshPrices(supabase));
  await step("ai_gateway_credits", () => checkGatewayCredits(supabase));
  await step("ai_failures", () => detectModelFailures(supabase));
  await step("ai_voice_underreporting", () => detectVoiceUnderReporting(supabase));

  // The weekly digest: asked on Monday to Wednesday in SAST. The SQL sends it once per
  // business per week (20261119100000), so a rerun does not send it twice and a Monday whose
  // run failed catches up the next night instead of skipping a week.
  const sastWeekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Johannesburg",
    weekday: "short",
  }).format(new Date());
  if (DIGEST_DAYS.includes(sastWeekday)) {
    await run("weekly_digest", "cron_enqueue_weekly_digest");
  } else {
    steps["weekly_digest"] = "skipped (not Monday to Wednesday SAST)";
  }

  // Tips from FLEETWISE (20261210120000): at most one a week per business, to its owners, for
  // the kinds Rapid Rise has switched on (/admin/features). Before delivery, so they go tonight.
  await run("customer_nudges", "cron_enqueue_customer_nudges");

  // Claim, build and email report periods after the night's recalculations and recurring
  // entries, so every attachment reflects the same final state a person sees in /reports.
  // A failed report is recorded on its own run and does not stop push delivery.
  try {
    const reports = await runDueReportSchedules(supabase);
    if (reports.error) {
      steps["scheduled_reports"] = `error: ${reports.error}`;
      captureError(new Error(reports.error), { where: "cron:scheduled_reports" });
    } else if (reports.failed > 0) {
      steps["scheduled_reports"] = `error: ${reports.failed} of ${reports.claimed} run(s) failed`;
      captureError(new Error(steps["scheduled_reports"]), {
        where: "cron:scheduled_reports",
        extra: reports,
      });
    } else {
      steps["scheduled_reports"] = `ok (claimed ${reports.claimed}, sent ${reports.sent}${reports.more ? ", more left for the next run" : ""})`;
    }
  } catch (err) {
    steps["scheduled_reports"] = `error: ${err instanceof Error ? err.message : "unknown"}`;
    captureError(err, { where: "cron:scheduled_reports" });
  }

  // Web Push and email for everything just enqueued and now deliverable, pass after pass
  // of 25 while either channel came back full and time remains (B4): one pass a night was
  // 25 of each at most, and the rest waited for the next night. Push is a no-op while VAPID
  // is unset; email says which part of its configuration is missing rather than "not
  // configured". Email matters because push needs the app installed and WhatsApp is not
  // live, so for an owner who never opens FLEETWISE it is the only channel that reaches him.
  try {
    const drained = await drainNotifications(supabase, NOTIFY_BUDGET_MS);
    const push = drained.push;
    const mail = drained.email;
    const more = drained.more ? ", more left for the next run" : "";
    if (!push.ok) {
      // Reported rather than recorded as "ok": a failed delivery means the whole night's
      // alerts reached nobody's phone. Only fields declared on `DeliverResult` are read
      // here, an earlier version read `push.error`/`push.deferred`, which exist on a
      // reworked copy of deliver.ts that is not in the repo, so it compiled in this
      // working tree and nowhere else.
      steps["push_delivery"] = `error: delivery-failed (${push.failed} failed, ${push.pruned} pruned)`;
      captureError(new Error(steps["push_delivery"]), { where: "cron:push_delivery", extra: push });
    } else {
      steps["push_delivery"] = push.skipped
        ? `skipped (${push.skipped})`
        : `ok (pushed ${push.pushed}, failed ${push.failed}${more})`;
    }
    if (!mail.ok) {
      steps["email_delivery"] =
        `error: delivery-failed (${mail.failed} failed, ${mail.deferred} deferred)`;
      captureError(new Error(steps["email_delivery"]), {
        where: "cron:email_delivery", extra: mail,
      });
    } else {
      steps["email_delivery"] = mail.skipped
        ? `skipped (${mail.skipped})`
        : `ok (sent ${mail.sent}, skipped ${mail.skippedRows}${more})`;
    }
  } catch (err) {
    // Same reasoning as `run` above: a delivery failure here means the whole night's alerts
    // reached nobody, which is the one failure most worth hearing about.
    const message = `error: ${err instanceof Error ? err.message : "unknown"}`;
    steps["push_delivery"] ??= message;
    steps["email_delivery"] ??= message;
    captureError(err, { where: "cron:notification_delivery" });
  }

  const ok = Object.values(steps).every((s) => s === "ok" || s.startsWith("skipped") || s.startsWith("ok"));
  await finishCronRun(supabase, runId, ok, steps);
  // A failed step reaches the founder by email too, while no error tracker is set up (B3).
  // Never throws.
  if (!ok) await alertCronFailure("/api/cron/nightly", steps);
  return NextResponse.json(
    { ok, ranAt: new Date().toISOString(), runId, steps },
    { status: ok ? 200 : 500 }
  );
}
