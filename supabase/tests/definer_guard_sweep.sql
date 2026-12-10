-- Every function a signed-in person can call that runs with its owner's rights checks the CALLER
-- (10 December 2026, docs/audits/2026-12-10-security-definer-functions.md). Catalogue only, no
-- fixtures, so it is the same on PGlite and on CI's shared database.
--
-- A SECURITY DEFINER function bypasses row security, so its own body is the only thing between a
-- signed-in person and another business's records. The audit read all 140 on production and found
-- each one checks: Rapid Rise only, a membership or role check on the business it acts on, or the
-- caller's own rows. This sweep keeps it that way: a NEW one whose body names none of the
-- recognised checks fails here until it gets one, or a reason in the list below.
--
-- `app.require_open_farm` does NOT count: it is the payment gate and answers true for a caller
-- with no access at all. Neither does `app.whatsapp_scope` (true for any call not from WhatsApp).
\set ON_ERROR_STOP on
set client_min_messages to warning;

do $$
declare
  v_checks text := '(is_rr_admin|is_rr_support|session_is_rapid_rise|has_farm_access|accessible_farm_ids'
    || '|effective_farm_role|is_farm_billing_admin|has_permission|user_workshop_id|partner_scope'
    || '|current_app_role|is_farm_side|job_card_worker|can_view_farm_finance|own_job_card'
    || '|partner_doc_visible|driver_member|chat_staff|chat_lock|chat_can_read|asset_profile_manager'
    || '|asset_field_writer|import_manager|trips_manager|trips_office|whatsapp_member'
    || '|assert_can_manage_person|support_customer_can_see|auth\.uid\(\))';
  -- Callable with no check, on purpose. Name, then why.
  v_allowed text[] := array[
    'support_contact',  -- Rapid Rise's own support address and hours, for anyone signed in
    'has_entitlement'   -- a wrapper: app.has_entitlement checks has_farm_access first
  ];
  v_bad text;
  v_count integer;
begin
  select count(*) into v_count
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and p.prokind = 'f'
     and has_function_privilege('authenticated', p.oid, 'execute');
  if v_count < 100 then
    raise exception 'DEFINER SWEEP FAIL: found only % callable definer functions; the sweep is not looking where they are', v_count;
  end if;

  select string_agg(p.oid::regprocedure::text, ', ' order by p.proname) into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and p.prokind = 'f'
     and left(p.proname, 1) <> '_'
     and has_function_privilege('authenticated', p.oid, 'execute')
     and not (p.proname = any (v_allowed))
     and p.prosrc !~ v_checks;
  if v_bad is not null then
    raise exception 'DEFINER SWEEP FAIL: these run with their owner''s rights, any signed-in person may call them, and their body checks nobody: %. Add a membership or Rapid Rise check (require_open_farm is only the payment gate), or a reason in v_allowed.', v_bad;
  end if;
end $$;

\echo 'definer_guard_sweep: PASS'
