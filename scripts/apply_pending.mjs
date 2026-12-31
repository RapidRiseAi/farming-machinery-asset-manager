/**
 * Apply the migrations a target database has not got yet, one transaction each.
 *
 * == Why it checks OBJECTS and not a ledger ==================================
 * This schema has no migrations table, and `docs/SCHEMA_DRIFT.md` says why: the only
 * trustworthy answer to "is this applied" is whether the thing it creates is there. So
 * each migration is paired with a probe below, and anything whose probe already answers
 * true is skipped rather than re-run.
 *
 * == Safety ==================================================================
 * One transaction per file, so a failure leaves that migration wholly unapplied rather
 * than half. `--dry` prints the plan and touches nothing. Nothing here drops, truncates or
 * updates existing rows; if a migration ever does, that is on the migration, and the plan
 * is printed first so a person sees the list before it runs.
 *
 *   node scripts/apply_pending.mjs --dry
 *   node scripts/apply_pending.mjs --apply
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const APPLY = process.argv.includes("--apply");
const ROOT = process.cwd();

/** Read DATABASE_URL out of .env.local without pulling in a dotenv dependency. */
function readEnv(name) {
  const text = fs.readFileSync(path.join(ROOT, ".env.local"), "utf8");
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m && m[1] === name) return m[2].trim().replace(/^["']|["']$/g, "");
  }
  return null;
}

/**
 * One probe per pending migration: SQL returning true when it is already applied.
 * Written against the object the migration exists to create.
 */
