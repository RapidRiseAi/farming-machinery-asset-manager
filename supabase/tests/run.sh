#!/usr/bin/env bash
# Apply the Supabase auth shim + all migrations to a fresh local Postgres database,
# then run the RLS isolation suite. Designed to run with zero external dependencies
# (no Docker, no Supabase CLI), just a local Postgres cluster.
#
# Usage: supabase/tests/run.sh
# Env:   TEST_DB_NAME (default: farmapp_test)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DB="${TEST_DB_NAME:-farmapp_test}"

# This runner recreates its database. Restrict it to explicit local test targets,
# including when a developer's shell contains connection settings for production.
if [[ ! "$DB" =~ ^[a-z][a-z0-9_]*_test$ ]]; then
  echo "TEST_DB_NAME must be a simple identifier ending in _test." >&2
  exit 1
fi
if [[ -n "${PGSERVICE:-}" || -n "${PGSERVICEFILE:-}" ]]; then
  echo "Unset PostgreSQL service configuration before running local tests." >&2
  exit 1
fi
for host in "${PGHOST:-localhost}" "${PGHOSTADDR:-127.0.0.1}"; do
  case "$host" in
    localhost|127.0.0.1|::1|/var/run/postgresql|/tmp) ;;
    *) echo "Database tests require a local PostgreSQL host." >&2; exit 1 ;;
  esac
done

# Pick how to reach the cluster as a superuser. Prefer `su postgres` (peer auth);
# fall back to a plain psql (e.g. in CI where the current user is a superuser).
if command -v sudo >/dev/null 2>&1 && id postgres >/dev/null 2>&1 && [ "$(id -u)" = "0" ]; then
  RUNNER="su"
else
  RUNNER="direct"
fi

# psql's messages for the current file, kept so a failure can say what it was.
ERRLOG="$(mktemp)"

pg() {           # pg <database> ; reads SQL from stdin
  local db="$1" rc=0
  if [ "$RUNNER" = "su" ]; then
    su postgres -c "psql -v ON_ERROR_STOP=1 -X -q -d '$db' -f -" 2>"$ERRLOG" || rc=$?
  else
    psql -v ON_ERROR_STOP=1 -X -q -d "$db" -f - 2>"$ERRLOG" || rc=$?
  fi
  cat "$ERRLOG" >&2
  return "$rc"
}

# A failure names itself. CI's log can only be read by the repository's admins, but an
# annotation is public: the failing step (the migration, or the suite's line here) and the
# database's own error appear on the run's summary. The suite was red from 28 October to 5
# November and nobody without admin rights could see why.
on_fail() {
  local line="$1" step
  step="$(sed -n "${line}p" "${BASH_SOURCE[0]}" | sed 's/^ *//')"
  case "$step" in *'"$f"'*) step="migration $(basename "${f:-?}")" ;; esac
  local msg
  msg="$(grep -E 'ERROR|FATAL|psql:' "$ERRLOG" | tail -4 | tr '\n' ' ' | sed 's/%/%25/g')"
  echo "FAILED at: $step" >&2
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    echo "::error title=Database suite failed::$step :: $msg"
  fi
}
trap 'on_fail $LINENO' ERR

echo "==> ensuring local Postgres is up"
pg_isready -q 2>/dev/null || pg_ctlcluster 16 main start 2>/dev/null || true

echo "==> (re)creating database '$DB'"
printf "drop database if exists %s with (force);\ncreate database %s;\n" "$DB" "$DB" | pg postgres

echo "==> loading auth shim"
pg "$DB" < "$ROOT/supabase/tests/shim/auth_shim.sql"

echo "==> applying migrations"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "    - $(basename "$f")"
  pg "$DB" < "$f"
done

if [ -f "$ROOT/supabase/tests/rls_isolation.sql" ]; then
  echo "==> running RLS isolation tests"
  pg "$DB" < "$ROOT/supabase/tests/rls_isolation.sql"
fi

if [ -f "$ROOT/supabase/tests/public_api_and_qr.sql" ]; then
  echo "==> running public API and QR isolation tests"
  pg "$DB" < "$ROOT/supabase/tests/public_api_and_qr.sql"
