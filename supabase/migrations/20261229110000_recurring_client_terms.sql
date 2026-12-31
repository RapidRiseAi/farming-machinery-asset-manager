-- A repeat invoice is due on the client's own terms (29 December 2026, open request 48).
--
-- An invoice made by hand counts the days the partner filed for that client before the partner's
-- usual ones (termsDaysFor, src/app/(app)/documents/actions.ts). One raised by a schedule always
-- took the usual ones, so a client on 60 days was asked for the monthly invoice after 30, and stood
-- as late on their account and in the reminders for the 30 days after it. Read as the app reads it:
-- the client the schedule names, or the client record that points at the schedule's farm.
--
-- The run's definition is edited in place, as 20261209190000 did: pg_get_functiondef keeps its SET
-- clauses (the South African clock among them), and replacing a function keeps its grants.

do $$ declare definition text; begin
  definition := pg_get_functiondef('app.generate_recurring_invoices(uuid)'::regprocedure);
  if position('v_terms  := coalesce(r.invoice_terms_days, 30);' in definition) = 0 then
    raise exception 'generate_recurring_invoices changed shape; edit this migration';
  end if;
  definition := replace(definition,
    'v_terms  := coalesce(r.invoice_terms_days, 30);',
    'v_terms  := coalesce(
      (select c.payment_terms_days from partner_clients c
        where c.workshop_id = r.workshop_id and c.deleted_at is null
          and (c.id = r.partner_client_id or c.farm_id = r.farm_id)
        limit 1),
      r.invoice_terms_days, 30);');
  execute definition;
end $$;
comment on function app.generate_recurring_invoices(uuid) is
  'Raises the due recurring invoices; drafts are numbered when sent (20261209170000); each names the schedule''s client vehicle (20261209190000) and is due on that client''s own terms (20261229110000).';