const PROBES = {
  "20261213192940": "select to_regclass('public.admin_dfy_prices') is not null and exists (select 1 from pg_policies where schemaname='public' and tablename='admin_dfy_prices' and policyname='admin_dfy_prices_ins')",
  "20261212190000": "select to_regclass('public.admin_dfy_quotes') is not null and exists (select 1 from pg_policies where schemaname='public' and tablename='admin_dfy_quotes' and policyname='admin_dfy_quotes_ins')",
  // The watchdog also restarts when new sign-ins are refused: the report function and its log.
  // The watchdog's live sign-in probe and its alert emails.
  // Draws priced from their tank, a draw's reading as a reading, SAST days in farm functions.
  "20261208220000": "select to_regprocedure('app.workshop_link_connected()') is not null and exists (select 1 from pg_trigger where tgname = 'workshop_links_connected' and tgrelid = 'public.workshop_links'::regclass)",
  "20261214090000": "select to_regclass('app.paystack_test_signups') is not null and to_regprocedure('public.paystack_farm_mode(uuid)') is not null and exists (select 1 from pg_trigger where tgname = 'guard_paystack_attempt')",
  // Checks that add up, and "See every vehicle" opening a driver's field captures.
  "20261229120000": "select to_regprocedure('app.unpaid_share(uuid)') is not null and position('app.unpaid_share' in pg_get_functiondef('app.partner_journal(uuid,date,date)'::regprocedure)) > 0 and position('debit_note' in pg_get_functiondef('app.partner_debtors(uuid,date)'::regprocedure)) > 0",
  "20261231120000": "select coalesce(obj_description('app.enqueue_expiry_notifications()'::regprocedure, 'pg_proc') like '%20261231120000%', false)",
  "20261231110000": "select coalesce(obj_description('app.whatsapp_fault_assigned()'::regprocedure, 'pg_proc') like '%20261231110000%', false)",
  "20261231100000": "select to_regprocedure('public.trip_finish(uuid,numeric,timestamptz)') is not null",
  "20261231090000": "select coalesce(obj_description('app.enqueue_billing_renewal_notices()'::regprocedure, 'pg_proc') like '%20261231090000%', false)",
  "20261230140000": "select to_regprocedure('public.remove_job_card(uuid)') is not null and position('(20261230140000)' in pg_get_functiondef('public.app_guard_jobcard_workflow()'::regprocedure)) > 0",
  "20261230130000": "select exists (select 1 from public.checklist_template_fields where id = 'c4ec0000-0000-4000-8000-000000000011' and fail_when = 'unchecked')",
  "20261230120000": "select to_regprocedure('app.tyre_cost(uuid)') is not null and to_regprocedure('public.put_tyres(uuid,jsonb,integer,uuid,jsonb,date,numeric,uuid[],boolean)') is not null and to_regprocedure('public.swap_tyres(uuid,jsonb,date,numeric)') is not null and not has_column_privilege('authenticated', 'public.tyres', 'purchase_cost_cents', 'select') and position('row_visible_to_role' in pg_get_functiondef('public.machines_in_use(uuid)'::regprocedure)) > 0",
  "20261230110000": "select exists (select 1 from pg_trigger where tgname = 'checklist_instances_reading_done' and tgrelid = 'public.checklist_instances'::regclass) and exists (select 1 from pg_trigger where tgname = 'tyre_fitments_meter_reading' and tgrelid = 'public.tyre_fitments'::regclass)",
  "20261230100000": "select to_regprocedure('app.fuel_costs_as_paid()') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fuel_deliveries_visible' and column_name = 'cost_cents') and position('farm_vat_rate_bps' in pg_get_functiondef('public.record_fuel_issue(uuid,uuid,uuid,date,numeric,numeric,bigint,text,uuid)'::regprocedure)) = 0",
  "20261230090000": "select to_regprocedure('app.tank_moves(uuid,uuid,uuid)') is not null and to_regprocedure('public.fuel_tank_ledger(uuid,date,date)') is not null and coalesce(pg_get_function_result(to_regprocedure('public.fuel_tank_balances(uuid)')) like '%previous_dip_on%', false) and exists (select 1 from pg_policies where tablename = 'fuel_tanks' and policyname = 'soft_delete_own')",
  "20261229130000": "select to_regclass('public.vehicle_fuel') is not null and to_regprocedure('public.fuel_card_memory(uuid)') is not null and exists (select 1 from pg_attribute where attrelid = 'public.meter_readings'::regclass and attname = 'source_fuel_card_id' and not attisdropped) and position('vehicle_fuel' in pg_get_functiondef('app.machine_fuel_consumption(uuid)'::regprocedure)) > 0",
  "20261229110000": "select pg_get_functiondef('app.generate_recurring_invoices(uuid)'::regprocedure) like '%c.payment_terms_days%'",
  "20261229100000": "select exists (select 1 from pg_trigger where tgname = 'driving_events_meter_reading' and tgrelid = 'public.driving_events'::regclass) and exists (select 1 from pg_trigger where tgname = 'trips_meter_reading' and tgrelid = 'public.trips'::regclass) and to_regprocedure('app.road_meter_reading(uuid,uuid,text,numeric,timestamptz,uuid)') is not null",
  "20261229090000": "select coalesce(obj_description('public.chat_list(uuid,integer)'::regprocedure, 'pg_proc') ~ '20261229090000', false)",
  "20261228140000": "select position('nomination_deadline' in pg_get_functiondef('app.farm_calendar(uuid,date,date)'::regprocedure)) > 0",
  "20261228130000": "select exists (select 1 from pg_enum where enumtypid = 'public.calendar_item_kind'::regtype and enumlabel = 'invoice_due')",
  "20261228120000": "select to_regclass('public.calendar_tasks') is not null and to_regprocedure('app.enqueue_calendar_task_reminders()') is not null and position('calendar_tasks' in pg_get_functiondef('app.farm_calendar(uuid,date,date)'::regprocedure)) > 0",
  "20261228110000": "select to_regprocedure('public.job_line_from_store(uuid,boolean)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_card_lines' and column_name = 'stock_item_id') and position('issued as' in pg_get_functiondef('app.stock_commitment(uuid,integer)'::regprocedure)) > 0",
  "20261228100000": "select to_regprocedure('public.record_service_done(uuid,uuid[],numeric,date,text,uuid)') is not null and position('due_soon_km' in pg_get_functiondef('app.recalc_machine_service(uuid)'::regprocedure)) > 0",
  "20261228090000": "select exists (select 1 from pg_enum where enumtypid = 'public.calendar_item_kind'::regtype and enumlabel = 'task')",
  "20261218130000": "select to_regclass('public.record_flags') is not null and to_regprocedure('public.check_record_flag(uuid,text)') is not null and position('see_all_vehicles' in pg_get_functiondef('app.row_visible_to_role(uuid,uuid)'::regprocedure)) > 0 and position('(20261218130000)' in pg_get_functiondef('public.apply_offline_capture(uuid,timestamp with time zone,text,text,uuid,jsonb)'::regprocedure)) > 0",
  "20261217120000": "select to_regprocedure('app.dfy_space_floor_cents(public.billing_period)') is null and coalesce((select obj_description(p.oid, 'pg_proc') like '%20261217120000%' from pg_proc p where p.oid = to_regprocedure('public.dfy_offer(uuid,uuid,uuid,text,public.billing_period,bigint,integer,integer,bigint,integer,integer,text,text,text,text,text,text,text,integer,date,date)')), false)",
  // 20261217120000 dropped the floor function this one changed: either one present means it ran.
  "20261217110000": "select coalesce(bool_or(obj_description(p.oid, 'pg_proc') ~ '20261217110000|20261217120000'), false) from pg_proc p where p.oid in (to_regprocedure('app.dfy_space_floor_cents(public.billing_period)'), to_regprocedure('public.dfy_offer(uuid,uuid,uuid,text,public.billing_period,bigint,integer,integer,bigint,integer,integer,text,text,text,text,text,text,text,integer,date,date)'))",
  "20261217100000": "select coalesce(obj_description('public.create_job_card_intake(uuid,jsonb)'::regprocedure, 'pg_proc') like '%20261217100000%', false)",
  "20261217090000": "select to_regclass('public.edit_conflicts') is not null and to_regprocedure('public.resolve_edit_conflict(uuid,jsonb)') is not null",
  "20261216160000": "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chat_members' and column_name = 'delivered_seq') and to_regprocedure('public.chat_mark_delivered()') is not null",
  "20261216150000": "select to_regprocedure('public.set_whatsapp_staff_limit(uuid,integer,boolean)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'farms' and column_name = 'whatsapp_staff_max_hours')",
  // Names objects 20261216150000 keeps (it replaced this one's function signatures).
  "20261216140000": "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'whatsapp_links' and column_name = 'assistant_hours') and to_regprocedure('app.whatsapp_pick_span(integer,uuid,uuid)') is not null",
  "20261216130000": "select coalesce(obj_description('public.import_rows_stage(uuid,jsonb)'::regprocedure, 'pg_proc') like '%20261216130000%', false)",
  "20261216120000": "select to_regprocedure('public.report_phone_stolen(uuid)') is not null and to_regprocedure('app.whatsapp_assistant_span(uuid,uuid)') is not null",
  "20261216110000": "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'checklist_templates' and column_name = 'accepted_at') and to_regprocedure('app.partner_checklist_editable(uuid)') is not null",
  // 20261216160000 re-made chat_room (read AND delivered) with its own note: either id means read ticks are there.
  "20261216100000": "select coalesce(obj_description('public.chat_room(uuid)'::regprocedure, 'pg_proc') ~ '20261216100000|20261216160000', false)",
  "20261216090000": "select coalesce(obj_description('app.storage_cost_visible(text,text)'::regprocedure, 'pg_proc') like '%20261216090000%', false)",
  "20261215091000": "select (select count(*) from app.audit_table_rules where table_name in ('admin_dfy_quotes', 'admin_dfy_prices')) = 2",
  "20261215090000": "select coalesce(obj_description('public.close_farm_permanently(uuid,uuid)'::regprocedure, 'pg_proc') like '%20261215090000%', false)",
  "20261212100000": "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ai_interactions' and column_name = 'chat_id') and to_regclass('public.ai_interactions_chat_idx') is not null",
  "20261212090000": "select coalesce(obj_description('app.storage_object_visible(text,text)'::regprocedure, 'pg_proc') like '%20261212090000%', false)",
  "20261211130000": "select to_regprocedure('app.open_job_for_failed_check(uuid)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'checklist_template_fields' and column_name = 'fail_opens_job')",
  "20261211120000": "select exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'push_subscriptions' and policyname = 'soft_delete_own')",
  "20261211110000": "select to_regclass('public.fuel_transfers') is not null and to_regprocedure('app.fuel_transfer_reprice_draws()') is not null",
  "20261211100000": "select to_regprocedure('public.machines_in_use(uuid)') is not null",
  "20261211090000": "select to_regprocedure('public.register_push_device(text,text,text,text,text)') is not null and to_regprocedure('public.send_test_notification()') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'push_subscriptions' and column_name = 'kind')",
  "20261210130000": "select to_regclass('cron.job') is not null and exists (select 1 from cron.job where jobname = 'fleetwise-notify-minute')",
  "20261210120000": "select to_regclass('public.farm_nudges') is not null and to_regprocedure('public.cron_enqueue_customer_nudges()') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'users' and column_name = 'notify_nudges')",
  "20261210110000": "select to_regprocedure('public.admin_customer_costs(date)') is not null",
  "20261210100000": "select to_regclass('public.referral_credits') is not null and to_regprocedure('public.record_referral(text,uuid)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_invoices' and column_name = 'referral_discount_cents')",
  "20261210090000":"select to_regprocedure('public.send_feedback(text,text,text,text,text,uuid,text)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'feedback_items' and column_name = 'screenshot_path')",
  "20261209260000": "select to_regprocedure('public.log_admin_partner_view(uuid)') is not null",
  "20261209250000": "select to_regprocedure('public.support_visit_mode(uuid)') is not null and to_regprocedure('public.support_visit_start(uuid,text,uuid,text)') is not null",
  "20261209240000": "select to_regprocedure('public.admin_security_people()') is not null",
  "20261209230000": "select to_regclass('public.announcements') is not null and to_regprocedure('public.send_announcement(text,text,text,text)') is not null",
  "20261209220000": "select to_regprocedure('public.admin_system_health()') is not null",
  "20261209210000": "select to_regprocedure('public.admin_platform_people()') is not null and to_regprocedure('public.admin_people_signins()') is not null and exists (select 1 from pg_proc where proname = 'admin_farm_activity' and pg_get_function_result(oid) like '%last_seen%')",
  "20261209200000": "select to_regclass('public.feedback_items') is not null and to_regclass('public.feedback_assessments') is not null and to_regprocedure('public.decide_feedback(uuid,text,text)') is not null",
  "20261209190000": "select exists (select 1 from pg_constraint where conname = 'recurring_invoices_client_vehicle_of_client') and coalesce(obj_description(to_regprocedure('app.generate_recurring_invoices(uuid)'), 'pg_proc') like '%20261209190000%', false)",
  "20261209180000": "select coalesce(obj_description(to_regprocedure('app.settle_partner_invoice(uuid)'), 'pg_proc') like '%20261209180000%', false) and exists (select 1 from pg_trigger where tgname = 'partner_documents_zz_note_settles_invoice')",
  "20261209170000": "select exists (select 1 from pg_trigger where tgname = 'partner_documents_aa_number_on_issue') and coalesce(obj_description(to_regprocedure('app.generate_recurring_invoices(uuid)'), 'pg_proc') like '%20261209170000%', false)",
  "20261209160000": "select coalesce(obj_description(to_regprocedure('app.own_job_card(uuid)'), 'pg_proc') like '%20261209160000%', false) and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'job_card_lines' and policyname = 'job_card_lines_sel' and qual like '%own_job_card%')",
  "20261209150000": "select coalesce(obj_description(to_regprocedure('app.enqueue_document_reminders()'), 'pg_proc') like '%20261209150000%', false)",
  "20261209140000": "select coalesce(obj_description(to_regprocedure('public.convert_work_request_to_job_card(uuid)'), 'pg_proc') like '%20261209140000%', false)",
  "20261209130000": "select exists (select 1 from pg_constraint where conname = 'partner_documents_client_vehicle_of_client' and conrelid = 'public.partner_documents'::regclass) and exists (select 1 from pg_constraint where conname = 'partner_client_vehicles_client_same_workshop' and conrelid = 'public.partner_client_vehicles'::regclass)",
  "20261209120000": "select exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'work_request_kind' and e.enumlabel = 'service')",
  "20261209110000": "select coalesce(obj_description(to_regprocedure('app.notify_farm_others(uuid,text,jsonb)'), 'pg_proc') like '%20261209110000%', false)",
  "20261209100000": "select exists (select 1 from pg_trigger where tgname = 'workshop_links_requested' and tgrelid = 'public.workshop_links'::regclass)",
  "20261209090000": "select obj_description('app.partner_doc_visible(uuid,uuid)'::regprocedure, 'pg_proc') like '%20261209090000%'",
  "20261208230000": "select to_regprocedure('public.partner_ask_more_time(uuid)') is not null and to_regprocedure('app.workshop_link_more_time_settled()') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'workshop_links' and column_name = 'more_time_asked_at') and exists (select 1 from pg_trigger where tgname = 'workshop_links_zz_more_time_settled' and tgrelid = 'public.workshop_links'::regclass)",
  "20261208210000": "select to_regprocedure('app.workshop_link_access_ended()') is not null and to_regprocedure('app.workshop_link_access_warning()') is not null and exists (select 1 from pg_attribute where attrelid = 'public.workshop_links'::regclass and attname = 'access_warned_at' and not attisdropped)",
  "20261208200000": "select to_regprocedure('app.work_request_notify_provider()') is not null and exists (select 1 from pg_trigger where tgname = 'work_requests_notify_provider' and tgrelid = 'public.work_requests'::regclass)",
  "20261208190000": "select to_regprocedure('app.workshop_partner_suggestion()') is not null and to_regclass('public.partners_suggested_workshop_key') is not null and exists (select 1 from pg_trigger where tgname = 'workshops_partner_suggestion' and tgrelid = 'public.workshops'::regclass)",
  "20261208170000": "select to_regclass('public.partner_client_links') is not null and to_regclass('public.partner_client_messages') is not null and to_regprocedure('public.client_link_submit(text,text,text,text,uuid,uuid,text,text,text,integer)') is not null and exists (select 1 from pg_attribute where attrelid = 'public.partner_client_vehicles'::regclass and attname = 'status' and not attisdropped)",
  "20261208150000": "select to_regprocedure('app.expire_partner_access()') is not null and exists (select 1 from pg_attribute where attrelid = 'public.workshop_links'::regclass and attname = 'access_until' and not attisdropped) and exists (select 1 from pg_attribute where attrelid = 'public.workshops'::regclass and attname = 'partner_approved_at' and not attisdropped)",
  "20261208120000": "select to_regprocedure('app.fuel_tank_price(uuid,date)') is not null and exists (select 1 from pg_attribute where attrelid = 'public.meter_readings'::regclass and attname = 'source_fuel_issue_id' and not attisdropped)",
  "20261208090000": "select to_regprocedure('app.api_watchdog_alert(text,text)') is not null and to_regprocedure('app.uptime_monitor_tidy()') is not null",
  "20261207090000":"select to_regclass('app.api_token_faults') is not null and to_regprocedure('public.report_api_token_fault(text)') is not null and to_regprocedure('app.api_watchdog_token_stuck(integer,integer,integer,integer)') is not null",
  // Soft deletes: the stamp trigger and the in-transaction read policy on a deletable table.
  "20261206140000": "select exists (select 1 from pg_policy where polname = 'soft_delete_own' and polrelid = 'public.service_plan_lines'::regclass) and exists (select 1 from pg_trigger where tgname = 'soft_delete_stamp' and tgrelid = 'public.licences'::regclass)",
  // A service line's status is right as soon as the plan is saved (the engine, run on request).
  "20261206130000": "select to_regprocedure('public.service_plan_refresh(uuid)') is not null",
  // Choice fields keep their typed order: the helper both field functions now call.
  "20261206120000": "select to_regprocedure('app.asset_field_choices(text[])') is not null",
  // The API watchdog: its log, its decision and the health read.
  "20261204090000": "select to_regclass('app.api_watchdog_events') is not null and to_regprocedure('app.api_watchdog_tick()') is not null and to_regprocedure('public.api_watchdog_status()') is not null",
  // Recorded distance per drive for the drive list (security invoker).
  "20261203090000": "select to_regprocedure('public.driving_session_routes(uuid[])') is not null",
  // The Android app's update policy: the row and the two service-only functions.
  "20261128100000": "select to_regclass('app.native_app_releases') is not null and to_regprocedure('public.native_app_release(text)') is not null and to_regprocedure('public.native_app_release_set(uuid,text,text,text,text)') is not null",
  // A6: a vehicle moves only between sites of the same customer.
  "20261121130000": "select exists (select 1 from pg_proc where proname = 'move_machine_to_site' and prosrc like '%machine-move-other-customer%')",
  // Manual questions: page text index, invoker search, delete propagation; flag off.
  "20261121120000": "select to_regclass('public.manual_pages') is not null and to_regclass('public.manual_index') is not null and to_regprocedure('public.manual_search(uuid,text,uuid,integer)') is not null and exists (select 1 from public.feature_flags where key = 'manual_questions')",
  // Import staging: batches and rows reviewed before anything is written; documents behind a flag.
  "20261121110000": "select to_regclass('public.import_batches') is not null and to_regclass('public.import_rows') is not null and to_regprocedure('public.import_batch_confirm(uuid)') is not null and exists (select 1 from public.feature_flags where key = 'document_extraction')",
  // Custom asset fields: definitions, typed values and the checked write functions.
  "20261121100000": "select to_regclass('public.asset_field_definitions') is not null and to_regclass('public.asset_field_values') is not null and to_regprocedure('public.asset_field_set(uuid,jsonb)') is not null and app.feature_min_rank('custom_fields') = 2",
  // WhatsApp completion: capability flags, forward-only statuses, one answer, photos on the pool, upload links.
  "20261121090000": "select to_regclass('public.whatsapp_upload_links') is not null and to_regprocedure('public.whatsapp_stage_photo(uuid,uuid,uuid,uuid,text,text,bigint)') is not null and to_regprocedure('public.whatsapp_record_status(text,text,boolean)') is not null and exists (select 1 from public.feature_flags where key = 'whatsapp_voice')",
  // Scheduled deletion after the reading window, shipped switched off (A4).
  "20261120120000": "select to_regclass('public.farm_retention_schedules') is not null and to_regclass('public.farm_retention_holds') is not null and to_regclass('public.retention_settings') is not null and to_regprocedure('public.retention_delete(uuid)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'farm_closures' and column_name = 'pending_logins')",
  // The complete export with files, as a job (A4).
  "20261120110000": "select to_regclass('public.farm_export_jobs') is not null and to_regclass('public.farm_export_job_files') is not null and to_regprocedure('public.export_readable_files(uuid,text,text,integer)') is not null and to_regprocedure('public.export_job_finish(uuid,uuid,text)') is not null",
  // Done-For-You agreements and the activation catalogue as orders (A4).
  "20261120100000": "select to_regclass('public.service_orders') is not null and to_regclass('public.service_work_entries') is not null and to_regprocedure('public.dfy_accept(uuid,uuid,bigint)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'done_for_you_quotes' and column_name = 'recurring_incl_cents')",
  // The accounting summary summed in the database (B3).
  "20261119140000": "select to_regprocedure('public.farm_journal_totals(uuid,date,date)') is not null and to_regprocedure('public.partner_journal_accounts(uuid,date,date)') is not null",
  // One capture, one record, online or queued; the fuel plan asked again on reconnect (B3).
  "20261119130000": "select to_regprocedure('public.apply_offline_capture_once(uuid,timestamptz,text,text,uuid,jsonb)') is not null",
  // A service template applied to a machine once (B3).
  "20261119120000": "select to_regclass('public.service_plan_lines_template_once') is not null",
  // A replayed answer fits in a claim; claims older than two days swept nightly (B3).
  "20261119110000": "select to_regprocedure('public.cron_sweep_request_claims()') is not null",
  // AARTO reminders by plan and open business; the weekly digest once a week with catch-up (B3).
  "20261119100000": "select to_regprocedure('app.sast_week_start(timestamptz)') is not null",
  // Trips and maps by plan after a downgrade; the map readiness flag in the database (B3).
  "20261119090000": "select to_regprocedure('app.trips_history_guard()') is not null and to_regprocedure('app.require_maps_ready()') is not null and to_regprocedure('app.maps_allowed(uuid)') is not null",
  // The customer's assistance budget, WhatsApp on the AI ledger, the event record.
  "20261118120200": "select to_regclass('public.assistance_budgets') is not null and to_regclass('public.whatsapp_usage_holds') is not null and to_regprocedure('public.whatsapp_usage_settle(text,text,boolean,text,text)') is not null and to_regprocedure('public.assistance_accept_whatsapp(uuid,boolean,text)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ai_usage' and column_name = 'billing_root')",
  // Storage blocks on the bill: block quotes, the invoice's storage, the usage invoice per day.
  "20261118120100": "select to_regprocedure('app.billing_attach_storage(uuid,date,date)') is not null and to_regprocedure('public.billing_quote_storage(uuid,integer,uuid)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_invoices' and column_name = 'storage_incl_cents') and to_regclass('public.billing_invoices_usage_day_uq') is not null",
  // Pooled storage: the allowance, the nightly measure, automatic blocks and storage charges.
  "20261118120000": "select to_regprocedure('app.storage_allowance(uuid)') is not null and to_regclass('public.storage_usage_snapshots') is not null and to_regclass('public.storage_charges') is not null and to_regprocedure('public.storage_note_full(uuid)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name = 'storage_blocks')",
  // Sign-up with equipment and the 200 line; capacity quote requests above it.
  "20261115130000": "select to_regclass('public.capacity_quote_requests') is not null and to_regprocedure('public.billing_create_pending_signup(uuid,text,text,text,farm_plan,billing_period,integer,text,integer)') is not null",
  // The lifecycle: retrieval window, the gate for any day, owner-only reading and the nightly notices.
  "20261115120000": "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name = 'retrieval_ends_on') and to_regprocedure('app.farm_billing_gate_on(uuid,date)') is not null and to_regprocedure('public.farm_lifecycle(uuid)') is not null and exists (select 1 from pg_trigger where tgname = 'billing_subscriptions_lift_pause')",
  // Mid-period changes: quotes, account credit, the change invoice kind and the payment trigger.
  "20261115110000": "select to_regclass('public.billing_change_quotes') is not null and to_regclass('public.billing_account_credits') is not null and to_regprocedure('public.billing_accept_quote(uuid,uuid,bigint,bigint,bigint)') is not null and exists (select 1 from pg_trigger where tgname = 'billing_payments_z_change')",
  "20261117090000": "select to_regclass('public.chat_messages') is not null and to_regprocedure('public.chat_room(uuid)') is not null",
  "20261117090100": "select to_regprocedure('app.chat_file_readable(text)') is not null",
  "20261117110000": "select to_regprocedure('public.record_manual_driving_event(uuid,uuid,uuid,uuid,text,uuid,timestamptz,text,text,numeric,text,text[],double precision,double precision,integer)') is not null",
  // Spoken command jobs, and spoken requests up to 16,000 characters.
  "20261115100000": "select to_regclass('public.assistant_command_jobs') is not null and to_regprocedure('public.assistant_command_claim(uuid,integer)') is not null",
  // Direct uploads: the intents table, begin and commit, and the command-audio bucket where storage exists.
  "20261115090000": "select to_regclass('public.upload_intents') is not null and to_regprocedure('public.upload_commit(uuid,text,uuid)') is not null and (to_regclass('storage.buckets') is null or exists (select 1 from storage.buckets where id = 'command-audio'))",
  // A site move keeps the asset's profile; equipment keeps only insurance and other papers.
  // to_regprocedure, never a ::regprocedure cast: the guard does not exist before this migration,
  // and a cast raises instead of answering "not applied" (found at the 28 Nov 2026 release).
  "20261114090400": "select coalesce((select prosrc like '%m.profile%' from pg_proc where oid = to_regprocedure('public.move_machine_to_site(uuid,uuid,uuid)')), false) and coalesce((select prosrc like '%not in (''insurance'', ''other'')%' from pg_proc where oid = to_regprocedure('app.licences_equipment_guard()')), false)",
  // Equipment on the bill: the new price generation, equipment capacity, previews, conversion.
  "20261114090300": "select exists (select 1 from public.billing_price_versions where version_label = 'launch-2026-11-eq') and to_regprocedure('public.convert_asset_profile(uuid,public.asset_profile,bigint)') is not null and to_regclass('public.asset_profile_changes') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name = 'equipment_extra_quota')",
  // Plan x profile x feature: the matrix functions and the rule on a restricted table.
  "20261114090200": "select to_regprocedure('app.profile_refuses(public.asset_profile,text)') is not null and to_regprocedure('public.has_asset_entitlement(uuid,text)') is not null and exists (select 1 from pg_trigger where tgname = 'fuel_issues_equipment_refuse') and exists (select 1 from pg_trigger where tgname = 'trips_plan_gate') and app.feature_min_rank('maps') = 3",
  // The equipment profile on machines, its eligibility answer, the guard and the review list.
  "20261114090100": "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'machines' and column_name = 'profile') and to_regprocedure('app.equipment_eligible(public.machine_type)') is not null and to_regclass('public.asset_classification_reviews') is not null and to_regprocedure('public.equipment_profile_candidates(uuid)') is not null",
  // Compressors, workshop tools and other equipment as machine types.
  "20261114090000": "select exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'machine_type' and e.enumlabel = 'other_equipment')",
  // Sign-in attempt limits: the counter keyed by a hash the server supplies.
  "20261113090000": "select to_regprocedure('public.rate_limit_take_key(text,text,integer,integer)') is not null",
  // The pay gate inside owner-run functions, and on the farm buckets where storage exists.
  "20261112100000": "select to_regprocedure('app.require_open_farm(uuid,boolean)') is not null and to_regprocedure('app.pay_gate_storage_apply()') is not null and (to_regclass('storage.objects') is null or exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'pay_gate_insert'))",
  // The pay gate in the database: the helper, the open-table list and a policy it makes.
  "20261112090000": "select to_regprocedure('app.stopped_farm_ids(boolean)') is not null and to_regclass('app.pay_gate_rules') is not null and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'machines' and policyname = 'pay_gate_insert')",
  // Planned routes, trips that keep the driving record, tracker positions, route counting.
  // Schema tidy: pinned search_path on four functions, unused functions gone.
  "20261111160000": "select to_regprocedure('public.ai_my_usage(uuid)') is null and to_regprocedure('public.sync_apply_reading(uuid,uuid,numeric,date,meter_source,uuid,timestamptz)') is null and (select proconfig is not null from pg_proc where oid = 'public.app_job_line_version()'::regprocedure)",
  // Row-security policies evaluate auth.uid() once per query.
  "20261111150000": "select pg_get_expr(polqual, polrelid) like '%SELECT auth.uid()%' from pg_policy where polname = 'notifications_sel'",
  // The place search's shared cache and request slot, and the nightly clean-out.
  "20261111130000":"select to_regclass('public.place_search_cache') is not null and to_regclass('public.place_search_slot') is not null and to_regprocedure('public.book_place_search_slot()') is not null and to_regprocedure('public.cron_purge_place_cache()') is not null",
  "20261111090000":"select to_regclass('public.trip_routes') is not null and to_regclass('public.routing_usage') is not null and to_regprocedure('public.ingest_tracker_positions(uuid,text,jsonb)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'trips' and column_name = 'driving_session_id') and (select prosrc like '%write_driving_event%' from pg_proc where oid = 'public.trip_start(uuid,numeric)'::regprocedure)",
  // Closure switches the guards off with SET LOCAL, which the hosted database allows.
  "20261110090000": "select bool_and(p.prosrc like '%set local session_replication_role%') and count(*) = 2 from pg_proc p where p.oid in ('public.close_farm_permanently(uuid,uuid)'::regprocedure, 'public.purge_expired_closures()'::regprocedure)",
  // One bill for several sites, usage at cost plus markup, and Done-For-You quotes.
  "20261107150000": "select to_regprocedure('public.billing_record_dfy_quote(uuid,text,integer,integer,billing_period,date,text,uuid)') is not null and to_regclass('public.usage_rates') is not null",
  // Fuel card statements.
  "20261107140000": "select to_regclass('public.fuel_card_transactions') is not null",
  // Trips, loads, proof of delivery and what a trip earned.
  "20261107130000": "select to_regclass('public.trips') is not null and to_regprocedure('public.trip_start(uuid,numeric)') is not null",
  // Features in testing, and vehicle positions.
  "20261107120000": "select to_regclass('public.feature_flags') is not null and to_regclass('public.asset_positions') is not null",
  // Handing over a business, and moving a vehicle between sites.
  "20261107110000": "select to_regclass('public.farm_ownership_transfers') is not null and to_regprocedure('public.move_machine_to_site(uuid,uuid,uuid)') is not null",
  // Permanent closure.
  "20261107100000": "select to_regclass('public.farm_closures') is not null and to_regprocedure('public.close_farm_permanently(uuid,uuid)') is not null",
  // What kind of business an account is, and who may change it.
  "20261107090000": "select to_regprocedure('public.set_company_type(uuid,text)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'farms' and column_name = 'company_type')",
  // A contractor's one-person link: the table and the function that claims it.
  "20261106110000": "select to_regclass('public.partner_invites') is not null and to_regprocedure('public.partner_invite_redeem(text,text,text)') is not null",
  // Businesses asking to become a partner.
  "20261106100000": "select to_regclass('public.partner_applications') is not null",
  // Each person's own dashboard board: the table, fenced.
  "20261105120000": "select to_regclass('public.dashboard_layouts') is not null and exists (select 1 from pg_trigger where tgname = 'dashboard_layouts_test_fence')",
  // Staff onboarding: Rapid Rise opens a quoted customer's pending subscription and first invoice.
  "20261105100000": "select to_regprocedure('public.billing_admin_open_subscription(uuid,farm_plan,billing_period,integer,uuid)') is not null",
  // Erasure removes the person's voice notes: the function returns their paths.
  "20261105090000": "select coalesce(pg_get_functiondef(to_regprocedure('public.erase_personal_data(uuid,text)')) like '%voice_note_paths%', false)",
  // Plan boundaries: the book value register asks for the Professional tco entitlement.
  // A1 (20261114090200) later split `tco` and gates the book values as `depreciation`: either
  // gate means this boundary is in place. Without both, a later --apply would re-run this file
  // and undo A1's gate.
  "20261104220000": "select coalesce(pg_get_functiondef(to_regprocedure('public.farm_book_values(uuid,date)')) ~ 'has_entitlement\\(m\\.farm_id, ''(tco|depreciation)''\\)', false)",
  // WhatsApp voice notes and photos: the media-aware receiver and the staging table.
  "20261104210000": "select to_regprocedure('public.whatsapp_receive(text,text,text,timestamptz,text,text,text)') is not null and to_regclass('public.whatsapp_media') is not null",
  // The November 2026 price list: the active essential/monthly row carries the five-slot minimum.
  // November prices: the five-slot minimum column (an object, so the probe cannot fail on a
  // database that does not have it yet; the old row probe errored there, 5 November).
  "20261104200000": "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_price_versions' and column_name = 'min_billed_slots')",
  // Fifth review fixes: "is the current period paid" asked of the latest period invoice (a new helper).
  "20261029160000": "select to_regprocedure('app.billing_latest_period_paid(uuid)') is not null",
  // Fourth review fixes: a charge claim refuses more than is owed (a new refusal in it).
  "20261029150000": "select coalesce(pg_get_functiondef(to_regprocedure('app.claim_billing_charge(uuid,text,billing_attempt_kind,bigint)')) like '%the amount owed has changed%', false)",
  // Third review fixes: the generator raises a reopened farm an invoice (its new pending rule).
  "20261029140000": "select coalesce(pg_get_functiondef(to_regprocedure('app.generate_billing_invoices(uuid)')) like '%i.status in (''draft'', ''open'')%', false)",
  // Second review fixes: the reversal decides by paid invoices (a new branch in it).
  "20261029130000": "select coalesce(pg_get_functiondef(to_regprocedure('app.billing_reverse_manual_payment(uuid,text,uuid)')) like '%bi.status = ''paid''%', false)",
  // Review fixes: the reversal puts a bounced sign-up back to pending (a new branch in it).
  "20261029120000": "select coalesce(pg_get_functiondef(to_regprocedure('app.billing_reverse_manual_payment(uuid,text,uuid)')) like '%v_sub uuid%', false)",
  // Once-off service invoices and their catalogue.
  "20261029110000": "select to_regclass('public.billing_service_catalogue') is not null and to_regprocedure('public.billing_raise_service_invoice(uuid,jsonb,date,uuid)') is not null",
  // Payments made outside the app, recorded by Rapid Rise with proof.
  "20261029100000": "select to_regprocedure('public.billing_record_manual_payment(uuid,bigint,text,text,date,text,text,uuid)') is not null",
  // Suspension for non-payment (seven days, then pay or download only).
  "20261029090000":
    "select exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid" +
    " where t.typname = 'billing_subscription_status' and e.enumlabel = 'suspended')",
  "20261029090100": "select to_regprocedure('app.billing_apply_suspensions()') is not null",
  // Hosted only (pg_cron): the hourly support chase job exists.
  "20261028130000": "select exists(select 1 from cron.job where jobname = 'fleetwise-support-chase')",
  // Finance history read by finance readers (integrates the audit rules with asset finance).
  "20261028120000":
    "select exists(select 1 from pg_constraint where conname = 'audit_table_rules_scope_check'" +
    " and pg_get_constraintdef(oid) like '%finance%')",
  // The activity log shows no reader more than the source table would (work package A).
  "20261028093000": "select to_regprocedure('app.person_audit_elsewhere(uuid,uuid)') is not null",
  "20261028092500":
    "select to_regprocedure('app.audit_redact_existing()') is not null" +
    " and to_regclass('app.audit_redaction_runs') is not null",
  "20261028092000": "select to_regprocedure('app.audit_vehicle_reader_farm_ids()') is not null",
  "20261028091500":
    "select to_regprocedure('app.audit_log_file()') is not null" +
    " and exists(select 1 from information_schema.columns where table_schema='public'" +
    " and table_name='audit_log' and column_name='about_farm_id')" +
    " and exists(select 1 from pg_trigger where tgname='audit_log_file'" +
    " and tgrelid='public.audit_log'::regclass)",
  "20261028091000":
    "select to_regprocedure('app.audit_withhold(jsonb,text[])') is not null" +
    " and to_regprocedure('app.audit_hidden_columns(regclass)') is not null",
  "20261028090000": "select to_regclass('app.audit_table_rules') is not null",
  // The support desk and the owner's dashboard (2026-10-28), one object each.
  "20261028100000":
    "select exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid" +
    " where t.typname = 'support_ticket_kind' and e.enumlabel = 'export_request')",
  "20261028100100": "select to_regprocedure('app.is_rr_support()') is not null",
  "20261028100200":
    "select to_regclass('public.support_settings') is not null" +
    " and to_regprocedure('public.support_contact()') is not null",
  "20261028100300": "select to_regclass('public.support_holidays') is not null",
  "20261028100400": "select to_regprocedure('app.support_due_at(timestamptz)') is not null",
  "20261028100500":
    "select exists (select 1 from information_schema.columns where table_schema='public'" +
    " and table_name='support_tickets' and column_name='first_response_due_at')",
  "20261028100600": "select to_regclass('public.support_ticket_messages') is not null",
  "20261028100700":
    "select to_regclass('public.support_visits') is not null" +
    // 20261209250000 replaced the three-argument start with a four-argument one (the mode):
    // either proves this migration ran; re-running it would bring back the old one beside the new.
    " and (to_regprocedure('public.support_visit_start(uuid,text,uuid)') is not null" +
    " or to_regprocedure('public.support_visit_start(uuid,text,uuid,text)') is not null)",
  "20261028100800": "select to_regprocedure('app.notify_rr_support(uuid,text,jsonb)') is not null",
  "20261028100900": "select to_regprocedure('public.reply_to_help_request(uuid,text)') is not null",
  "20261028100950":
    "select to_regprocedure('app.support_next_due(support_ticket_kind,support_ticket_status,timestamptz," +
    "timestamptz,timestamptz,timestamptz,timestamptz)') is not null",
  "20261028101000": "select to_regprocedure('public.support_queue(text,text,text,boolean,uuid)') is not null",
  "20261028101100": "select to_regprocedure('public.admin_client(uuid)') is not null",
  "20261028101200": "select to_regprocedure('app.team_invite_actor_role(uuid,uuid)') is not null",
  "20261028101300": "select to_regprocedure('public.admin_set_user_active(uuid,uuid,boolean)') is not null",
  // Machinery finance and lease tracking (work package C, 2026-10-28): one object each.
  "20261028111100": "select to_regprocedure('public.farm_finance_commitments(uuid,date,date)') is not null",
  "20261028111000": "select to_regprocedure('app.cost_account_code(public.cost_entry_type)') is not null",
  "20261028110900": "select to_regprocedure('app.finance_calendar_items(uuid,date,date)') is not null",
  "20261028110800":
    "select to_regprocedure('public.cron_asset_finance_nightly()') is not null" +
    " and to_regprocedure('public.cron_enqueue_asset_finance_reminders()') is not null",
  "20261028110700":
    "select exists(select 1 from information_schema.columns where table_schema='public'" +
    " and table_name='finance_agreements' and column_name='migrated_from_machine')",
  "20261028110600": "select to_regprocedure('public.asset_contract_save(uuid,uuid,jsonb)') is not null",
  "20261028110500": "select to_regprocedure('public.finance_save_agreement(uuid,uuid,jsonb,date)') is not null",
  "20261028110400": "select to_regprocedure('app.sync_asset_finance_costs(uuid,date)') is not null",
  "20261028110300":
    "select to_regprocedure('app.finance_schedule(bigint,integer,integer,integer,date,bigint,bigint,bigint,integer)') is not null",
  "20261028110200":
    "select to_regprocedure('app.finance_parent_ok(text,uuid,uuid)') is not null" +
    " and exists(select 1 from pg_policies where schemaname='public' and tablename='attachments'" +
    " and policyname='attachments_finance_sel')",
  "20261028110100":
    "select to_regclass('public.finance_agreements') is not null" +
    " and to_regclass('public.finance_instalments') is not null" +
    " and to_regclass('public.asset_contracts') is not null" +
    " and to_regprocedure('app.can_view_farm_finance(uuid)') is not null",
  "20261028110000":
    "select exists(select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid" +
    " where t.typname = 'cost_entry_type' and e.enumlabel = 'lease')" +
    " and exists(select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid" +
    " where t.typname = 'calendar_item_kind' and e.enumlabel = 'contract_end')",
  "20261026100000": "select to_regprocedure('app.audit_readable_farm_ids()') is not null",
  // An in-place rewrite leaves nothing but the text to check; the migration itself returns
  // early when applied and stops loudly if the text it rewrites has moved.
  "20261026090000":
    "select coalesce(pg_get_functiondef(to_regprocedure('app.generate_recurring_invoices(uuid)')) like '%for update of ri%', false)",
  "20261018100000":
    "select exists(select 1 from information_schema.columns where table_schema='public'" +
    " and table_name='partner_documents' and column_name='payment_claimed_at')",
  "20261018090000":
    "select to_regclass('public.request_claims') is not null" +
    " and to_regprocedure('public.claim_request(uuid,text)') is not null" +
    " and to_regprocedure('public.release_request(uuid)') is not null",
  "20261015175415":
    "select to_regclass('public.whatsapp_links') is not null" +
    " and to_regprocedure('public.whatsapp_assistant_role(uuid)') is not null" +
    " and coalesce(pg_get_functiondef(to_regprocedure('app.effective_farm_role(uuid,uuid)')) like '%app.whatsapp_scope(p_farm)%', false)" +
    " and coalesce(pg_get_functiondef(to_regprocedure('app.effective_farm_role(uuid,uuid)')) like '%app.rr_admin_unlocked()%', false)",
  "20260918120000": "select to_regprocedure('public.billing_signup_email_taken(text)') is not null",
  "20260918130000": "select to_regprocedure('public.billing_take_signup_slot(text,integer)') is not null",
  "20260918140000":
    "select to_regprocedure('public.cron_enqueue_billing_renewal_notices()') is not null",
  // The real signature, read off pg_proc after the fact. A probe written from memory is a
  // probe that reports a migration missing when it is there, which is the same class of
  // wrong as reporting it present when it is not.
  "20260920090000":
    "select to_regprocedure('public.record_fuel_issue(uuid,uuid,uuid,date,numeric,numeric,bigint,text,uuid)') is not null",
  "20260920100000": "select to_regclass('public.meter_replacements') is not null",
  "20260920110000":
    "select exists (select 1 from information_schema.columns where table_name='checklist_template_fields' and column_name='fail_when')",
  "20260920120000": "select to_regprocedure('app.farm_vat_rate_bps(uuid)') is not null",
  "20260920130000": "select to_regclass('public.notification_email_delivery') is not null",
  "20260920140000": "select to_regclass('public.fuel_dips') is not null",
  "20260920150000":
    "select exists (select 1 from information_schema.columns where table_name='billing_subscriptions' and column_name='discount_percent_bps')",
  "20260920160000": "select to_regprocedure('public.billing_check_promo_code(text)') is not null",
  "20260921090000": "select to_regclass('public.driver_credentials') is not null",
  "20260921100000": "select to_regclass('public.incidents') is not null",
  "20260921110000": "select to_regprocedure('public.farm_book_values(uuid,date)') is not null",
  "20260921120000": "select to_regclass('public.warranty_claims') is not null",
  "20260921130000": "select to_regprocedure('public.farm_calendar(uuid,date,date)') is not null",
  "20260921140000":
    "select exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'support_ticket_kind' and e.enumlabel = 'help_request')",
  // Help requests exist; 20261028100900 replaced the three-argument form with one that also
  // takes the farm and the kind (defaults keep the old call working), so either answers.
  "20260921141000":
    "select to_regprocedure('public.open_help_request(text,text,jsonb)') is not null" +
    " or to_regprocedure('public.open_help_request(text,text,jsonb,uuid,text)') is not null",
  "20260921150000": "select to_regclass('public.tyre_fitments') is not null",
  // Not an object this one creates: it REVOKES. The probe is the invariant itself.
  // The four restored checks live inside a function body, so the probe asks the function
  // itself rather than looking for an object.
  "20260921170000":
    "select pg_get_functiondef(('public.apply_offline_capture(uuid,timestamptz,text,text,uuid,jsonb)')::regprocedure) like '%isfinite(v_date)%' " +
    "   and pg_get_functiondef(('public.apply_offline_capture(uuid,timestamptz,text,text,uuid,jsonb)')::regprocedure) like '%v_date > v_today%'",
  "20260921160000":
    "select not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and has_function_privilege('anon', p.oid, 'EXECUTE'))",
  // The job-card workflow release. A migration with no probe is skipped as "assumed
  // applied", so without these three the script reported "Nothing pending" while the
  // live database had none of them, and the build that needs them would have shipped
  // against a schema without its tables and functions. Each probe names an object only
  // that migration creates.
  "20260927160340":
    "select to_regprocedure('public.update_work_request(uuid,text,bigint,bigint,text)') is not null" +
    "   and to_regclass('public.job_card_line_receipts') is not null",
  "20260928061830":
    "select to_regprocedure('public.record_job_card_media(uuid,uuid,text,text,bigint,text)') is not null",
  "20261001062931":
    "select to_regprocedure('public.create_job_card_intake(uuid,jsonb)') is not null" +
    "   and to_regprocedure('public.create_work_request_intake(uuid,jsonb)') is not null",
  // Replaces a function rather than creating an object, so the probe reads its body for
  // the v1-to-v2 upgrade branch only this migration adds.
  "20261003090000":
    "select pg_get_functiondef('app.app_users_guard_ai_consent()'::regprocedure) like '%voice-ai-v2%'",
  // Driver activity and the member QR (Codex, 2026-10-03): its first table, its last
  // function and its receipts table, so a half-applied file can never read as done.
  "20261003142805":
    "select to_regclass('public.driving_sessions') is not null and to_regprocedure('public.driving_session_details(uuid[])') is not null and to_regclass('public.member_qr_receipts') is not null",
  // The AI notice and the ledger. Each probe names something only the FINAL version of
  // its file has (the trigger's notice-evidence branch; the voice session's source column
  // and the hidden cost columns), so a draft applied somewhere can never read as done.
  // CASE, because AND does not promise to look at the guard first.
  "20261004095000":
    "select case when to_regprocedure('public.ai_notice_ack(boolean)') is null then false else pg_get_functiondef('app.app_users_guard_ai_consent()'::regprocedure) like '%old.ai_notice_seen_at is null and new.ai_notice_seen_at is not null%' end",
  "20261004100000":
    "select case when to_regclass('public.ai_usage') is null or to_regprocedure('public.ai_voice_token_window(timestamptz)') is null then false else exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ai_voice_sessions' and column_name = 'source') and not has_column_privilege('authenticated', 'public.ai_usage', 'provider_cost_usd', 'SELECT') end",
  // Team invites for addresses that already have a login. The body is read for the
  // switched-off branch the final version has. to_regprocedure, never a ::regprocedure
  // literal: the literal is resolved while the query is planned, so a function that does
  // not exist yet fails the whole probe instead of reading as not applied.
  "20261005120000":
    "select coalesce(pg_get_functiondef(to_regprocedure('public.team_invite_existing(uuid,uuid,text,text,text,text)')) like '%They stay off there.%', false)",
  // Tank balances in SQL: the function, with the dip column only the final version returns.
  "20261005122000":
    "select coalesce(pg_get_function_result(to_regprocedure('public.fuel_tank_balances(uuid)')) like '%book_at_dip_litres%', false)",
  // The assistant's farm numbers: the three bounded signatures (by machine or by month).
  "20261005130000":
    "select to_regprocedure('public.assistant_fuel_summary(uuid,date,date,text,uuid)') is not null and to_regprocedure('public.assistant_fuel_consumption(uuid,date,date,uuid)') is not null and to_regprocedure('public.assistant_cost_summary(uuid,date,date,text,uuid)') is not null",
  // The notice that mentions farm records: the trigger stamps v2 once this is applied.
  "20261008090000":
    "select pg_get_functiondef('app.app_users_guard_ai_consent()'::regprocedure) like '%ai-on-default-v2%'",
  // Diesel by voice: the proposal function with its log_fuel branch (and the hardened check).
  "20261009090000":
    "select pg_get_functiondef('public.apply_assistant_proposal_internal(uuid,text)'::regprocedure) like '%v_key_count <> 13%'",
  // AI use on the invoice: the AI-only generator's cron wrapper, the renewal notice that
  // carries the AI use, and the derive trigger that adds it to the total.
  "20261010090000":
    "select to_regprocedure('public.cron_generate_ai_usage_invoices()') is not null" +
    " and pg_get_functiondef('app.enqueue_billing_renewal_notices()'::regprocedure) like '%ai_cents%'" +
    " and pg_get_functiondef('app.billing_derive_invoice_totals()'::regprocedure) like '%+ new.ai_usage_incl_cents%'",
  // AI use billed on the farm's billing date: the cutoff helper, and the AI-only generator
  // that waits for the farm's own day of the month.
  "20261011090000":
    "select to_regprocedure('app.ai_billing_cutoff()') is not null" +
    " and pg_get_functiondef('app.generate_ai_usage_invoices()'::regprocedure) like '%v_cutoff - interval ''35 days''%'",
  // Database totals: machines list, expenses page, Rapid Rise's farm and partner lists.
  "20261013090000":
    "select to_regprocedure('public.machine_cost_totals(uuid)') is not null" +
    " and to_regprocedure('public.admin_farm_activity(timestamptz)') is not null" +
    " and to_regprocedure('public.partner_expense_position(uuid)') is not null" +
    " and to_regprocedure('public.admin_partner_activity()') is not null",
  // Statements readable page by page: a sort rank and a row key on both.
  "20261013100000":
    "select pg_get_function_result('public.partner_statement(uuid,uuid,uuid,date,date)'::regprocedure) like '%entry_id uuid, sort_rank integer%'" +
    " and pg_get_function_result('public.supplier_statement(uuid,uuid,date,date)'::regprocedure) like '%sort_rank integer%'",
  // Scheduled reports claimed in batches: the cron entry point takes a limit.
  "20261013110000":
    "select to_regprocedure('public.cron_run_due_report_schedules(integer)') is not null" +
    " and to_regprocedure('app.run_due_report_schedules(uuid,date,integer)') is not null",
  // tyre_life carries the latest check's pressure.
  "20261013120000":
    "select pg_get_function_result('public.tyre_life(uuid)'::regprocedure) like '%latest_pressure_kpa numeric%'",
  // Farm users read the seller's details, not the platform's AI pricing (H1).
  "20261013130000":
    "select not has_column_privilege('authenticated', 'public.billing_settings', 'ai_margin_bps', 'SELECT')" +
    " and has_column_privilege('authenticated', 'public.billing_settings', 'legal_name', 'SELECT')",
  // Bucket limits, and no trigger function executable by anon (H2, H6).
  "20261013140000":
    "select not has_function_privilege('anon', 'public.app_stock_rollup()', 'EXECUTE')" +
    // B1 (20261115090000) later raised this bucket's limit; at least the original 10 MiB means
    // this migration ran, and an exact match would make a later --apply undo B1's limit.
    " and exists (select 1 from storage.buckets where id = 'jobcard-photos' and file_size_limit >= 10485760)",
  // Rate limits shared by every server instance (H3).
  "20261014090000":
    "select to_regprocedure('public.rate_limit_take(text,integer,integer)') is not null" +
    " and to_regclass('app.rate_limit_windows') is not null",
  // Rapid Rise's powers need the second factor (B9).
  // Objects only: 20261014120000 rewrites is_rr_admin to ask app.rr_admin_unlocked(), which
  // asks session_mfa_verified() itself, so a check on is_rr_admin's text would report B9
  // missing after the fence and re-run it, undoing the fence.
  "20261014100000": "select to_regprocedure('app.session_mfa_verified()') is not null",
  // Test farms stay out of Rapid Rise's totals (H5).
  "20261014110000":
    "select exists (select 1 from information_schema.columns where table_schema = 'public'" +
    " and table_name = 'farms' and column_name = 'is_test')" +
    " and pg_get_functiondef('public.ai_admin_month(date)'::regprocedure) like '%is_test%'",
  // Test accounts walled off from real ones; Rapid Rise never a test account.
  "20261014120000":
    "select to_regprocedure('app.rr_admin_unlocked()') is not null" +
    " and to_regprocedure('public.email_recipients_allowed(uuid,uuid,uuid,text[])') is not null" +
    " and exists (select 1 from pg_trigger where tgname = 'workshop_links_test_fence')" +
    " and pg_get_functiondef('app.is_rr_admin()'::regprocedure) like '%rr_admin_unlocked%'" +
    " and pg_get_functiondef('app.notify_rr_billing(uuid,text,jsonb)'::regprocedure) like '%is_test%'" +
    " and to_regclass('app.test_email_inboxes') is not null",
};