fi

if [ -f "$ROOT/supabase/tests/post_release_popia.sql" ]; then
  echo "==> running post-release POPIA coverage tests"
  pg "$DB" < "$ROOT/supabase/tests/post_release_popia.sql"
fi

if [ -f "$ROOT/supabase/tests/selected_farm_administration.sql" ]; then
  echo "==> running selected-farm administration tests"
  pg "$DB" < "$ROOT/supabase/tests/selected_farm_administration.sql"
fi

if [ -f "$ROOT/supabase/tests/operator_cost_confidentiality.sql" ]; then
  echo "==> running operator cost-confidentiality tests"
  pg "$DB" < "$ROOT/supabase/tests/operator_cost_confidentiality.sql"
fi

if [ -f "$ROOT/supabase/tests/public_qr_capture.sql" ]; then
  echo "==> running public QR atomic-capture tests"
  pg "$DB" < "$ROOT/supabase/tests/public_qr_capture.sql"
fi

if [ -f "$ROOT/supabase/tests/jobcard_tenant_bindings.sql" ]; then
  echo "==> running job-card tenant-binding tests"
  pg "$DB" < "$ROOT/supabase/tests/jobcard_tenant_bindings.sql"
fi

if [ -f "$ROOT/supabase/tests/billing_subscription.sql" ]; then
  echo "==> running SaaS subscription billing isolation tests"
  pg "$DB" < "$ROOT/supabase/tests/billing_subscription.sql"
fi

echo "==> running atomic offline capture tests"
pg "$DB" < "$ROOT/supabase/tests/atomic_offline_capture.sql"

echo "==> running notification push delivery tests"
pg "$DB" < "$ROOT/supabase/tests/notification_push_delivery.sql"

echo "==> running offline fuel + checklist replay tests"
pg "$DB" < "$ROOT/supabase/tests/offline_fuel_checklist.sql"

echo "==> running checklist defect tests"
pg "$DB" < "$ROOT/supabase/tests/checklist_defects.sql"

echo "==> running meter correction + replacement tests"
pg "$DB" < "$ROOT/supabase/tests/meter_corrections.sql"

echo "==> running fuel issue atomicity tests"
pg "$DB" < "$ROOT/supabase/tests/fuel_issue_atomicity.sql"

echo "==> running billing discount + promo code tests"
pg "$DB" < "$ROOT/supabase/tests/billing_discounts.sql"

echo "==> running AI and voice usage ledger tests"
pg "$DB" < "$ROOT/supabase/tests/ai_usage.sql"

echo "==> running driver credential tests"
pg "$DB" < "$ROOT/supabase/tests/driver_credentials.sql"

echo "==> running incident + insurance claim tests"
pg "$DB" < "$ROOT/supabase/tests/incidents_and_claims.sql"

echo "==> running depreciation + book value tests"
pg "$DB" < "$ROOT/supabase/tests/depreciation.sql"

echo "==> running warranty claim tests"
pg "$DB" < "$ROOT/supabase/tests/warranty_claims.sql"

echo "==> running maintenance calendar tests"
pg "$DB" < "$ROOT/supabase/tests/maintenance_calendar.sql"

echo "==> running help request tests"
pg "$DB" < "$ROOT/supabase/tests/help_requests.sql"

echo "==> running tyre tests"
pg "$DB" < "$ROOT/supabase/tests/tyres.sql"

echo "==> running offline reading validation tests"
pg "$DB" < "$ROOT/supabase/tests/offline_reading_validation.sql"

echo "==> running deploy-compatibility tests"
pg "$DB" < "$ROOT/supabase/tests/deploy_compatibility.sql"

echo "==> running job-card lifecycle and provider workflow tests"
pg "$DB" < "$ROOT/supabase/tests/jobcard_workflow.sql"

echo "==> running job-card media receipt tests"
pg "$DB" < "$ROOT/supabase/tests/jobcard_media_receipts.sql"

echo "==> running job-card corrections and retry tests"
pg "$DB" < "$ROOT/supabase/tests/jobcard_revision.sql"

echo "==> running job-card intake receipt tests"
pg "$DB" < "$ROOT/supabase/tests/jobcard_intake.sql"

