-- One answer to "what is still owed" (29 December 2026, open request 48).
--
-- A debit note asks more on an invoice. The paid state (settle_partner_invoice), the statement's
-- ageing, the reminders and the app all count it; the Money page's debtors, the client's credit
-- limit and the cash flow forecast did not. So an invoice paid in full with a debit note open was
-- owed on the invoice's own page and owed by nobody on the Money page.
--
-- And an invoice is written off for what was still owed on it, not for what it once was. A part
-- paid one counted as a loss of its whole amount: the profit was short by what the customer did
-- pay, the journal credited debtors with money that had come in, and the VAT page named VAT to
-- claim back (s22) that the customer had paid.
--
-- The forecast's standing invoices also fall due on the client's own terms, as the invoices they
-- become now do (20261229110000).
--
-- The definitions are edited in place, as 20261209190000 did: pg_get_functiondef keeps the SET
-- clauses (the South African clock among them), and replacing a function keeps its grants. A body
-- first applied from a Windows checkout may hold carriage returns, so those are taken out first, and
-- one applied by hand may break its lines elsewhere: production's partner_debtors does (checked on
-- 31 December 2026), so what is looked for is found whatever space stands between its words.

-- The part of an invoice nobody paid: 1 when nothing was, 0.6 when 40% was. Above 1 when a debit
-- note was never paid either. The same sum as invoiceOwedCents (src/lib/partner-docs.ts).
create or replace function app.unpaid_share(p_document uuid) returns numeric
language sql stable security invoker set search_path = public, pg_temp as $$
  select case when d.total_cents <= 0 then 0 else
    greatest(0, d.total_cents - coalesce(d.amount_paid_cents, 0)
      + coalesce((select sum(case when n.kind = 'debit_note' then n.total_cents else -n.total_cents end)
                    from partner_documents n
                   where n.corrects_document_id = d.id and n.kind in ('debit_note', 'credit_note')
                     and n.deleted_at is null and n.status not in ('draft', 'void', 'cancelled')), 0)
    )::numeric / d.total_cents end
    from partner_documents d where d.id = p_document;
$$;
revoke execute on function app.unpaid_share(uuid) from public, anon;
grant execute on function app.unpaid_share(uuid) to authenticated, service_role;
comment on function app.unpaid_share(uuid) is
  'How much of an invoice is still unpaid, as a share of its total, its debit and credit notes counted (20261229120000).';

do $$
declare
  definition text;
  pattern text;
  edit record;
  owed_more constant text := '
         + coalesce((select sum(n.total_cents) from partner_documents n
                      where n.corrects_document_id = d.id and n.kind = ''debit_note''
                        and n.deleted_at is null and n.status not in (''draft'', ''void'', ''cancelled'')
                        and n.issue_date <= %s), 0)';
begin
  for edit in
    select * from (values
      -- What every client owes (the Money page), and one client against their credit limit.
      ('app.partner_debtors(uuid,date)'::regprocedure,
       'd.total_cents,' || chr(10) || '           coalesce(d.due_date, d.issue_date) as due,',
       'd.total_cents' || format(owed_more, 'p_as_at') || ' as total_cents,' || chr(10) || '           coalesce(d.due_date, d.issue_date) as due,'),
      ('app.partner_client_exposure(uuid,uuid,date)'::regprocedure,
       'select d.id,' || chr(10) || '           d.total_cents,',
       'select d.id,' || chr(10) || '           d.total_cents' || format(owed_more, 'p_as_at') || ' as total_cents,'),
      -- The forecast: what comes in, and when a standing invoice will.
      ('app.partner_cashflow_items(uuid,integer)'::regprocedure,
       'd.total_cents' || chr(10) || '        - coalesce((select sum(p.amount_cents)',
       'd.total_cents' || format(owed_more, 'e.today') || chr(10) || '        - coalesce((select sum(p.amount_cents)'),
      ('app.partner_cashflow_items(uuid,integer)'::regprocedure,
       '(ri.next_issue_date + w.invoice_terms_days) as due',
       '(ri.next_issue_date + coalesce(
        (select c.payment_terms_days from partner_clients c
          where c.workshop_id = ri.workshop_id and c.deleted_at is null
            and (c.id = ri.partner_client_id or c.farm_id = ri.farm_id)
          limit 1),
        w.invoice_terms_days, 30)) as due'),
      -- A statement: what came off the account when the invoice was written off.
      ('app.partner_statement(uuid,uuid,uuid,date,date)'::regprocedure,
       'greatest(0, s.total_cents' || chr(10) || '             - coalesce(s.amount_paid_cents, 0)',
       'greatest(0, s.total_cents
             + coalesce((select sum(n.total_cents) from partner_documents n
                          where n.corrects_document_id = s.id and n.kind = ''debit_note''
                            and n.deleted_at is null
                            and n.status not in (''draft'', ''void'', ''cancelled'')), 0)
             - coalesce(s.amount_paid_cents, 0)'),
      -- The books: a loss is the part that was never paid.
      ('app.partner_pl(uuid,date,date)'::regprocedure,
       'select d.status,', 'select d.id, d.status,'),
      ('app.partner_pl(uuid,date,date)'::regprocedure,
       '(select sum(net_cents) from sales where status = ''written_off'')',
       '(select sum(round(net_cents * app.unpaid_share(id))) from sales where status = ''written_off'')'),
      ('app.partner_vat_return(uuid,date,date)'::regprocedure,
       'select d.kind,', 'select d.id, d.kind,'),
      ('app.partner_vat_return(uuid,date,date)'::regprocedure,
       '(select sum(net_cents) from sales where status = ''written_off'')',
       '(select sum(round(net_cents * app.unpaid_share(id))) from sales where status = ''written_off'')'),
      ('app.partner_vat_return(uuid,date,date)'::regprocedure,
       '(select sum(vat_cents) from sales where status = ''written_off'')',
       '(select sum(round(vat_cents * app.unpaid_share(id))) from sales where status = ''written_off'')')
    ) as e(fn, was, becomes)
  loop
    -- (The long dash a nameless customer had there is a short one here since the sweep of the repository.)
    definition := replace(replace(pg_get_functiondef(edit.fn), chr(13), ''), chr(8212), '-');
    pattern := regexp_replace(regexp_replace(edit.was, '([][(){}.*+?^$|\\])', '\\\1', 'g'), '\s+', '\\s+', 'g');
    if (select count(*) from regexp_matches(definition, pattern, 'g')) <> 1 then
      raise exception '% changed shape; edit this migration: %', edit.fn, edit.was;
    end if;
    execute regexp_replace(definition, pattern, replace(edit.becomes, chr(13), ''));
  end loop;

  -- The journal's write-off pair, both legs of it, in the section between its comment and the payments.
  definition := replace(pg_get_functiondef('app.partner_journal(uuid,date,date)'::regprocedure), chr(13), '');
  if (length(definition) - length(replace(definition, 'from docs d where d.status = ''written_off'' and d.net_cents <> 0', '')))
       <> 2 * length('from docs d where d.status = ''written_off'' and d.net_cents <> 0') then
    raise exception 'partner_journal changed shape; edit this migration';
  end if;
  definition := replace(definition, 'from docs d where d.status = ''written_off'' and d.net_cents <> 0',
    'from (select w.id, w.number, w.issue_date, w.party, w.vat_rate_bps,
                   round(w.net_cents * app.unpaid_share(w.id))::bigint as net_cents
              from docs w where w.status = ''written_off'') d where d.net_cents <> 0');
  execute definition;
end $$;
