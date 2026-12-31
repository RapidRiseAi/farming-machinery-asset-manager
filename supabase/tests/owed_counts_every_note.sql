-- What is still owed is one figure on every screen, and a loss is only the part nobody paid
-- (20261229120000). Prefix 4d.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into public.farms(id,name,plan,status) values ('4d500000-0000-4000-8000-000000000001','4D farm','professional','active');
insert into public.workshops(id,name,invoice_terms_days) values ('4d200000-0000-4000-8000-000000000001','4D partner',14);
insert into public.workshop_links(farm_id,workshop_id,status,see_all_vehicles) values
 ('4d500000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001','active',true);
insert into public.partner_clients(id,workshop_id,name,farm_id,credit_limit_cents,payment_terms_days) values
 ('4d300000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001','4D client','4d500000-0000-4000-8000-000000000001',100000,45);

-- A: R1 000 paid in full, then a debit note of R200. B: R1 150 of which R460 was paid. C: R1 000 and a debit note of R500, nothing paid.
insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,number,corrects_document_id,issue_date,due_date,vat_rate_bps,bill_to_name) values
 ('4d600000-0000-4000-8000-00000000000a','4d500000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001','invoice','draft','built','4D-A',null,current_date-20,current_date-10,0,'4D farm'),
 ('4d600000-0000-4000-8000-00000000000b','4d500000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001','invoice','draft','built','4D-B',null,current_date-20,current_date-10,1500,'4D farm'),
 ('4d600000-0000-4000-8000-00000000000c','4d500000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001','invoice','draft','built','4D-C',null,current_date-20,current_date-10,0,'4D farm');
insert into public.partner_document_lines(farm_id,document_id,sort_order,kind,description,qty,unit_price_cents)
select '4d500000-0000-4000-8000-000000000001', id, 1, 'labour', '4D work', 1, 100000 from public.partner_documents where workshop_id = '4d200000-0000-4000-8000-000000000001';
update public.partner_documents set status='sent', sent_at=now() where workshop_id = '4d200000-0000-4000-8000-000000000001';
insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,number,corrects_document_id,issue_date,vat_rate_bps,bill_to_name) values
 ('4d600000-0000-4000-8000-0000000000da','4d500000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001','debit_note','draft','built','4D-DA','4d600000-0000-4000-8000-00000000000a',current_date-5,0,'4D farm'),
 ('4d600000-0000-4000-8000-0000000000dc','4d500000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001','debit_note','draft','built','4D-DC','4d600000-0000-4000-8000-00000000000c',current_date-5,0,'4D farm');
insert into public.partner_document_lines(farm_id,document_id,sort_order,kind,description,qty,unit_price_cents) values
 ('4d500000-0000-4000-8000-000000000001','4d600000-0000-4000-8000-0000000000da',1,'labour','4D extra',1,20000),
 ('4d500000-0000-4000-8000-000000000001','4d600000-0000-4000-8000-0000000000dc',1,'labour','4D extra',1,50000);
update public.partner_documents set status='sent', sent_at=now() where id in ('4d600000-0000-4000-8000-0000000000da','4d600000-0000-4000-8000-0000000000dc');
insert into public.partner_payments(farm_id,document_id,amount_cents,paid_on,method) values
 ('4d500000-0000-4000-8000-000000000001','4d600000-0000-4000-8000-00000000000a',100000,current_date-8,'eft'),
 ('4d500000-0000-4000-8000-000000000001','4d600000-0000-4000-8000-00000000000b',46000,current_date-8,'eft');
update public.partner_documents set status='written_off', written_off_at=now(), written_off_reason='4D gone'
 where id in ('4d600000-0000-4000-8000-00000000000b','4d600000-0000-4000-8000-00000000000c');

insert into public.recurring_invoices(id,workshop_id,partner_client_id,name,cadence,next_issue_date,vat_rate_bps) values
 ('4d900000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001','4d300000-0000-4000-8000-000000000001','4D monthly','monthly',current_date+1,0);
