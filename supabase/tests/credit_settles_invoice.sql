-- An invoice settled by payments and credit notes is Paid (20261209180000). Prefix cb.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into public.farms(id,name,plan,status) values
 ('cb000000-0000-4000-8000-000000000001','Settling farm','professional','active');
insert into public.workshops(id,name) values ('cb200000-0000-4000-8000-000000000001','Settling partner');
insert into public.workshop_links(farm_id,workshop_id,status,see_all_vehicles) values
 ('cb000000-0000-4000-8000-000000000001','cb200000-0000-4000-8000-000000000001','active',true);

-- Four invoices of R1 000,00, no VAT, sent.
insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,number,issue_date,vat_rate_bps,bill_to_name)
select ('cb500000-0000-4000-8000-00000000000' || i)::uuid, 'cb000000-0000-4000-8000-000000000001',
       'cb200000-0000-4000-8000-000000000001', 'invoice', 'draft', 'built', 'CBI-000' || i, current_date - 20, 0, 'Settling farm'
  from generate_series(1, 4) i;
insert into public.partner_document_lines(farm_id,document_id,sort_order,kind,description,qty,unit_price_cents)
select 'cb000000-0000-4000-8000-000000000001', ('cb500000-0000-4000-8000-00000000000' || i)::uuid, 1, 'labour', 'CB work', 1, 100000
  from generate_series(1, 4) i;
update public.partner_documents set status = 'sent', sent_at = now() where id::text like 'cb500000-0000-4000-8000-00000000000%';

create function pg_temp.cb_status(p uuid) returns text language sql as $$ select status::text from public.partner_documents where id = p $$;
create function pg_temp.cb_note(p_id uuid, p_kind text, p_invoice uuid, p_cents bigint) returns void language sql as $$
  insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,number,corrects_document_id,issue_date,vat_rate_bps,bill_to_name)
  values (p_id,'cb000000-0000-4000-8000-000000000001','cb200000-0000-4000-8000-000000000001',p_kind::partner_doc_kind,'draft','built',
          'CBN-' || substr(p_id::text, 33),p_invoice,current_date - 5,0,'Settling farm');
  insert into public.partner_document_lines(farm_id,document_id,sort_order,kind,description,qty,unit_price_cents)
  values ('cb000000-0000-4000-8000-000000000001',p_id,1,'labour','CB note',1,p_cents);
$$;

-- 01: R400 paid, then credited R600: Paid. The credit voided: back to Part paid.
insert into public.partner_payments(farm_id,document_id,amount_cents,paid_on,method) values
 ('cb000000-0000-4000-8000-000000000001','cb500000-0000-4000-8000-000000000001',40000,current_date - 10,'eft');
select pg_temp.cb_note('cb600000-0000-4000-8000-000000000001','credit_note','cb500000-0000-4000-8000-000000000001',60000);
do $$ begin
  if pg_temp.cb_status('cb500000-0000-4000-8000-000000000001') <> 'part_paid' then
    raise exception 'CB FAIL: a DRAFT credit note settled an invoice (%)', pg_temp.cb_status('cb500000-0000-4000-8000-000000000001');
  end if;
end $$;
update public.partner_documents set status = 'sent', sent_at = now() where id = 'cb600000-0000-4000-8000-000000000001';
do $$ begin
  if pg_temp.cb_status('cb500000-0000-4000-8000-000000000001') <> 'paid'
     or (select paid_at from public.partner_documents where id = 'cb500000-0000-4000-8000-000000000001') is null then
    raise exception 'CB FAIL: paid R400 and credited R600 of R1 000 is % (expected paid, with paid_at)',
      pg_temp.cb_status('cb500000-0000-4000-8000-000000000001');
  end if;
