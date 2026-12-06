-- Deleting works again (6 December 2026).
--
-- Every "Delete" that the app does as `update ... set deleted_at = now(), deleted_by = me where
-- id = ...` was refused with "new row violates row-level security policy": a service line, a
-- licence, a budget, a checklist, a fine, an incident, a part, a partner, a report schedule and
-- more (16 tables tried on a populated test farm as its owner, all refused; the REST path the
-- app uses answered 403). Postgres checks an UPDATE's new row against the table's SELECT
-- policies whenever the UPDATE reads a column (here its WHERE id = ...), and those policies
-- hide deleted rows (`deleted_at is null`), so a row could never be updated into deleted. The
-- app showed an error flash and then cleared it from the address, which is why it went unseen;
-- the SQL suites soft-delete as the superuser and never met it.
--
-- The fix keeps deleted rows hidden. A BEFORE UPDATE OF deleted_at trigger stamps the moment of
-- deleting with the database's own transaction time (and the deleter, if not given), and one
-- more permissive SELECT policy lets a person see a row they are deleting IN THIS TRANSACTION
-- only (`deleted_at = now()`, `deleted_by` is them). In any later transaction now() has moved
-- on and the row is hidden as before. Every other policy still applies: who may update the row
-- at all (the UPDATE policies), the pay gate and the WhatsApp scope (restrictive policies).
--
-- Only the tables the app soft-deletes with a plain update are listed.

create or replace function app_soft_delete_stamp() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    new.deleted_at := now();
    new.deleted_by := coalesce(new.deleted_by, auth.uid());
  end if;
  return new;
end $$;
revoke all on function app_soft_delete_stamp() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'attachments', 'bank_lines', 'budgets', 'checklist_instance_values', 'checklist_instances',
    'checklist_template_fields', 'checklist_templates', 'driver_credentials', 'fines', 'incidents',
    'licences', 'partner_client_vehicles', 'partner_clients', 'partner_document_lines',
    'partner_documents', 'partner_expenses', 'partner_payments', 'partners', 'parts_catalogue',
    'purchase_order_lines', 'purchase_orders', 'recurring_expenses', 'recurring_invoice_lines',
    'recurring_invoices', 'report_schedule_recipients', 'report_schedules', 'service_kit_items',
    'service_kits', 'service_plan_lines', 'service_templates', 'stock_items', 'suppliers',
    'warranty_claims'
  ] loop
    execute format('drop trigger if exists soft_delete_stamp on public.%I', t);
    execute format('create trigger soft_delete_stamp before update of deleted_at on public.%I for each row execute function app_soft_delete_stamp()', t);
    execute format('drop policy if exists soft_delete_own on public.%I', t);
    execute format('create policy soft_delete_own on public.%I as permissive for select to authenticated using (deleted_at = now() and deleted_by = (select auth.uid()))', t);
  end loop;
end $$;
