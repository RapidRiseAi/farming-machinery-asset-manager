-- An invoice settled by a credit note is not chased (9 December 2026).
--
-- The reminder job (app.enqueue_document_reminders, 0423) worked out what is owed on an invoice
-- as its total less what was paid. Credit notes and debit notes were left out, so an invoice
-- part-paid and credited for the rest was still chased every week as overdue, for the full
-- unpaid amount, to the farm and to the partner. Found while making an invoice's row and its
-- page say what is owed on it now (invoiceOwedCents): De Hoek's INV-0004, R6 210,00, R3 000,00
-- paid, CN-0001 R747,50, owes R2 462,50, not R3 210,00.
--
-- Now: total, plus issued debit notes, less payments and issued credit notes (a draft, void or
-- cancelled note does not count), the same sum app.partner_ageing ages. Nothing else changes.
-- The function keeps the South African clock 20261208120000 gave it (a replace drops SET
-- clauses it does not restate; fuel_tank_costing.sql checks it).

create or replace function app.enqueue_document_reminders() returns void
language plpgsql security definer set search_path = public, pg_temp set timezone = 'Africa/Johannesburg' as $$
declare
  r record; v_template text; v_deliver_after timestamptz; v_owed bigint;
begin
  for r in
    select d.id, d.farm_id, d.workshop_id, d.kind, d.status, d.number, d.due_date,
           d.total_cents, d.amount_paid_cents, d.bill_to_name,
           w.name as workshop_name, f.settings
      from partner_documents d
      join workshops w on w.id = d.workshop_id
      left join farms f on f.id = d.farm_id
     where d.deleted_at is null
       and d.status in ('sent', 'part_paid')
       and d.due_date is not null
       and (d.farm_id is null or (f.deleted_at is null and f.status in ('trial', 'active')))
  loop
    if r.kind = 'quote' then
      continue when r.due_date > current_date + 3 or r.due_date < current_date;
      v_template := 'quote_expiring';
    elsif r.kind = 'invoice' then
      -- What is owed on it now (20261209150000): its debit notes added, payments and credit
      -- notes taken off, the same sum app.partner_ageing ages. An invoice settled by a payment
      -- and a credit note is not chased, and the amount said is what is really owed.
      v_owed := greatest(coalesce(r.total_cents, 0) - coalesce(r.amount_paid_cents, 0)
        + coalesce((select sum(n.total_cents) from partner_documents n
                     where n.corrects_document_id = r.id and n.kind = 'debit_note'
                       and n.deleted_at is null and n.status not in ('draft', 'void', 'cancelled')), 0)
        - coalesce((select sum(n.total_cents) from partner_documents n
                     where n.corrects_document_id = r.id and n.kind = 'credit_note'
                       and n.deleted_at is null and n.status not in ('draft', 'void', 'cancelled')), 0), 0);
      continue when v_owed <= 0;
      if r.due_date < current_date then
        v_template := 'invoice_overdue';
      elsif r.due_date <= current_date + 3 then
        v_template := 'invoice_due_soon';
      else
        continue;
      end if;
    else
      continue;
    end if;

    if exists (
      select 1 from notifications n
       where n.template in (v_template, v_template || '_partner')
         and n.payload->>'document_id' = r.id::text
         and n.created_at > now() - interval '7 days'
    ) then
      continue;
    end if;

    v_deliver_after := app.quiet_deliver_after(coalesce(r.settings, '{}'::jsonb));

    if r.farm_id is not null then
      perform app.notify_farm(r.farm_id, v_template, jsonb_build_object(
        'document_id', r.id, 'number', r.number, 'kind', r.kind,
        'due_date', r.due_date, 'amount', coalesce(v_owed, r.total_cents),
        'workshop', r.workshop_name
      ), v_deliver_after);
    end if;

    if v_template in ('invoice_overdue', 'quote_expiring') then
      perform app.notify_workshop(r.workshop_id, r.farm_id, v_template || '_partner', jsonb_build_object(
        'document_id', r.id, 'number', r.number, 'kind', r.kind,
        'due_date', r.due_date, 'amount', coalesce(v_owed, r.total_cents),
        'customer', r.bill_to_name
      ), v_deliver_after);
    end if;
  end loop;
end $$;

revoke execute on function app.enqueue_document_reminders() from public, anon, authenticated;
grant  execute on function app.enqueue_document_reminders() to service_role;
comment on function app.enqueue_document_reminders() is
  'Due-soon and overdue invoice reminders and expiring quotes; owed = total + debit notes - paid - credit notes (20261209150000).';
