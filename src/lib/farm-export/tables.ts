/**
 * What a business export reads: one list, used by the streamed JSON export
 * (`/api/farm/export`, B3) and by the complete export job with files (A4), so the two can never
 * disagree about what "your records" means.
 *
 * Every read goes through the REQUESTER's own session, so row-level security decides what
 * comes back, and is narrowed to the one business being exported. Money columns are granted
 * only through the `_visible` projections, so those tables are read through them. A table with
 * one column that is not granted is refused WHOLE when it is asked for everything, so its
 * columns are named here (`tables.test.ts`), and `costs.ts` adds what may be added. A table the
 * requester may not read at all is named as unavailable rather than silently left out.
 *
 * Never listed: staff chat (`chat_*`, private conversations are not the owner's to read
 * through an export), spoken-command audio and its jobs (temporary), the AI usage ledger and
 * request claims (system records), credentials and tokens.
 */

/** Every column of `machines` a farm user may read, less the QR capture token. */
export const MACHINE_COLUMNS =
  "id, farm_id, name, type, make, model, year, serial_no, reg_no, meter_type, status, " +
  "current_reading, current_reading_date, purchase_date, warranty_expiry_date, " +
  "warranty_expiry_hours, assigned_operator_id, location, notes, created_at, deleted_at, " +
  "cost_centre, department, primary_attachment_id, profile, fuel_tank_litres";

/** The people, as the team page shows them: no settings, consents or sign-in columns. */
const PEOPLE_COLUMNS = "id, farm_id, name, role, phone, email, language, active, created_at";

/** A contractor's quote or invoice to this business, as its page shows it. */
const DOCUMENT_COLUMNS =
  "id, farm_id, workshop_id, machine_id, work_request_id, quote_id, corrects_document_id, kind, status, number, subject, issue_date, due_date, " +
  "currency, subtotal_cents, discount_cents, vat_cents, total_cents, vat_rate_bps, amount_paid_cents, notes, terms, " +
  "accepted_at, accepted_by_name, declined_at, declined_reason, paid_at, sent_at, created_at";

/** `key`: the unique column paging ends on, for a table without an `id`. */
export type ExportTable = { name: string; source?: string; columns?: string; order?: string; farmColumn?: string; key?: string };

export const EXPORT_TABLES: readonly ExportTable[] = [
  { name: "farms", farmColumn: "id" },
  // Every other table names its people by an id: without this one nobody can say who that was (31 Dec 2026).
  { name: "users", columns: PEOPLE_COLUMNS, order: "name" },
  { name: "machines", columns: MACHINE_COLUMNS, order: "name" },
  // The business's own asset fields and their values (B5, 20261121100000); row security
  // leaves out "managers" fields for anyone else.
  { name: "asset_field_definitions", order: "sort_order" },
  { name: "asset_field_values" },
  { name: "meter_readings", order: "reading_date" },
  // Imports and what each row became (B5, 20261121110000): where readings came from.
  { name: "import_batches", order: "created_at" },
  { name: "import_rows", order: "row_no" },
  // Which manuals are searchable (B5, 20261121120000). Their page text is left out: it is read
  // from files the complete export already carries.
  { name: "manual_index", order: "indexed_at", key: "attachment_id" },
  { name: "service_plan_lines" },
  { name: "job_cards", source: "job_cards_visible", order: "created_at" },
  { name: "job_card_lines", source: "job_card_lines_visible" },
  { name: "faults", order: "created_at" },
  { name: "cost_entries", order: "occurred_on" },
  { name: "fuel_issues", source: "fuel_issues_visible", order: "date" },
  { name: "fuel_deliveries", source: "fuel_deliveries_visible", order: "date" },
  { name: "licences", order: "expiry_date" },
  { name: "work_requests", source: "work_requests_visible", order: "created_at" },
  { name: "budgets" },
  // The parts list holds the names and numbers of what is on the shelf; its usual price needs the cost permission.
  { name: "parts_catalogue", columns: "id, farm_id, part_no, description, supplier, category, created_by, created_at" },
  { name: "stock_items" },
  { name: "checklist_instances", order: "created_at" },
  // The questions and the answers: a filled-in checklist without them only says that it was filled in (31 Dec 2026).
  { name: "checklist_template_fields", order: "sort_order" },
  { name: "checklist_instance_values", order: "sort_order" },
  { name: "usage_logs", order: "occurred_on" },
  { name: "billing_invoices", order: "issued_on" },
  // Added 2026-11-05 (launch tracker "Farm export: finance tables and large farms"): the
  // finance and lease records, and the operational tables built since this list was made.
  // Finance rows come back only for a role that may read them (`can_view_farm_finance`);
  // a manager without that sees the tables named as unavailable rather than empty.
  { name: "finance_agreements", order: "created_at" },
  { name: "finance_instalments", order: "due_date" },
  { name: "asset_contracts", order: "created_at" },
  { name: "fuel_tanks" },
  { name: "fuel_dips", order: "created_at" },
  { name: "fuel_transfers", columns: "id, farm_id, from_tank_id, to_tank_id, date, litres, note, by_user, created_at, deleted_at", order: "created_at" },
  { name: "meter_replacements", order: "created_at" },
  { name: "asset_aliases" },
  { name: "watch_items", order: "created_at" },
  // Tasks and reminders on the calendar (20261228120000).
  { name: "calendar_tasks", order: "created_at" },
  { name: "stock_movements", source: "stock_movements_visible", order: "created_at" },
  { name: "service_kits" },
  { name: "service_kit_items", source: "service_kit_items_visible" },
  { name: "service_templates" },
  { name: "work_request_events", order: "created_at" },
  // What contractors quoted and billed this business: row security leaves out their drafts.
  { name: "partner_documents", columns: DOCUMENT_COLUMNS, order: "issue_date" },
  { name: "partner_document_lines", order: "sort_order" },
  { name: "record_flags", order: "created_at" },
  { name: "checklist_templates" },
  // No id column: its key is the (job card, service line) pair.
  { name: "job_card_service_lines", order: "service_plan_line_id", key: "job_card_id" },
  { name: "tyres", columns: "id, farm_id, brand, pattern, size, serial_no, status, purchase_date, supplier, new_tread_mm, notes, created_by, created_at, deleted_at" },
  { name: "tyre_fitments", order: "created_at" },
  { name: "tyre_checks", order: "created_at" },
  { name: "incidents", order: "created_at" },
  { name: "warranty_claims", order: "created_at" },
  { name: "fines", order: "created_at" },
  { name: "driver_credentials" },
  { name: "driving_sessions", order: "created_at" },
  { name: "driving_events", order: "occurred_at" },
  // Trips, their loads and money, planned routes and reported positions (B3). After a
  // downgrade these stay the business's to take away (decision 37); the reads are the
  // person's own, so trip money comes back only for an owner or manager.
  { name: "trips", order: "created_at" },
  { name: "trip_jobs", order: "created_at" },
  { name: "trip_income", key: "trip_id" },
  { name: "trip_expenses", order: "created_at" },
  { name: "trip_routes", key: "trip_id" },
  { name: "asset_positions", order: "recorded_at" },
  { name: "fuel_card_statements", order: "created_at" },
  { name: "fuel_card_transactions", order: "created_at" },
  { name: "user_farm_memberships" },
  { name: "attachments", order: "created_at" },
  // A4: support equipment's history, what the account was billed and stored, and the services
  // agreed with Rapid Rise (owner-only by row security; anyone else sees them unavailable or
  // empty). Storage measurements and charges are a business's records too (REPORT-A3, section 7).
  { name: "asset_profile_changes", order: "changed_at" },
  { name: "asset_classification_reviews", order: "requested_at" },
  { name: "billing_invoice_lines" },
  { name: "billing_payments" },
  { name: "billing_change_quotes", order: "created_at" },
  { name: "billing_account_credits" },
  { name: "storage_usage_snapshots", order: "measured_on", key: "measured_on" },
  { name: "storage_charges", order: "created_at" },
  { name: "done_for_you_quotes", order: "created_at" },
  { name: "service_orders", order: "offered_at" },
  { name: "service_work_entries", order: "worked_on" },
];