echo "==> running received supplier invoice tests"
pg "$DB" < "$ROOT/supabase/tests/jobcard_received_invoice.sql"

echo "==> running driver activity and managed integration tests"
pg "$DB" < "$ROOT/supabase/tests/driving_activity.sql"

echo "==> running database totals tests (reads past the API's thousand rows)"
pg "$DB" < "$ROOT/supabase/tests/read_totals.sql"

echo "==> running scheduled report batch claim tests"
pg "$DB" < "$ROOT/supabase/tests/report_claim_batches.sql"

echo "==> running anonymous surface tests"
pg "$DB" < "$ROOT/supabase/tests/security_surface.sql"

echo "==> running shared rate limit tests"
pg "$DB" < "$ROOT/supabase/tests/rate_limits.sql"

echo "==> running Rapid Rise two-step tests"
pg "$DB" < "$ROOT/supabase/tests/admin_two_step.sql"

echo "==> running test farm tests"
pg "$DB" < "$ROOT/supabase/tests/test_farms.sql"

echo "==> running test account fence tests"
pg "$DB" < "$ROOT/supabase/tests/test_account_fence.sql"
echo "==> running WhatsApp identity, permissions and delivery tests"
pg "$DB" < "$ROOT/supabase/tests/whatsapp_channel.sql"
pg "$DB" < "$ROOT/supabase/tests/whatsapp_media.sql"
echo "==> running WhatsApp completion tests (capability flags, forward-only statuses, one answer, photos on the pool, upload links)"
pg "$DB" < "$ROOT/supabase/tests/whatsapp_completion.sql"
echo "==> running custom asset field tests (plan, roles, typed values, visibility, rename and retire, isolation, audit)"
pg "$DB" < "$ROOT/supabase/tests/custom_asset_fields.sql"
pg "$DB" < "$ROOT/supabase/tests/service_status_on_save.sql"
pg "$DB" < "$ROOT/supabase/tests/soft_delete_own.sql"
echo "==> running import staging tests (named issues, no silent accept, confirm once, documents gated, isolation)"
pg "$DB" < "$ROOT/supabase/tests/import_staging.sql"
echo "==> running manual question tests (flag and plan, server-only writes, cited pages, isolation, finance rule, reindex and delete)"
pg "$DB" < "$ROOT/supabase/tests/manual_questions.sql"
pg "$DB" < "$ROOT/supabase/tests/plan_boundaries.sql"
pg "$DB" < "$ROOT/supabase/tests/erasure_voice_notes.sql"
pg "$DB" < "$ROOT/supabase/tests/staff_onboarding.sql"
pg "$DB" < "$ROOT/supabase/tests/dashboard_layouts.sql"
pg "$DB" < "$ROOT/supabase/tests/partner_intake.sql"
pg "$DB" < "$ROOT/supabase/tests/company_types.sql"
pg "$DB" < "$ROOT/supabase/tests/farm_closure.sql"
pg "$DB" < "$ROOT/supabase/tests/handover_moves.sql"
pg "$DB" < "$ROOT/supabase/tests/map_features.sql"
pg "$DB" < "$ROOT/supabase/tests/trips.sql"
echo "==> running planned route, tracker position and route counting tests"
pg "$DB" < "$ROOT/supabase/tests/trip_routes.sql"
echo "==> running place search cache and request slot tests"
pg "$DB" < "$ROOT/supabase/tests/place_search.sql"
echo "==> running pay gate tests (a stopped business's own session cannot work on its data)"
pg "$DB" < "$ROOT/supabase/tests/pay_gate.sql"
echo "==> running pay gate function, notification and file tests (owner-run functions check it too)"
pg "$DB" < "$ROOT/supabase/tests/pay_gate_functions.sql"
echo "==> running schema tidy tests (policies, search_path, dropped functions)"
pg "$DB" < "$ROOT/supabase/tests/schema_tidy.sql"
pg "$DB" < "$ROOT/supabase/tests/fuel_cards.sql"
pg "$DB" < "$ROOT/supabase/tests/pooled_sites_usage_quotes.sql"
echo "==> running request claim tests (one request, one effect)"
pg "$DB" < "$ROOT/supabase/tests/request_claims.sql"
echo "==> running recurring invoice tests (one invoice per period, locked)"
pg "$DB" < "$ROOT/supabase/tests/recurring_invoices.sql"
echo "==> running AI and voice use on the invoice tests"
pg "$DB" < "$ROOT/supabase/tests/ai_usage_invoicing.sql"
echo "==> running assistant farm numbers tests"
pg "$DB" < "$ROOT/supabase/tests/assistant_farm_data.sql"
echo "==> running diesel by voice tests (a confirmed proposal becomes a fuel draw)"
pg "$DB" < "$ROOT/supabase/tests/assistant_fuel_proposal.sql"
echo "==> running fuel tank balance tests"
pg "$DB" < "$ROOT/supabase/tests/fuel_tank_balances.sql"
echo "==> running fuel tank level tests (counted from the last dip, a record taken back)"
pg "$DB" < "$ROOT/supabase/tests/fuel_tank_level.sql"
echo "==> running fuel without VAT tests (what was paid for diesel is what it cost)"
pg "$DB" < "$ROOT/supabase/tests/fuel_no_vat.sql"
echo "==> running team invite tests (inviting an address that already has a login)"
pg "$DB" < "$ROOT/supabase/tests/team_invites.sql"
echo "==> running activity log redaction tests (no reader sees more than the table shows)"
pg "$DB" < "$ROOT/supabase/tests/audit_redaction.sql"
echo "==> running support desk tests (who sees which request, staff gates, answer-by times)"
pg "$DB" < "$ROOT/supabase/tests/support_desk.sql"
echo "==> running machinery finance and lease tests (owners and managers only, schedule, costs)"
pg "$DB" < "$ROOT/supabase/tests/asset_finance.sql"
echo "==> running suspension tests (seven days, then pay or download only)"
pg "$DB" < "$ROOT/supabase/tests/billing_suspension.sql"
echo "==> running payments-outside-the-app tests (recorded with proof, never twice)"
pg "$DB" < "$ROOT/supabase/tests/billing_manual_payments.sql"
echo "==> running service invoice tests (never charged to a card, never a pause)"
pg "$DB" < "$ROOT/supabase/tests/billing_service_invoices.sql"
echo "==> running fourth billing review tests (cancellations close, reopening, the sweep, exempt farms)"
pg "$DB" < "$ROOT/supabase/tests/billing_review_4.sql"
echo "==> running fifth billing review tests (trial cancellations, reopening a paid period, exempt farms, paused changes)"
pg "$DB" < "$ROOT/supabase/tests/billing_review_5.sql"
pg "$DB" < "$ROOT/supabase/tests/billing_pricing_2026_11.sql"
echo "==> running upload pipeline tests (intents, quota, real bytes, commit once, sweep)"
pg "$DB" < "$ROOT/supabase/tests/upload_pipeline.sql"
echo "==> running spoken command job tests (lease, retries, audio removed when done, kept to recover)"
pg "$DB" < "$ROOT/supabase/tests/command_audio_jobs.sql"
echo "==> running equipment profile tests (eligibility, direct changes refused, the review list)"
pg "$DB" < "$ROOT/supabase/tests/equipment_profile.sql"
echo "==> running equipment restriction tests (plan x profile x feature at the table, the trailer link)"
pg "$DB" < "$ROOT/supabase/tests/equipment_restrictions.sql"
echo "==> running asset capacity tests (fixtures, pooling, no overselling, retirement, conversion)"
pg "$DB" < "$ROOT/supabase/tests/asset_capacity.sql"
echo "==> running mid-period change tests (quote, accept, pay, then the change; credit; renewal changes)"
pg "$DB" < "$ROOT/supabase/tests/billing_change_quotes.sql"
echo "==> running subscription lifecycle tests (seven days of grace, 90 days owner-only, closed, coming back)"
pg "$DB" < "$ROOT/supabase/tests/billing_lifecycle.sql"
echo "==> running payment integrity tests (one invoice per period and kind, settles in any order)"
pg "$DB" < "$ROOT/supabase/tests/billing_payment_integrity.sql"
echo "==> running sign-up capacity tests (equipment at sign-up, the 200 line, quote requests)"
pg "$DB" < "$ROOT/supabase/tests/billing_signup_capacity.sql"

