# Nightly cron, service dues, notifications, digest

WhatsApp has a separate minute worker at `/api/cron/whatsapp`, scheduled from Supabase
Cron with a dedicated `WHATSAPP_CRON_SECRET` held in Vault. Setup, activation checks and
managed-extension permissions are documented in [WHATSAPP.md](WHATSAPP.md#supabase-scheduler).
Its feature flag is independent of the existing nightly and billing jobs below.

The route `GET /api/cron/nightly` runs the nightly maintenance pass. It uses the
service-role Supabase client (trusted server code, bypasses RLS) and calls, in order:

1. `cron_recalc_all_due` → `app.recalc_all_due()`, recompute every machine's service
   dues. Meter readings recompute on write; this catches **calendar-based** dues that
   drift with no new reading (Scope §4.3).
2. `cron_enqueue_service_notifications` → `app.enqueue_service_notifications()` -
   in-app `service_due_soon` / `service_overdue` rows on status transitions, with a
   **weekly** re-notify while overdue (Scope §4.7 msgs 1-2).
3. `cron_enqueue_stale_meter_nudges` → `app.enqueue_stale_meter_nudges()`, one
   `stale_meter` digest row per farm whose metered machines have readings older than
   the threshold (Scope §4.3 / §4.7 msg 6).
4. `cron_enqueue_fuel_anomalies` → `app.enqueue_fuel_anomalies()`, fuel leak/theft
   anomalies vs each asset's rolling baseline (deduped, F4).
5. `cron_enqueue_expiry_notifications` → `app.enqueue_expiry_notifications()` -
   `warranty_expiring` / `warranty_expired` / `licence_expiring` / `licence_expired`
   reminders honouring per-farm lead thresholds (`warranty_lead_days`,
   `warranty_hours_lead`, `licence_lead_days`), quiet hours, and a **weekly** re-notify
   while expired (F6 / FR-4.7 / FR-13.3).
6. `cron_enqueue_work_request_reminders` → `app.enqueue_work_request_reminders()` -
   chases `quoted` / `invoiced` work requests still outstanding, weekly, deduped from the
   notification queue itself rather than a new column (F13).
7. `cron_enqueue_aarto_nomination_reminders` → AARTO nomination deadlines (G2), only for a
   business whose plan includes AARTO and that is open (20261119100000, decision 37).
8. `cron_enqueue_document_reminders` → expire stale quotes, chase overdue invoices (G2).
9. `cron_generate_recurring_invoices` → standing invoices whose date has come round (G8).
   Idempotent: it keys on the period it last raised, so a double-fired night, a retry and
   the partner's own "raise it now" all go through the same guard and cannot bill twice.
10. `cron_generate_recurring_expenses` → costs that repeat (G19). Same idempotency shape.
11. `cron_enqueue_low_stock` → parts at or below their reorder point (0451).
12. `cron_enqueue_stock_shortfall` → parts the next N days of scheduled services need but
    the shelf does not have (0503). This engine and the one above are **order-independent**:
    0503 replaced 0451's so that an item which is both low and short raises the shortfall
    line only, whichever runs first, one shelf, one sentence a week.
12b. `cron_asset_finance_nightly` → finance agreements and contracts (20261028110800):
    debit-order instalments marked paid, contracts past their end rolled on (auto-renewing)
    or ended, interest and lease costs booked as they fall due. Idempotent.
12c. `cron_enqueue_asset_finance_reminders` → instalments coming due or overdue, contract
    notice days and end dates, to owners and managers, once per date, no amounts.
12d. **Closures, exports and retention (A4, 20261120110000 and 20261120120000)**, after
    `closure_files` and `purge_expired_closures`: `closure_logins` (logins a closure could not
    remove yet); `retention` (`runRetention`: the deletion schedule and a dry-run preview every
    night; warnings and deletion only when the database setting is on AND
    `RETENTION_DELETION=enabled` is set; it ships off); `export_worker` (45 seconds of complete
    export steps for jobs nobody is watching) and `export_cleanup` (archives past their keeping
    time, failed ones, and objects whose job is gone, bounded per run). An optional scheduler on
    `GET /api/cron/exports` (same `CRON_SECRET` bearer, every few minutes) finishes large exports
    the same day; without it they finish while the page is open and overnight.
13. `cron_enqueue_weekly_digest` → asked **Monday to Wednesday** (Africa/Johannesburg); one
    `weekly_digest` per open business per week (Scope §4.7 msg 5), whichever run gets there
    first (20261119100000: a rerun does not send it twice, a missed Monday catches up on
    Tuesday). A business that is pending, suspended or closed gets none. Delivery and its
    retries are the notification drain's (leased claims, five-minute backoff).
13b. `cron_enqueue_customer_nudges` → Tips from FLEETWISE (20261210120000): at most one a week
    per open business, to its owners, in the app and by email (never push). Kinds: trial ending
    in three days, the next set-up step (days 3 to 60), nothing recorded for 14 days, and a plan
    feature switched on and never used (diesel, checklists, trips; from day 21, only while the
    business is in use). Each kind is a feature flag `nudge_<kind>` on `/admin/features`; a test
    business gets one only when the kind is turned on for it by name. `farm_nudges` records each
    one; `/admin/nudges` previews tonight's and lists what went.
14. **Scheduled report delivery** (`runDueReportSchedules`), renders and emails any report
    schedule now due (0506). A TypeScript step rather than an RPC, because it renders the
    report and sends mail; it runs AFTER the database steps so every attachment reflects the
    same final state a person would see on /reports. Claimed **ten at a time**, oldest due
    first, each batch delivered before the next is claimed, for up to 40 seconds
    (20261013110000, `src/lib/drain.ts`); what is left stays due for the next run, and a
    report that failed earlier in the same run is not claimed again until the next one.
15. **Notification delivery** (`drainNotifications`), Web Push and email together: each
    pass claims up to 25 queued rows per channel that are now deliverable (past their
    quiet-hours `deliver_after`) and not yet sent, honouring `notify_push` and the email
    preference; passes repeat while either channel came back full and a whole pass still
    fits in 40 seconds. Push no-ops when the VAPID env keys are unset; email says which part
    of its configuration is missing (see `.env.example`).

**A run with a failed step is emailed to the founder** (`src/lib/cron/alert.ts`): to
`OPS_ALERT_EMAIL`, or `AI_ALERT_EMAIL` when that is the only one set, listing only the
failed steps. The billing route does the same.

**`GET /api/health`** is for an external uptime monitor: 503 when the database does not
answer, a scheduled route has not started within 26 hours, or its last run started over an
hour ago and never finished; a finished run with a failed step is a warning (still 200),
because the alert email covers it and one bounced email must not show the product as down.

**`GET /api/health/live`** (8 Dec 2026) is the person's-eye check, behind `MONITOR_KEY`
(`?key=` or header `x-monitor-key`): a fresh sign-in for the fenced monitor account, a read of
its own row with that token, then a sign-out. `/api/health` uses the service key, which kept
working through 7 Dec while every new sign-in was refused. The database's API watchdog calls
it every minute (Vault `fleetwise_monitor_key`, the same value) and a refused token it sees is
reported, so the watchdog restarts the project within about three minutes with nobody signed
in; each restart is emailed (`/api/ops/watchdog-alert`, Vault `fleetwise_ops_alert_secret` =
`OPS_ALERT_SECRET`). Migration `20261208090000`.

**A failed step is now reported, not swallowed.** Each engine's error is captured to the
observability layer (`NFR-6`, env-gated on `SENTRY_DSN`; otherwise the server log) and the
pass **continues**, step 7 failing must not stop steps 8 through 15. Until this was added,
a broken engine could stay broken for weeks: the failure went only into this route's JSON
response body, which is returned to Vercel's scheduler and read by nobody.

In-app is the always-on channel. **Web Push** (F6) is self-hosted (VAPID, no external
provider) and layered on top of the same `notifications` rows. WhatsApp (Stage 2 / BSP
API) is deferred; a later worker maps queued `notifications` rows onto WhatsApp.
Retired/sold and soft-deleted machines never enqueue.

Per-user preferences (FR-14.3) gate delivery: `users.notify_inapp` decides whether a row
is enqueued at all; `users.notify_push` decides whether it is pushed; per-user
`quiet_hours_start` / `quiet_hours_end` override the farm window.

## Schedule

`vercel.json` runs the route at **03:00 UTC = 05:00 SAST** daily:

```json
{ "crons": [ { "path": "/api/cron/nightly", "schedule": "0 3 * * *" } ] }
```

05:00 SAST is the end of quiet hours, so held notifications become deliverable right as
the farm's day starts, and the Monday digest lands before the 06:00 morning read.

Daytime delivery requires a frequent external scheduler calling `GET` or `POST
/api/push/send` with the same bearer secret, ideally every minute (cron-job.org is free).
Vercel Hobby refuses sub-daily schedules, so the checked-in Vercel schedule stays daily until
Vercel Pro. **Since 20261210130000 the database is that scheduler**: pg_cron job
`fleetwise-notify-minute` calls `/api/push/send` every minute through pg_net, with the Vault URL
of the WhatsApp worker (its path swapped) and the WhatsApp worker's bearer, which the route
accepts beside `CRON_SECRET`. The migration creates it switched off; after the deploy, switch it
on with `select cron.alter_job((select jobid from cron.job where jobname = 'fleetwise-notify-minute'), active := true)`
and check `net._http_response` answers 200. Until then a fault report averaged 14.6 hours to
reach a phone or inbox (production, the 14 days to 10 December 2026). Each call drains push and email for up to 40 seconds (`more: true` in its
response means a channel was still full when time ran out). Monitor its response for
`ok: false` (HTTP 503) and `deferred` counts, and point the uptime monitor at
`/api/health`. Functions run on fluid compute with a 300-second default limit (read from
the project settings, 2026-10-13), so the drains' budgets fit with room to spare.

Each pass stops starting deliveries after 25 seconds and each provider request has a
10-second timeout. A five-minute lease prevents overlapping passes claiming the same
notification. Provider/lookup/persistence failures remain queued with a five-minute retry
delay; a crashed worker becomes eligible when its lease expires. Accepted devices are
acknowledged separately so retries only visit unfinished devices. Only completed or terminal
deliveries receive `push_sent_at`; opt-out, inactive/deleted users, no devices and confirmed
expired devices are terminal. A crash after provider acceptance but before acknowledgement
can repeat a push; its stable notification tag allows the browser to replace the prior one.

Financial and billing pushes contain a category label only. Amounts and card details are
shown in the authenticated app, where current farm permissions also cover role downgrades.

## Authentication

The route **requires** `Authorization: Bearer ${CRON_SECRET}` and returns `401`
otherwise (no secret configured also returns `401`).

- **Vercel Cron:** set a `CRON_SECRET` environment variable in the Vercel project.
  Vercel Cron then attaches `Authorization: Bearer $CRON_SECRET` to every invocation
  automatically, no per-cron config needed. This is the intended production path.
- **External pinger** (cron-job.org, GitHub Actions, an uptime monitor): send the same
  `Authorization: Bearer <secret>` header.
- Vercel also sets an `x-vercel-cron` header on scheduled invocations. We do **not** rely
  on it for auth (it can be spoofed by anyone hitting the URL); the bearer secret is the
  gate. If you ever run without `CRON_SECRET` in a throwaway preview, the route stays
  locked (401) rather than open, set the secret to enable it.

Manual trigger (e.g. local verification):

```bash
curl -s http://localhost:3000/api/cron/nightly \
  -H "Authorization: Bearer $CRON_SECRET" | jq
```

Response shape:

```json
{ "ok": true, "ranAt": "2026-07-20T03:00:01.123Z",
  "steps": { "recalc_all_due": "ok", "service_notifications": "ok",
             "stale_meter_nudges": "ok", "weekly_digest": "skipped (not Monday SAST)" } }
```

## Settings keys read

Per-farm thresholds live in `farms.settings` (jsonb). The engine reads the **live UI
convention** (integer hours / days):

| Key | Default | Used by |
|---|---|---|
| `due_soon_hours` | `25` | due engine (0202), hours before due = "due soon" |
| `due_soon_days` | `14` | due engine (0202), days before due = "due soon" |
| `stale_reading_days` | `30` | stale-meter nudge, max reading age before "outdated" |
| `quiet_hours_start` | `20` | quiet-hours gate, start hour (0-23, SAST) |
| `quiet_hours_end` | `5` | quiet-hours gate, end hour (0-23, SAST) |

For forward-compatibility the quiet-hours helper also accepts time-string aliases
`quiet_start` / `quiet_end` (e.g. `"20:00"`), and the stale nudge accepts
`stale_meter_days`, but the settings UI writes the integer-hour/day keys above.

## Quiet hours & the `deliver_after` column

Non-urgent enqueues created **inside** a farm's quiet window (default 20:00-05:00 SAST)
get `notifications.deliver_after` set to the next window end; outside the window it is
`NULL` (deliver immediately). Quiet hours are disabled if `start == end`.

**In-app centre contract:** hide rows where `deliver_after > now()`. A row is
"deliverable" when `deliver_after IS NULL OR deliver_after <= now()`. Unread state is
`read_at IS NULL`; set `read_at = now()` when the user opens it. Index
`notifications_user_unread_idx` supports the `(user_id, unread)` listing.

---

# Billing cron, subscriptions, invoices, charges

The route `GET /api/cron/billing` runs the SaaS subscription-billing pass. It is a
**separate route on a separate schedule** (03:20, twenty minutes after the maintenance
pass) and that separation is deliberate: a billing failure must not disrupt maintenance
jobs, and a maintenance failure must not stop money being collected. Same
`Authorization: Bearer ${CRON_SECRET}` check as the nightly route.

Steps, in order:

1. **reconcile stuck attempts**, `reconcileStuckAttempts`. FIRST, and that matters: an
   attempt in `unknown` (an HTTP response we lost) BLOCKS its invoice, so it must be
   resolved before anything else is attempted. It calls `transaction/verify` on that exact
   reference. It never charges again to resolve an unknown.
2. `cron_capture_billing_snapshots`, one billable-vehicle count per farm per day, so a
   bill saying "37 vehicles" is answerable months later.
2a. `cron_apply_pending_plan_changes`, then `cron_apply_service_agreements` (20261120100000):
   an accepted Done-For-You agreement lands at the renewal on or after its effective date (the
   subscription is pinned to the agreement's private price row) and an ended one is marked
   ended; offers past their date expire. Before the invoice run, so tonight's invoice bills it.
3. `cron_generate_billing_invoices`, raises invoices whose period has come round.
   Idempotent twice over: a unique index on (farm, period) and an advancing
   `next_billing_on`. With no ACTIVE price version it raises nothing, which is the state
   the system currently ships in.
4. **run charges**, `runBillingCharges`. claim → charge outside any transaction → settle.
5. `cron_apply_billing_downgrades`, grace expired: lowers the EFFECTIVE plan only.
   Deletes nothing.
6. `cron_close_billing_cancellations`, cancellations that have reached their period end.
7. `cron_enqueue_billing_reminders`, payment-failure chasers to owner/manager, weekly,
   deduped from the notification queue itself. Works with no WhatsApp.

As in the nightly route, a failing step is reported and the pass CONTINUES. Repeated
execution is safe throughout.

**Nothing here charges anyone unless BOTH `BILLING_PROVIDER=paystack` and
`BILLING_CHARGING_ENABLED=true` are set.** With charging off, steps 1-3 and 5-7 still run
and step 4 reconciles without charging. See `docs/BILLING.md`.