/**
 * Tables of a business that are not in its export, and why (31 Dec 2026). The checklists' answers and the names of the
 * parts were missing from it, and nothing said so: a table is now in the list above, in here, or `tables.test.ts` fails.
 */
export const LEFT_OUT: Readonly<Record<string, string>> = {
  ai_interactions: "ledger", ai_reservations: "ledger", ai_voice_sessions: "ledger", assistance_budgets: "ledger", routing_usage: "ledger",
  audit_log: "ledger", sync_log: "ledger", request_claims: "ledger", billing_asset_snapshots: "ledger", billing_payment_attempts: "ledger",
  billing_webhook_events: "ledger", document_emails: "ledger", edit_conflicts: "ledger", job_card_line_receipts: "ledger",
  member_qr_receipts: "ledger", notifications: "ledger", upload_intents: "ledger", report_schedule_runs: "ledger",
  farm_export_jobs: "the export itself", farm_export_job_files: "the export itself",
  farm_closure_requests: "ending the account", farm_closures: "ending the account", farm_ownership_transfers: "ending the account",
  farm_retention_holds: "ending the account", farm_retention_schedules: "ending the account",
  billing_subscriptions: "a setting: the invoices, payments and plan changes are in it",
  dashboard_layouts: "a setting", farm_ai_settings: "a setting", farm_feature_access: "a setting", farm_member_ai_limits: "a setting",
  report_schedules: "a setting", report_schedule_recipients: "a setting", storage_pool_settings: "a setting",
  user_permission_grants: "a setting", workshop_links: "a setting", driver_connections: "a setting",
  api_tokens: "a key", farm_ai_keys: "a key", driver_device_links: "a key", partner_invites: "a key",
  manual_pages: "read from a file that is in it", voice_captures: "read from a file that is in it",
  farm_nudges: "Rapid Rise's own", feedback_items: "Rapid Rise's own", referral_codes: "Rapid Rise's own", referral_credits: "Rapid Rise's own",
  support_tickets: "Rapid Rise's own", support_visits: "Rapid Rise's own",
  partner_clients: "a contractor's own", partner_document_revisions: "a contractor's own", partner_payments: "a contractor's own",
  partners: "a contractor's own", recurring_invoices: "a contractor's own",
};

/** Tables that must never be in a business export, whatever is added to the list above. */
export const NEVER_EXPORTED = /^(chat_|command_audio|assistant_command|ai_usage|request_claims|whatsapp_|push_subscriptions|billing_payment_methods)/;