echo "==> running pooled storage tests (the allowance, full storage, warnings, automatic blocks)"
pg "$DB" < "$ROOT/supabase/tests/storage_pool.sql"
echo "==> running storage block billing tests (block quotes, the month's blocks, the usage invoice)"
pg "$DB" < "$ROOT/supabase/tests/storage_blocks.sql"

echo "==> running assistance spending cap tests (no default, one budget per customer, WhatsApp at R0 when free)"
pg "$DB" < "$ROOT/supabase/tests/assistance_cap.sql"

echo "==> running private staff chat tests"
pg "$DB" < "$ROOT/supabase/tests/staff_chat.sql"
echo "==> running manual driving log tests"
pg "$DB" < "$ROOT/supabase/tests/manual_driving.sql"
echo "==> running trips and maps by plan tests (history after a downgrade, map readiness in the database)"
pg "$DB" < "$ROOT/supabase/tests/trips_by_plan.sql"
echo "==> running scheduled work by plan tests (AARTO reminders, the weekly digest once a week)"
pg "$DB" < "$ROOT/supabase/tests/scheduled_work_by_plan.sql"
echo "==> running request claim answer tests (a replay gets the whole answer, old claims swept)"
pg "$DB" < "$ROOT/supabase/tests/request_claim_answers.sql"
echo "==> running service template once per machine tests"
pg "$DB" < "$ROOT/supabase/tests/service_template_once.sql"
echo "==> running offline capture once tests (online and queued share one id, the plan asked again)"
pg "$DB" < "$ROOT/supabase/tests/offline_capture_once.sql"
echo "==> running roles across sites and the consolidated view tests (scenario 18)"
pg "$DB" < "$ROOT/supabase/tests/sites_roles_consolidated.sql"
echo "==> running journal summary tests (summed in the database, the journal's own permissions)"
pg "$DB" < "$ROOT/supabase/tests/journal_summary.sql"
echo "==> running service orders tests (activation catalogue, Done-For-You agreements, scenario 43)"
pg "$DB" < "$ROOT/supabase/tests/service_orders.sql"
echo "==> running complete export tests (the requester's own file list, one job at a time, lease, retry, cleanup; scenarios 20 and 29)"
pg "$DB" < "$ROOT/supabase/tests/complete_export.sql"
echo "==> running retention schedule tests (dry run while off, warnings, holds, reactivation, the closure path; scenarios 11 and 29)"
pg "$DB" < "$ROOT/supabase/tests/retention_schedules.sql"
echo "==> running drive route tests (distance per drive by the map's rules, under each person's row rules)"
pg "$DB" < "$ROOT/supabase/tests/drive_routes.sql"
echo "==> running API watchdog tests (when it restarts the project, and that only the scheduler runs it)"
pg "$DB" < "$ROOT/supabase/tests/api_watchdog.sql"
echo "==> running tank costing tests (a draw priced from its tank, its reading as a reading, the South African day)"
pg "$DB" < "$ROOT/supabase/tests/fuel_tank_costing.sql"
echo "==> running partner access expiry tests (seven days for a contractor, no end for an approved partner, access stops at the end)"
pg "$DB" < "$ROOT/supabase/tests/partner_access_expiry.sql"
echo "==> running partner client link tests (the partner makes and ends a link; the page sends only to its own client, twenty an hour)"
pg "$DB" < "$ROOT/supabase/tests/partner_client_links.sql"
echo "==> running suggested partner tests (an approved FLEETWISE partner is suggested to every business, a test one never)"
pg "$DB" < "$ROOT/supabase/tests/suggested_partners.sql"
echo "==> running work request notice tests (a contractor is told when a customer sends them work, once, nobody else)"
pg "$DB" < "$ROOT/supabase/tests/work_request_partner_notice.sql"
echo "==> running partner access notice tests (warned a day before access ends, told when it has)"
pg "$DB" < "$ROOT/supabase/tests/partner_access_notices.sql"
echo "==> running contractor connected tests (a business is told when a contractor uses its link)"
pg "$DB" < "$ROOT/supabase/tests/contractor_connected_notice.sql"
echo "==> running ask for more time tests (a contractor asks once in twelve hours, the business moving the end settles it)"
pg "$DB" < "$ROOT/supabase/tests/partner_ask_more_time.sql"
echo "==> running farmless partner document tests (a partner bills customers not on FLEETWISE, as themselves, with row security on)"
pg "$DB" < "$ROOT/supabase/tests/partner_documents_farmless_rls.sql"
echo "==> running partner connection tests (a business hears a contractor asked; its own listing is the one that connects)"
pg "$DB" < "$ROOT/supabase/tests/partner_connection_notices.sql"
echo "==> running notice tests (one event, one notice, never one about your own tap)"
pg "$DB" < "$ROOT/supabase/tests/notices_without_the_noise.sql"
echo "==> running client vehicle tests (a document names its own client's vehicle; a client belongs to one partner)"
pg "$DB" < "$ROOT/supabase/tests/documents_name_a_client_vehicle.sql"
echo "==> running job card from quote tests (a work request's job card starts with the accepted quote's lines)"
pg "$DB" < "$ROOT/supabase/tests/job_card_starts_with_quote_lines.sql"
echo "==> running reminder tests (an invoice settled by a credit note is not chased; the amount said is what is owed)"
pg "$DB" < "$ROOT/supabase/tests/reminders_count_notes.sql"
echo "==> running own job lines tests (a contractor reads the lines of its own job cards, and nothing more)"
pg "$DB" < "$ROOT/supabase/tests/contractor_reads_own_job_lines.sql"
echo "==> running numbering tests (a document is numbered when it is sent; no gaps)"
pg "$DB" < "$ROOT/supabase/tests/numbers_when_sent.sql"
echo "==> running settling tests (payments and credit notes together settle an invoice)"
pg "$DB" < "$ROOT/supabase/tests/credit_settles_invoice.sql"
echo "==> running recurring vehicle tests (a schedule names its own client's vehicle, and its invoices do too)"
pg "$DB" < "$ROOT/supabase/tests/recurring_names_vehicle.sql"
echo "==> running ideas tests (people send problems and ideas; each reads only their own; Rapid Rise answers)"
pg "$DB" < "$ROOT/supabase/tests/ideas_and_problems.sql"
echo "==> running admin activity tests (last seen from every record, members counted, sign-ins for Rapid Rise only)"
pg "$DB" < "$ROOT/supabase/tests/admin_activity_truth.sql"
echo "==> running system health tests (restarts and refused tokens, for Rapid Rise only)"
pg "$DB" < "$ROOT/supabase/tests/admin_system_health.sql"
echo "==> running announcement tests (each group reaches its people; only Rapid Rise sends)"
pg "$DB" < "$ROOT/supabase/tests/announcements.sql"
echo "==> running security view tests (who holds Rapid Rise's keys and whether each has two-step)"
pg "$DB" < "$ROOT/supabase/tests/admin_security_view.sql"
echo "==> running look-only support tests (view as a customer changes nothing)"
pg "$DB" < "$ROOT/supabase/tests/support_look_only.sql"
echo "==> running partner view tests (Rapid Rise viewing a partner is recorded)"
pg "$DB" < "$ROOT/supabase/tests/admin_partner_view.sql"
echo "==> running referral tests (a link per business, a sign-up recorded, 10% off one bill once the new business pays)"
pg "$DB" < "$ROOT/supabase/tests/referrals.sql"
echo "==> running customer cost tests (each customer's provider cost at its own rate, for Rapid Rise only)"
pg "$DB" < "$ROOT/supabase/tests/admin_customer_costs.sql"
echo "==> running customer nudge tests (tips to owners, one a week, each once, switched per kind, test businesses fenced)"
pg "$DB" < "$ROOT/supabase/tests/customer_nudges.sql"
pg "$DB" < "$ROOT/supabase/tests/push_devices.sql"
pg "$DB" < "$ROOT/supabase/tests/machines_in_use.sql"
pg "$DB" < "$ROOT/supabase/tests/fuel_transfers.sql"
pg "$DB" < "$ROOT/supabase/tests/failed_check_opens_job.sql"
pg "$DB" < "$ROOT/supabase/tests/whatsapp_photo_reads.sql"
pg "$DB" < "$ROOT/supabase/tests/admin_dfy_quotes.sql"
pg "$DB" < "$ROOT/supabase/tests/paystack_test_signup.sql"
echo "==> running partner checklist tests (a partner writes one for a business, the owner accepts it for good)"
pg "$DB" < "$ROOT/supabase/tests/partner_checklists.sql"
echo "==> running stolen phone tests (WhatsApp a month on real accounts, 12 hours on test ones; a stolen phone blocked at once)"
pg "$DB" < "$ROOT/supabase/tests/whatsapp_stolen_phone.sql"
echo "==> running WhatsApp limit tests (the owner chooses any length or no end at their own risk, and the team's longest)"
pg "$DB" < "$ROOT/supabase/tests/whatsapp_owner_limits.sql"
echo "==> running edit review tests (two people change the same record: nothing silently undone, a clash waits for a decision)"
pg "$DB" < "$ROOT/supabase/tests/edit_review.sql"
echo "==> running record flag tests (three phones empty the bowser offline: every move kept, the crossing flagged; duplicates, jumps, dips; a driver trusted with the yard)"
pg "$DB" < "$ROOT/supabase/tests/record_flags.sql"
echo "==> running records made offline tests (a job card or work request keeps the id the phone gave it)"
pg "$DB" < "$ROOT/supabase/tests/records_made_offline.sql"
echo "==> running service, parts and task tests (a km window, Mark done on record, a part fitted off the shelf, tasks and reminders on the calendar)"
pg "$DB" < "$ROOT/supabase/tests/service_parts_tasks.sql"
echo "==> running calendar date tests (trips, fine deadlines, warranties and invoices, each on its own day and to who may see them)"
pg "$DB" < "$ROOT/supabase/tests/calendar_more_dates.sql"
echo "==> running road reading tests (kilometres typed on a drive and readings typed on a trip reach the vehicle, forward only)"
pg "$DB" < "$ROOT/supabase/tests/road_readings.sql"
echo "==> running checklist and tyre reading tests (a reading typed on a checklist or with a tyre reaches the vehicle, once and forward only)"
pg "$DB" < "$ROOT/supabase/tests/readings_from_checks.sql"
echo "==> running ready-made checklist tests (a No reports a problem, one for road vehicles, nobody changes it for everybody)"
pg "$DB" < "$ROOT/supabase/tests/ready_made_checks.sql"
echo "==> running job card tests (a mechanic takes a job nobody has, a card made by mistake is taken back with its cost and its parts)"
pg "$DB" < "$ROOT/supabase/tests/job_cards_taken_and_removed.sql"
echo "==> running trip time tests (a trip starts, delivers and ends when it happened, also when the phone kept it)"
pg "$DB" < "$ROOT/supabase/tests/trip_times.sql"
echo "==> running renewal notice tests (the warning names the bill that then comes: what is booked, storage, a reward and credit counted)"
pg "$DB" < "$ROOT/supabase/tests/renewal_notice_amount.sql"
echo "==> running repeat invoice terms tests (due on the client's own days, else the partner's usual ones)"
pg "$DB" < "$ROOT/supabase/tests/recurring_client_terms.sql"
echo "==> running what is owed tests (one figure on every screen, debit notes counted, a loss only the unpaid part)"
pg "$DB" < "$ROOT/supabase/tests/owed_counts_every_note.sql"
echo "==> running app version tests (the service key only, Rapid Rise sets it, versions and link checked)"
pg "$DB" < "$ROOT/supabase/tests/native_app_releases.sql"
echo "==> running definer guard sweep (every callable SECURITY DEFINER function checks its caller)"
pg "$DB" < "$ROOT/supabase/tests/definer_guard_sweep.sql"
echo "==> running final isolation tests (catalogue: row security, anon, read policies, pinned search paths; people against the new tables; switched-off sessions; scenarios 37 and 38)"
pg "$DB" < "$ROOT/supabase/tests/final_isolation.sql"
echo "==> OK"