const url = readEnv("DATABASE_URL");
if (!url) {
  console.error("No DATABASE_URL in .env.local");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

const files = fs
  .readdirSync(path.join(ROOT, "supabase/migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort();

const pending = [];
for (const file of files) {
  const stamp = file.split("_")[0];
  const probe = PROBES[stamp];
  if (!probe) continue; // Older migrations: assumed applied, and their objects are in use.
  const { rows } = await client.query(probe);
  if (rows[0] && Object.values(rows[0])[0] === true) continue;
  pending.push(file);
}

console.log(`${files.length} migration files, ${Object.keys(PROBES).length} probed.`);
if (pending.length === 0) {
  console.log("Nothing pending. The database already has every probed object.");
  await client.end();
  process.exit(0);
}
console.log(`\nPENDING (${pending.length}):`);
for (const f of pending) console.log("  " + f);

if (!APPLY) {
  console.log("\nDry run. Pass --apply to run these, one transaction each.");
  await client.end();
  process.exit(0);
}

console.log("\nApplying:");
for (const file of pending) {
  const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations", file), "utf8");
  // Windows checks these out CRLF and some statements are sensitive to it.
  const clean = sql.replace(/\r\n/g, "\n");
  try {
    await client.query("begin");
    await client.query(clean);
    await client.query("commit");
    console.log(`  applied  ${file}`);
  } catch (err) {
    await client.query("rollback").catch(() => {});
    console.error(`  FAILED   ${file}`);
    console.error(`           ${err.message}`);
    await client.end();
    process.exit(1);
  }
}

console.log("\nVerifying every probe now answers true:");
let bad = 0;
for (const [stamp, probe] of Object.entries(PROBES)) {
  const { rows } = await client.query(probe);
  const ok = rows[0] && Object.values(rows[0])[0] === true;
  if (!ok) {
    bad += 1;
    console.log(`  MISSING  ${stamp}`);
  }
}
console.log(bad === 0 ? "  all present" : `  ${bad} still missing`);
await client.end();
process.exit(bad === 0 ? 0 : 1);