end $$;
update public.partner_documents set status = 'void', void_reason = 'CB wrong customer' where id = 'cb600000-0000-4000-8000-000000000001';
do $$ begin
  if pg_temp.cb_status('cb500000-0000-4000-8000-000000000001') <> 'part_paid'
     or (select paid_at from public.partner_documents where id = 'cb500000-0000-4000-8000-000000000001') is not null then
    raise exception 'CB FAIL: voiding the credit left the invoice %', pg_temp.cb_status('cb500000-0000-4000-8000-000000000001');
  end if;
end $$;

-- 02: credited in full with nothing paid: settled, Paid.
select pg_temp.cb_note('cb600000-0000-4000-8000-000000000002','credit_note','cb500000-0000-4000-8000-000000000002',100000);
update public.partner_documents set status = 'sent', sent_at = now() where id = 'cb600000-0000-4000-8000-000000000002';
do $$ begin
  if pg_temp.cb_status('cb500000-0000-4000-8000-000000000002') <> 'paid' then
    raise exception 'CB FAIL: an invoice credited in full is %', pg_temp.cb_status('cb500000-0000-4000-8000-000000000002');
  end if;
end $$;

-- 03: credited in part with nothing paid: still Sent (a credit note is not a payment).
select pg_temp.cb_note('cb600000-0000-4000-8000-000000000003','credit_note','cb500000-0000-4000-8000-000000000003',30000);
update public.partner_documents set status = 'sent', sent_at = now() where id = 'cb600000-0000-4000-8000-000000000003';
do $$ begin
  if pg_temp.cb_status('cb500000-0000-4000-8000-000000000003') <> 'sent' then
    raise exception 'CB FAIL: a part credit with no payment reads %, not sent', pg_temp.cb_status('cb500000-0000-4000-8000-000000000003');
  end if;
end $$;

-- 04: paid in full, then debited R200: Part paid until the R200 is paid.
insert into public.partner_payments(farm_id,document_id,amount_cents,paid_on,method) values
 ('cb000000-0000-4000-8000-000000000001','cb500000-0000-4000-8000-000000000004',100000,current_date - 10,'eft');
do $$ begin
  if pg_temp.cb_status('cb500000-0000-4000-8000-000000000004') <> 'paid' then
    raise exception 'CB FAIL: paid in full reads %', pg_temp.cb_status('cb500000-0000-4000-8000-000000000004');
  end if;
end $$;
select pg_temp.cb_note('cb600000-0000-4000-8000-000000000004','debit_note','cb500000-0000-4000-8000-000000000004',20000);
update public.partner_documents set status = 'sent', sent_at = now() where id = 'cb600000-0000-4000-8000-000000000004';
do $$ begin
  if pg_temp.cb_status('cb500000-0000-4000-8000-000000000004') <> 'part_paid' then
    raise exception 'CB FAIL: a debit note on a paid invoice left it %', pg_temp.cb_status('cb500000-0000-4000-8000-000000000004');
  end if;
end $$;
insert into public.partner_payments(farm_id,document_id,amount_cents,paid_on,method) values
 ('cb000000-0000-4000-8000-000000000001','cb500000-0000-4000-8000-000000000004',20000,current_date - 1,'eft');
do $$ begin
  if pg_temp.cb_status('cb500000-0000-4000-8000-000000000004') <> 'paid' then
    raise exception 'CB FAIL: the debit paid, the invoice reads %', pg_temp.cb_status('cb500000-0000-4000-8000-000000000004');
  end if;
end $$;

-- A refund larger than what was paid is still refused.
do $$ declare ok boolean := false; begin
  begin
    insert into public.partner_payments(farm_id,document_id,amount_cents,paid_on,method) values
     ('cb000000-0000-4000-8000-000000000001','cb500000-0000-4000-8000-000000000003',-1000,current_date,'eft');
  exception when check_violation then ok := true;
  end;
  if not ok then raise exception 'CB FAIL: a refund of more than was paid was accepted'; end if;
end $$;

rollback;
\echo 'credit_settles_invoice: PASS'
