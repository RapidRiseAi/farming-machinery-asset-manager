-- A quote, invoice or note is numbered when it is sent, not when it is drafted (9 December 2026).
--
-- Every built document took its number the moment its DRAFT was created (app.next_document_number,
-- called by the app before the insert). So a draft deleted, or a save that failed after the number
-- was taken, left a gap: the test partner has no INV-0002, burned by the September RLS bug while
-- creating a draft. A tax invoice's number should run without gaps, and most invoicing tools
-- number a document when it is issued. The founder chose that (9 Dec 2026).
--
-- Now, for documents BUILT in FLEETWISE (source 'built'; a received or uploaded document keeps the
-- number printed on it):
--   * a draft carries a placeholder, 'DRAFT-' and its own id, unique by construction, which the
--     screens show as "Draft";
--   * the step that takes it out of draft (sent, accepted, paid, written off: anything but draft
--     or cancelled) takes the next number IN THE SAME TRANSACTION, so a send that fails gives the
--     number back with everything else, and a draft deleted or cancelled never had one;
--   * a document inserted already issued gets its number at the insert.
-- A number the caller passes is kept, so an older build still running during a release, and the
-- SQL suites, behave exactly as before. Drafts that already hold a real number keep it.
--
-- The recurring-invoice run (0433) took a number before inserting its draft; it now leaves the
-- placeholder, and an auto-sending schedule's send numbers it. Its definition is edited in place
-- (pg_get_functiondef keeps its SET clauses, the South African clock among them).
--
-- The trigger sorts first among the document's BEFORE triggers ('aa'), so every later one, and
-- the row as written, already carries the real number.

create or replace function public.app_document_number_on_issue() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.source is distinct from 'built' then return new; end if;
  if tg_op = 'INSERT' then
    if new.status = 'draft' then
      if new.number is null or btrim(new.number) = '' then
        new.number := 'DRAFT-' || new.id::text;
      end if;
    elsif new.number is null or btrim(new.number) = '' or new.number like 'DRAFT-%' then
      new.number := app.next_document_number(new.workshop_id, new.kind::text);
    end if;
  elsif old.status = 'draft' and new.status not in ('draft', 'cancelled')
        and new.number like 'DRAFT-%' then
    new.number := app.next_document_number(new.workshop_id, new.kind::text);
  end if;
  return new;
end $$;
revoke execute on function public.app_document_number_on_issue() from public, anon, authenticated;
comment on function public.app_document_number_on_issue() is
  'Numbers a built document when it leaves draft, in the same transaction (20261209170000).';

drop trigger if exists partner_documents_aa_number_on_issue on public.partner_documents;
create trigger partner_documents_aa_number_on_issue
  before insert or update of status on public.partner_documents
  for each row execute function public.app_document_number_on_issue();

-- The recurring run leaves its draft unnumbered, and its notice names what the document now
-- carries: the real number once an auto-sending schedule has sent it, else the placeholder, which
-- the notice words as a draft (lib/notifications/format.ts).
do $$ declare definition text; begin
  definition := pg_get_functiondef('app.generate_recurring_invoices(uuid)'::regprocedure);
  if position('v_number := app.next_document_number(r.workshop_id, ''invoice'');' in definition) = 0
     or position('''document_id'', v_doc, ''number'', v_number,' in definition) = 0 then
    raise exception 'generate_recurring_invoices changed shape; edit this migration';
  end if;
  definition := replace(definition,
    'v_number := app.next_document_number(r.workshop_id, ''invoice'');',
    'v_number := null;  -- numbered when sent (20261209170000)');
  definition := replace(definition,
    '''document_id'', v_doc, ''number'', v_number,',
    '''document_id'', v_doc, ''number'', (select d.number from partner_documents d where d.id = v_doc),');
  execute definition;
end $$;
comment on function app.generate_recurring_invoices(uuid) is
  'Raises the due recurring invoices; drafts are numbered when sent (20261209170000).';
