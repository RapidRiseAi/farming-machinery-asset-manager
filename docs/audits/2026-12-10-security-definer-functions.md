# Audit: database functions any signed-in person can call (10 December 2026)

Open since the 11 November pre-launch audit run was cut short (`docs/LAUNCH_CHECKLIST.md`, "Still
to audit before launch"). Read against PRODUCTION's catalogue, not the repository, so it is what
customers can actually call.

**Scope:** every function in schema `public` that is `SECURITY DEFINER` (runs with the owner's
rights, bypassing row security) and that the `authenticated` role may execute: **140**. None of
them can be executed by `anon` (signed-out visitors).

**Method:** each body was searched for a check on the CALLER (a Rapid Rise check, a membership
or role check on the business it acts on, or a restriction to the caller's own rows), and every
one without an obvious check was read in full, including the helpers it relies on. Functions that
take both a business and a record (a vehicle, a reading, a session, a conversation member) were
checked for tying that record to the same business.

**Result: no function lets a person reach a business or a record that is not theirs.** 16 are for
Rapid Rise only (with two-step, through `app.is_rr_admin` or `app.is_rr_support`), the rest check
membership or role on the business the function touches, or act only on the caller's own rows.
No change was needed.

**The trap found on the way:** `app.require_open_farm(farm, writing)` appears in 70 of these and
READS like an access check, but it is the payment gate only: for a caller with no access to the
business it returns TRUE and leaves membership to the function. 26 functions name no other
general helper; each was read and has its own check (`asset_profile_manager`,
`asset_field_writer`, `import_manager`, `trips_manager` or the trip's own driver, `chat_staff` and
`chat_lock`, `whatsapp_member`, or the caller's own job or proposal). `app.whatsapp_scope` is
not an access check either (it answers true for any call that is not from WhatsApp);
`apply_assistant_proposal` is safe because it reads only the caller's own proposal. From now on
`supabase/tests/definer_guard_sweep.sql` fails on a new callable definer function whose body names
none of the recognised checks.

## Each function and the checks in its body

| Function | Caller checks in its body |
|---|---|
| `admin_client(uuid)` | `is_rr_support` |
| `admin_customer_costs(date)` | `is_rr_admin` |
| `admin_people_signins()` | `is_rr_admin` |
| `admin_platform_people()` | `is_rr_admin` |
| `admin_security_people()` | `is_rr_admin` |
| `admin_set_user_active(uuid,uuid,boolean)` | `is_rr_admin`, own rows (auth.uid()) |
| `admin_system_health()` | `is_rr_admin` |
| `ai_admin_month(date)` | `is_rr_admin` |
| `ai_farm_usage(uuid)` | `is_farm_billing_admin`, `require_open_farm` |
| `ai_notice_ack(boolean)` | own rows (auth.uid()) |
| `ai_set_farm_limit(uuid,bigint)` | `is_rr_admin`, `is_farm_billing_admin`, `require_open_farm` |
| `ai_set_farm_switches(uuid,boolean,boolean,text)` | `is_farm_billing_admin`, `require_open_farm`, own rows (auth.uid()) |
| `ai_set_member_limit(uuid,uuid,bigint)` | `is_rr_admin`, `is_farm_billing_admin`, `require_open_farm` |
| `apply_assistant_proposal(uuid,text,uuid)` | `require_open_farm`, own rows (auth.uid()) |
| `asset_add_preview(uuid,integer,integer)` | `asset_profile_manager`, `require_open_farm` |
| `asset_capacity_summary(uuid)` | `asset_profile_manager`, `require_open_farm` |
| `asset_contract_delete(uuid)` | `can_view_farm_finance`, `require_open_farm`, own rows (auth.uid()) |
| `asset_contract_end(uuid,date)` | `can_view_farm_finance`, `require_open_farm` |
| `asset_contract_renew(uuid,date,bigint)` | `can_view_farm_finance`, `require_open_farm` |
| `asset_contract_save(uuid,uuid,jsonb)` | `can_view_farm_finance`, `require_open_farm` |
| `asset_conversion_preview(uuid,asset_profile)` | `asset_profile_manager`, `require_open_farm` |
| `asset_field_define(uuid,text,text,text,text[],boolean,text,text)` | `asset_field_writer`, `require_open_farm` |
| `asset_field_retire(uuid,boolean)` | `asset_field_writer`, `require_open_farm` |
| `asset_field_set(uuid,jsonb)` | `asset_field_writer`, `require_open_farm` |
| `asset_field_update(uuid,text,text,text[],boolean,text,text,integer)` | `asset_field_writer`, `require_open_farm` |
| `assistance_accept_whatsapp(uuid,boolean,text)` | `is_farm_billing_admin`, `require_open_farm`, own rows (auth.uid()) |
| `assistant_command_cancel(uuid)` | own rows (auth.uid()) |
| `assistant_command_claim(uuid,integer)` | `require_open_farm` |
| `assistant_command_retry(uuid)` | `require_open_farm`, own rows (auth.uid()) |
| `assistant_command_start(uuid,text)` | `has_farm_access`, `require_open_farm` |
| `chat_create(uuid,uuid,text,text,uuid[])` | `chat_staff`, `chat_can_read`, `require_open_farm`, own rows (auth.uid()) |
| `chat_edit(uuid,uuid,text,boolean)` | `chat_lock`, `require_open_farm` |
| `chat_list(uuid,integer)` | `chat_staff`, `chat_can_read`, `require_open_farm`, own rows (auth.uid()) |
| `chat_manage(uuid,text,uuid,text)` | `chat_staff`, `chat_lock`, `require_open_farm`, own rows (auth.uid()) |
| `chat_mark_read(uuid,bigint)` | `chat_can_read`, `require_open_farm`, own rows (auth.uid()) |
| `chat_people(uuid,text,integer)` | `chat_staff`, `require_open_farm` |
| `chat_prepare(uuid,uuid)` | `chat_lock`, `require_open_farm` |
| `chat_room(uuid)` | `chat_staff`, `chat_can_read`, `require_open_farm` |
| `chat_send(uuid,uuid,text)` | `chat_staff`, `chat_lock`, `require_open_farm` |
| `claim_request(uuid,text)` | own rows (auth.uid()) |
| `configure_driver_connection(uuid,text,text,text,uuid,boolean,text)` | `is_rr_admin` |
| `consume_assistant_turn()` | own rows (auth.uid()) |
| `convert_asset_profile(uuid,asset_profile,bigint)` | `asset_profile_manager`, `require_open_farm` |
| `correct_meter_reading(uuid,uuid,uuid,text)` | `has_farm_access`, `effective_farm_role`, `require_open_farm`, own rows (auth.uid()) |
| `decide_asset_classification_review(uuid,text,text)` | `is_rr_admin`, own rows (auth.uid()) |
| `decide_feedback(uuid,text,text)` | `is_rr_admin`, own rows (auth.uid()) |
| `driving_people(uuid)` | `effective_farm_role`, `driver_member`, `require_open_farm`, own rows (auth.uid()) |
| `driving_vehicles(uuid)` | `driver_member`, `require_open_farm` |
| `equipment_migration_preview(uuid)` | `is_farm_billing_admin`, `require_open_farm` |
| `equipment_profile_candidates(uuid)` | `is_rr_admin`, `asset_profile_manager`, `require_open_farm` |
| `erase_personal_data(uuid,text)` | `assert_can_manage_person`, own rows (auth.uid()) |
| `export_personal_data(uuid)` | `assert_can_manage_person` |
| `farm_billing_gate(uuid)` | `has_farm_access` |
| `farm_book_values(uuid,date)` | `is_rr_admin`, `has_permission`, `is_farm_side`, `require_open_farm` |
| `farm_lifecycle(uuid)` | `is_rr_admin`, `has_farm_access`, `is_farm_billing_admin` |
| `farm_vehicle_allowance(uuid)` | `has_farm_access` |
| `finance_clear_payment(uuid)` | `can_view_farm_finance`, `require_open_farm` |
| `finance_delete_agreement(uuid)` | `can_view_farm_finance`, `require_open_farm`, own rows (auth.uid()) |
| `finance_record_payment(uuid,bigint,date,text)` | `can_view_farm_finance`, `require_open_farm` |
| `finance_regenerate_schedule(uuid)` | `can_view_farm_finance`, `require_open_farm` |
| `finance_save_agreement(uuid,uuid,jsonb,date)` | `can_view_farm_finance`, `require_open_farm` |
| `finance_settle_agreement(uuid,date,bigint)` | `can_view_farm_finance`, `require_open_farm` |
| `finance_update_instalment(uuid,date,bigint)` | `can_view_farm_finance`, `require_open_farm` |
| `finish_request(uuid,text)` | own rows (auth.uid()) |
| `fuel_tank_balances(uuid)` | `has_farm_access`, `partner_scope`, `require_open_farm` |
| `has_asset_entitlement(uuid,text)` | `has_farm_access` |
| `has_entitlement(uuid,text)` | `app.has_entitlement` (checks `has_farm_access`) |
| `import_batch_cancel(uuid)` | `import_manager`, `require_open_farm`, own rows (auth.uid()) |
| `import_batch_confirm(uuid)` | `import_manager`, `require_open_farm`, own rows (auth.uid()) |
| `import_batch_open(uuid,text,text,text,text)` | `import_manager`, `require_open_farm` |
| `import_row_decide(uuid,text,uuid,date,numeric)` | `import_manager`, `require_open_farm` |
| `import_rows_bulk(uuid,text)` | `import_manager`, `require_open_farm`, own rows (auth.uid()) |
| `import_rows_stage(uuid,jsonb)` | `import_manager`, `require_open_farm` |
| `link_driver_device(uuid,text,uuid,uuid)` | `is_rr_admin`, `driver_member` |
| `log_admin_farm_access(uuid,text)` | `is_rr_admin` |
| `log_admin_partner_view(uuid)` | `is_rr_admin` |
| `machine_financials(uuid)` | `has_permission`, `is_farm_side`, `require_open_farm` |
| `manual_index_remove(uuid)` | `has_farm_access`, `effective_farm_role`, `require_open_farm` |
| `manual_questions_available(uuid)` | `has_farm_access`, `require_open_farm` |
| `my_farm_support_visits(uuid)` | `is_rr_support`, `effective_farm_role` |
| `my_help_request(uuid)` | `support_customer_can_see`, own rows (auth.uid()) |
| `my_help_requests(uuid)` | `effective_farm_role`, own rows (auth.uid()) |
| `my_referral_link(uuid)` | `effective_farm_role`, own rows (auth.uid()) |
| `next_document_number(uuid,text)` | `is_rr_admin`, `user_workshop_id` |
| `open_help_request(text,text,jsonb,uuid,text)` | `effective_farm_role`, own rows (auth.uid()) |
| `partner_ask_more_time(uuid)` | `user_workshop_id`, `current_app_role`, `require_open_farm` |
| `rate_limit_take(text,integer,integer)` | own rows (auth.uid()) |
| `record_driving_event(uuid,uuid,uuid,text,timestamp with time zone,text,text,double precision,double precision,uuid)` | `effective_farm_role`, `driver_member`, `require_open_farm` |
| `record_manual_driving_event(uuid,uuid,uuid,uuid,text,uuid,timestamp with time zone,text,text,numeric,text,text[],double precision,double precision,integer)` | `effective_farm_role`, `driver_member`, `require_open_farm`, own rows (auth.uid()) |
| `record_member_qr(uuid,text,jsonb,uuid)` | `driver_member`, own rows (auth.uid()) |
| `release_request(uuid)` | own rows (auth.uid()) |
| `remove_job_card_line(uuid,uuid,timestamp with time zone)` | `job_card_worker`, `require_open_farm`, own rows (auth.uid()) |
| `reply_to_help_request(uuid,text)` | `support_customer_can_see`, own rows (auth.uid()) |
| `request_asset_classification_review(uuid,text)` | `asset_profile_manager`, `require_open_farm` |
| `resolve_member_qr(uuid)` | `driver_member` |
| `revise_document(uuid,text,jsonb,jsonb)` | `is_rr_admin`, `user_workshop_id` |
| `run_recurring_expense(uuid)` | `is_rr_admin`, `user_workshop_id` |
| `run_recurring_invoice(uuid)` | `is_rr_admin`, `user_workshop_id` |
| `run_report_schedule(uuid)` | `is_rr_admin`, `effective_farm_role`, `require_open_farm` |
| `send_announcement(text,text,text,text)` | `is_rr_admin` |
| `send_feedback(text,text,text,text,text,uuid,text)` | `has_farm_access`, own rows (auth.uid()) |
| `service_plan_refresh(uuid)` | `has_farm_access`, `effective_farm_role`, `require_open_farm` |
| `set_company_type(uuid,text)` | `effective_farm_role`, `require_open_farm` |
| `set_machine_depreciation(uuid,depreciation_method,integer,integer,bigint,date)` | `has_farm_access`, `current_app_role`, `require_open_farm` |
| `set_notification_prefs(boolean,boolean,integer,integer,boolean)` | own rows (auth.uid()) |
| `storage_note_full(uuid)` | `has_farm_access`, `require_open_farm` |
| `storage_pool_status(uuid)` | `has_farm_access`, `is_farm_billing_admin` |
| `storage_set_auto(uuid,boolean,bigint,text)` | `has_farm_access`, `is_farm_billing_admin`, `require_open_farm`, own rows (auth.uid()) |
| `support_add_note(uuid,text,text)` | `is_rr_support` |
| `support_assign(uuid,uuid)` | `is_rr_support` |
| `support_badge()` | `is_rr_support` |
| `support_contact()` | none needed: Rapid Rise's own support address and hours, to anyone signed in |
| `support_holiday_remove(date)` | `is_rr_admin` |
| `support_holiday_set(date,text)` | `is_rr_admin` |
| `support_mark_emailed(uuid,text)` | `is_rr_support` |
| `support_open_for_customer(uuid,uuid,text,text,text,text)` | `is_rr_support` |
| `support_overview(boolean)` | `is_rr_support` |
| `support_queue(text,text,text,boolean,uuid)` | `is_rr_support`, own rows (auth.uid()) |
| `support_reply(uuid,text,text)` | `is_rr_support` |
| `support_set_status(uuid,text,text)` | `is_rr_support` |
| `support_staff()` | `is_rr_support` |
| `support_ticket(uuid)` | `is_rr_support` |
| `support_update_settings(text,text,text,time without time zone,time without time zone,time without time zone,time without time zone,text)` | `is_rr_admin`, own rows (auth.uid()) |
| `support_visit_end(uuid)` | `is_rr_support`, own rows (auth.uid()) |
| `support_visit_mode(uuid)` | `is_rr_support`, own rows (auth.uid()) |
| `support_visit_start(uuid,text,uuid,text)` | `is_rr_support`, own rows (auth.uid()) |
| `trip_finish(uuid,numeric)` | `trips_manager`, `require_open_farm` |
| `trip_job_deliver(uuid,text,text,text,text,text,double precision,double precision)` | `trips_manager`, `require_open_farm` |
| `trip_start(uuid,numeric)` | `trips_manager`, `require_open_farm` |
| `update_document_layout(jsonb)` | `user_workshop_id` |
| `update_farm_billing(uuid,text,text,text,text,text)` | `is_rr_admin`, own rows (auth.uid()) |
| `update_farm_settings(uuid,jsonb)` | `is_rr_admin`, `require_open_farm`, own rows (auth.uid()) |
| `upload_begin(uuid,uuid,text,uuid,text,text,text,bigint,uuid,text,integer)` | `is_rr_admin`, `has_farm_access`, `user_workshop_id`, `require_open_farm`, own rows (auth.uid()) |
| `upload_commit(uuid,text,uuid)` | `is_rr_admin`, `has_farm_access`, `user_workshop_id`, `can_view_farm_finance`, `chat_lock`, `require_open_farm` |
| `whatsapp_begin_link(uuid,text,text,boolean,boolean)` | `whatsapp_member`, `require_open_farm`, own rows (auth.uid()) |
| `whatsapp_finish_link(uuid)` | `whatsapp_member`, `require_open_farm`, own rows (auth.uid()) |
| `whatsapp_link_status()` | own rows (auth.uid()) |
| `whatsapp_manage_link(text)` | `whatsapp_member`, own rows (auth.uid()) |
| `whatsapp_upload_link_open(text)` | `effective_farm_role`, `require_open_farm` |
| `write_off_document(uuid,text)` | `is_rr_admin`, `user_workshop_id` |
