-- An invoice settled by payments and credit notes is Paid (9 December 2026).
--
-- The payment rollup (0423) set an invoice's status from its payments alone, and ran only when a
-- payment changed. So an invoice part-paid and credited for the rest stayed "Part paid" for ever:
-- it sat in the partner's waiting lists and the debtors though nothing was owed, while its own
-- page (invoiceOwedCents) and the reminders (20261209150000) already said R0,00. Found while
-- making those agree, on the test partner's books.
--
-- Now one function decides an invoice's status from everything that settles it:
--   owed = total + issued debit notes - payments - issued credit notes   (as app.partner_ageing)
--   * owed <= 0 (and there was something to settle): Paid, stamped paid_at;
--   * something paid: Part paid;  nothing paid: Sent (a credit note alone is not a payment).
-- Unchanged from 0423: a draft, cancelled or void invoice keeps its status; a written-off one
-- stays written off unless settled in full; a refund larger than what was paid is refused.
-- It runs when a payment changes (as before) AND when a credit or debit note against the
-- invoice is issued, voided, changed in total or removed. Existing invoices with notes are
-- settled once at the end (only invoices whose status actually changes are written).
-- "Issued" for a note: anything but draft, void or cancelled, the rule every reader uses.

create or replace function app.settle_partner_invoice(p_doc uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_paid bigint; v_credited bigint; v_debited bigint;
begin
  if p_doc is null then return; end if;
  select coalesce(sum(amount_cents), 0) into v_paid
    from partner_payments where document_id = p_doc and deleted_at is null;
  select coalesce(sum(total_cents) filter (where kind = 'credit_note'), 0),
         coalesce(sum(total_cents) filter (where kind = 'debit_note'), 0)
    into v_credited, v_debited
    from partner_documents
   where corrects_document_id = p_doc and deleted_at is null
     and status not in ('draft', 'void', 'cancelled');

  update partner_documents d
     set amount_paid_cents = v_paid,
         status = case
           when d.kind <> 'invoice' or d.status in ('cancelled', 'draft', 'void') then d.status
           when d.status = 'written_off' and v_paid + v_credited < d.total_cents + v_debited then d.status
           when v_paid + v_credited >= d.total_cents + v_debited and d.total_cents + v_debited > 0 then 'paid'
           when v_paid > 0 then 'part_paid'
           else 'sent'
         end,
         paid_at = case
           when d.kind = 'invoice' and d.status not in ('cancelled', 'draft', 'void')
            and v_paid + v_credited >= d.total_cents + v_debited and d.total_cents + v_debited > 0
             then coalesce(d.paid_at, now())
           else null
         end,
         updated_at = now()
   where d.id = p_doc
     -- Only write when something changes: a no-op write would still audit and re-fire triggers.
     and (d.amount_paid_cents is distinct from v_paid
          or d.status is distinct from (case
               when d.kind <> 'invoice' or d.status in ('cancelled', 'draft', 'void') then d.status
               when d.status = 'written_off' and v_paid + v_credited < d.total_cents + v_debited then d.status
               when v_paid + v_credited >= d.total_cents + v_debited and d.total_cents + v_debited > 0 then 'paid'::partner_doc_status
               when v_paid > 0 then 'part_paid'::partner_doc_status
               else 'sent'::partner_doc_status
             end));
end $$;
revoke execute on function app.settle_partner_invoice(uuid) from public, anon, authenticated;
comment on function app.settle_partner_invoice(uuid) is
  'An invoice''s amount paid and status from its payments AND its issued credit and debit notes (20261209180000).';

-- Payments: the refund check stays here; the status is the settle function's.
create or replace function app_partner_payment_rollup() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_doc  uuid := coalesce(new.document_id, old.document_id);
  v_paid bigint;
begin
  select coalesce(sum(amount_cents), 0) into v_paid
    from partner_payments where document_id = v_doc and deleted_at is null;

  if v_paid < 0 then
    raise exception 'That refund is more than has ever been paid on this invoice.'
      using errcode = '23514';
  end if;

  perform app.settle_partner_invoice(v_doc);
  return null;
end $$;

-- Notes: issuing, voiding, re-totalling or removing one settles the invoice it corrects.
create or replace function public.app_note_settles_invoice() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if old.kind in ('credit_note', 'debit_note') then perform app.settle_partner_invoice(old.corrects_document_id); end if;
    return null;
  end if;
  if new.kind not in ('credit_note', 'debit_note') then return null; end if;
  perform app.settle_partner_invoice(new.corrects_document_id);
  if tg_op = 'UPDATE' and old.corrects_document_id is distinct from new.corrects_document_id then
    perform app.settle_partner_invoice(old.corrects_document_id);
  end if;
  return null;
end $$;
revoke execute on function public.app_note_settles_invoice() from public, anon, authenticated;

drop trigger if exists partner_documents_zz_note_settles_invoice on public.partner_documents;
create trigger partner_documents_zz_note_settles_invoice
  after insert or update of status, total_cents, deleted_at, corrects_document_id or delete
  on public.partner_documents
  for each row execute function public.app_note_settles_invoice();

-- Settle every invoice that already has a note against it.
do $$ declare r record; begin
  for r in select distinct n.corrects_document_id as id
             from partner_documents n
            where n.kind in ('credit_note', 'debit_note') and n.corrects_document_id is not null
  loop
    perform app.settle_partner_invoice(r.id);
  end loop;
end $$;