insert into public.recurring_invoice_lines(recurring_id,workshop_id,sort_order,kind,description,qty,unit_price_cents) values
 ('4d900000-0000-4000-8000-000000000001','4d200000-0000-4000-8000-000000000001',0,'other','4D service',1,50000);

-- Only A's debit note is still owed, and every screen says so.
do $$ declare w constant uuid := '4d200000-0000-4000-8000-000000000001'; v_got text; begin
  select 'statement ' || (select total_cents from app.partner_ageing(w, '4d500000-0000-4000-8000-000000000001', null))
      || ', debtors ' || (select sum(total_cents) from app.partner_debtors(w))
      || ', limit ' || (select outstanding_cents from app.partner_client_exposure(w, '4d300000-0000-4000-8000-000000000001'))
      || ', forecast ' || (select sum(amount_cents) from app.partner_cashflow_items(w, 90) where source = 'invoice')
      || ', balance ' || (select sum(debit_cents - credit_cents) from app.partner_statement(w, '4d500000-0000-4000-8000-000000000001', null, current_date-30, current_date))
    into v_got;
  if v_got is distinct from 'statement 20000, debtors 20000, limit 20000, forecast 20000, balance 20000' then
    raise exception '4D FAIL: what is owed differs by screen: %', v_got;
  end if;
  select string_agg((expected_date - current_date)::text, ',') into v_got from app.partner_cashflow_items(w, 90) where source = 'recurring';
  if v_got is distinct from '46' then
    raise exception '4D FAIL: a standing invoice of a client on 45 days is forecast % days ahead, not 46', v_got;
  end if;
end $$;

-- Lost: B less what was paid on it (60% of R1 000 ex VAT, R90 of its R150 VAT), and all of C with its debit note.
do $$ declare w constant uuid := '4d200000-0000-4000-8000-000000000001'; p record; v record; j record; begin
  select * into p from app.partner_pl(w, current_date-30, current_date);
  select * into v from app.partner_vat_return(w, current_date-30, current_date);
  select coalesce(sum(debit_cents - credit_cents) filter (where account_key = 'badDebt'), 0) as lost,
         coalesce(sum(debit_cents - credit_cents), 0) as off_balance into j from app.partner_journal(w, current_date-30, current_date);
  if p.revenue_ex_cents <> 370000 or p.bad_debt_ex_cents <> 210000 or p.profit_cents <> 160000 then
    raise exception '4D FAIL: revenue %, lost %, profit % (expected 370000, 210000, 160000)', p.revenue_ex_cents, p.bad_debt_ex_cents, p.profit_cents;
  end if;
  if v.written_off_ex_cents <> 210000 or v.written_off_vat_cents <> 9000 or v.output_vat_cents <> 15000 then
    raise exception '4D FAIL: VAT page says lost %, its VAT %, charged % (expected 210000, 9000, 15000)', v.written_off_ex_cents, v.written_off_vat_cents, v.output_vat_cents;
  end if;
  if j.lost <> p.bad_debt_ex_cents or j.off_balance <> 0 then
    raise exception '4D FAIL: the journal loses % against % on the Money page, and is % off balance', j.lost, p.bad_debt_ex_cents, j.off_balance;
  end if;
end $$;

-- Replacing the definitions kept their clocks and their grants.
do $$ declare v_bad text; begin
  select string_agg(p.proname, ', ') into v_bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'app' and p.proname in ('partner_debtors','partner_client_exposure','partner_cashflow_items')
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where lower(c) = 'timezone=africa/johannesburg');
  if v_bad is not null then raise exception '4D FAIL: lost the South African clock: %', v_bad; end if;
  if has_function_privilege('anon', 'app.unpaid_share(uuid)', 'execute') then raise exception '4D FAIL: a guest may call unpaid_share'; end if;
end $$;

rollback;
\echo 'owed_counts_every_note: PASS'
