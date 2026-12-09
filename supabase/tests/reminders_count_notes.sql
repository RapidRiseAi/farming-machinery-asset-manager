-- An invoice settled by a credit note is not chased, and a reminder says what is really owed
-- (20261209150000). Prefix c8. Every check is scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into public.farms(id,name,plan,status) values
 ('c8000000-0000-4000-8000-000000000001','Reminder notes farm','professional','active');
insert into public.workshops(id,name) values ('c8200000-0000-4000-8000-000000000001','Reminder notes partner');
insert into public.workshop_links(farm_id,workshop_id,status,see_all_vehicles) values
 ('c8000000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000001','active',true);
insert into auth.users(id,email) values
 ('c8100000-0000-4000-8000-000000000001','c8.owner@example.test'),
 ('c8100000-0000-4000-8000-000000000002','c8.partner@example.test');
insert into public.users(id,farm_id,role,name,workshop_id) values
 ('c8100000-0000-4000-8000-000000000001','c8000000-0000-4000-8000-000000000001','owner','Reminder owner',null),
 ('c8100000-0000-4000-8000-000000000002',null,'workshop','Reminder partner','c8200000-0000-4000-8000-000000000001');

-- Four invoices of R1 000,00 (no VAT, so a total is its lines), each five days overdue:
--   01 R400 paid, credited R600 by an issued credit note: settled, not chased;
--   02 R400 paid, credited R200: R400 owed;
--   03 nothing paid, a DRAFT credit note of R1 000: the full R1 000 owed (a draft is not issued);
--   04 R500 paid, debited R300 by an issued debit note: R800 owed.
insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,number,issue_date,due_date,vat_rate_bps,bill_to_name)
select ('c8500000-0000-4000-8000-00000000000' || i)::uuid, 'c8000000-0000-4000-8000-000000000001',
       'c8200000-0000-4000-8000-000000000001', 'invoice', 'draft', 'built', 'C8I-000' || i,
       current_date - 35, current_date - 5, 0, 'Reminder notes farm'
  from generate_series(1, 4) i;
insert into public.partner_document_lines(farm_id,document_id,sort_order,kind,description,qty,unit_price_cents)
select 'c8000000-0000-4000-8000-000000000001', ('c8500000-0000-4000-8000-00000000000' || i)::uuid, 1, 'labour', 'C8 work', 1, 100000
  from generate_series(1, 4) i;
update public.partner_documents set status = 'sent', sent_at = now() - interval '35 days'
 where id::text like 'c8500000-0000-4000-8000-00000000000%';

insert into public.partner_payments(farm_id,document_id,amount_cents,paid_on,method) values
 ('c8000000-0000-4000-8000-000000000001','c8500000-0000-4000-8000-000000000001',40000,current_date - 10,'eft'),
 ('c8000000-0000-4000-8000-000000000001','c8500000-0000-4000-8000-000000000002',40000,current_date - 10,'eft'),
 ('c8000000-0000-4000-8000-000000000001','c8500000-0000-4000-8000-000000000004',50000,current_date - 10,'eft');

insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,number,corrects_document_id,issue_date,vat_rate_bps,bill_to_name) values
 ('c8600000-0000-4000-8000-000000000001','c8000000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000001','credit_note','draft','built','C8C-0001','c8500000-0000-4000-8000-000000000001',current_date - 8,0,'Reminder notes farm'),
 ('c8600000-0000-4000-8000-000000000002','c8000000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000001','credit_note','draft','built','C8C-0002','c8500000-0000-4000-8000-000000000002',current_date - 8,0,'Reminder notes farm'),
 ('c8600000-0000-4000-8000-000000000003','c8000000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000001','credit_note','draft','built','C8C-0003','c8500000-0000-4000-8000-000000000003',current_date - 8,0,'Reminder notes farm'),
 ('c8600000-0000-4000-8000-000000000004','c8000000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000001','debit_note','draft','built','C8D-0001','c8500000-0000-4000-8000-000000000004',current_date - 8,0,'Reminder notes farm');
insert into public.partner_document_lines(farm_id,document_id,sort_order,kind,description,qty,unit_price_cents) values
 ('c8000000-0000-4000-8000-000000000001','c8600000-0000-4000-8000-000000000001',1,'labour','C8 credit',1,60000),
 ('c8000000-0000-4000-8000-000000000001','c8600000-0000-4000-8000-000000000002',1,'labour','C8 credit',1,20000),
 ('c8000000-0000-4000-8000-000000000001','c8600000-0000-4000-8000-000000000003',1,'labour','C8 credit',1,100000),
 ('c8000000-0000-4000-8000-000000000001','c8600000-0000-4000-8000-000000000004',1,'labour','C8 debit',1,30000);
update public.partner_documents set status = 'sent', sent_at = now()
 where id in ('c8600000-0000-4000-8000-000000000001','c8600000-0000-4000-8000-000000000002','c8600000-0000-4000-8000-000000000004');

do $$ begin perform app.enqueue_document_reminders(); end $$;

do $$
declare v_amount text; v_n int;
begin
  -- 01: paid and credited in full. Neither the farm nor the partner is chased.
  select count(*) into v_n from public.notifications
   where payload->>'document_id' = 'c8500000-0000-4000-8000-000000000001' and template like 'invoice_%';
  if v_n <> 0 then raise exception 'C8 FAIL: an invoice settled by a payment and a credit note was chased (% notices)', v_n; end if;

  -- 02: R400 owed, said to both.
  select string_agg(distinct payload->>'amount', ',') into v_amount from public.notifications
   where payload->>'document_id' = 'c8500000-0000-4000-8000-000000000002' and template in ('invoice_overdue','invoice_overdue_partner');
  if v_amount is distinct from '40000' then raise exception 'C8 FAIL: a part-credited invoice was chased for % (40000 is owed)', v_amount; end if;
  if not exists (select 1 from public.notifications where payload->>'document_id' = 'c8500000-0000-4000-8000-000000000002'
      and template = 'invoice_overdue' and user_id = 'c8100000-0000-4000-8000-000000000001') then
    raise exception 'C8 FAIL: the farm was not told about its overdue invoice';
  end if;
  if not exists (select 1 from public.notifications where payload->>'document_id' = 'c8500000-0000-4000-8000-000000000002'
      and template = 'invoice_overdue_partner' and user_id = 'c8100000-0000-4000-8000-000000000002') then
    raise exception 'C8 FAIL: the partner was not told its invoice is overdue';
  end if;

  -- 03: a draft credit note is not issued; the full amount is owed.
  select string_agg(distinct payload->>'amount', ',') into v_amount from public.notifications
   where payload->>'document_id' = 'c8500000-0000-4000-8000-000000000003' and template in ('invoice_overdue','invoice_overdue_partner');
  if v_amount is distinct from '100000' then raise exception 'C8 FAIL: a draft credit note changed what is chased (%)', v_amount; end if;

  -- 04: a debit note adds.
  select string_agg(distinct payload->>'amount', ',') into v_amount from public.notifications
   where payload->>'document_id' = 'c8500000-0000-4000-8000-000000000004' and template in ('invoice_overdue','invoice_overdue_partner');
  if v_amount is distinct from '80000' then raise exception 'C8 FAIL: a debited invoice was chased for % (80000 is owed)', v_amount; end if;
end $$;

-- The function still decides "today" on the South African clock (20261208120000).
do $$ begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'enqueue_document_reminders'
        and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where lower(c) = 'timezone=africa/johannesburg')) then
    raise exception 'C8 FAIL: the reminder job lost its South African clock';
  end if;
end $$;

rollback;
\echo 'reminders_count_notes: PASS'
