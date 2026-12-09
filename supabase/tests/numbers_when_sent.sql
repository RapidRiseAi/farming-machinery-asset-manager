-- A built document is numbered when it is sent, in the same transaction (20261209170000).
-- Prefix ca. Every check is scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

create function public._ca_login(p_user uuid) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated')::text,false);
$$;
grant execute on function public._ca_login(uuid) to authenticated;

insert into public.farms(id,name,plan,status) values
 ('ca000000-0000-4000-8000-000000000001','Numbering farm','professional','active');
insert into public.workshops(id,name) values ('ca200000-0000-4000-8000-000000000001','Numbering partner');
insert into public.workshop_links(farm_id,workshop_id,status,see_all_vehicles) values
 ('ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','active',true);
insert into auth.users(id,email) values ('ca100000-0000-4000-8000-000000000002','ca.partner@example.test');
insert into public.users(id,farm_id,role,name,workshop_id) values
 ('ca100000-0000-4000-8000-000000000002',null,'workshop','Numbering partner','ca200000-0000-4000-8000-000000000001');

create function public._ca_counter() returns int language sql as $$
  select next_invoice_no from public.workshops where id = 'ca200000-0000-4000-8000-000000000001';
$$;
grant execute on function public._ca_counter() to authenticated;

set role authenticated;
select public._ca_login('ca100000-0000-4000-8000-000000000002');

-- (a) Drafts take no number: each carries its placeholder, and the counter does not move.
insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,bill_to_name,vat_rate_bps) values
 ('ca500000-0000-4000-8000-000000000001','ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','invoice','draft','built','Numbering farm',0),
 ('ca500000-0000-4000-8000-000000000002','ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','invoice','draft','built','Numbering farm',0),
 ('ca500000-0000-4000-8000-000000000003','ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','invoice','draft','built','Numbering farm',0),
 ('ca500000-0000-4000-8000-000000000004','ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','invoice','draft','built','Numbering farm',0);
insert into public.partner_document_lines(farm_id,document_id,sort_order,kind,description,qty,unit_price_cents)
select 'ca000000-0000-4000-8000-000000000001', id, 1, 'labour', 'CA work', 1, 10000
  from public.partner_documents where id::text like 'ca500000-0000-4000-8000-00000000000%';
do $$ begin
  if exists (select 1 from public.partner_documents where id::text like 'ca500000-%' and number not like 'DRAFT-%') then
    raise exception 'CA FAIL: a draft took a real number';
  end if;
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000001')
     <> 'DRAFT-ca500000-0000-4000-8000-000000000001' then
    raise exception 'CA FAIL: the placeholder is not DRAFT- and the document''s id';
  end if;
  if public._ca_counter() <> 1 then raise exception 'CA FAIL: drafting moved the counter to %', public._ca_counter(); end if;
end $$;

-- (b) A deleted draft and a cancelled draft never had a number; the first send is INV-0001.
update public.partner_documents set deleted_at = now() where id = 'ca500000-0000-4000-8000-000000000001';
update public.partner_documents set status = 'cancelled' where id = 'ca500000-0000-4000-8000-000000000004';
update public.partner_documents set status = 'sent', sent_at = now() where id = 'ca500000-0000-4000-8000-000000000002';
do $$ begin
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000004') not like 'DRAFT-%' then
    raise exception 'CA FAIL: a cancelled draft took a number';
  end if;
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000002') <> 'INV-0001' then
    raise exception 'CA FAIL: the first invoice sent is %, not INV-0001',
      (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000002');
  end if;
end $$;

-- (c) A send that fails gives its number back with everything else: no gap.
do $$ begin
  begin
    update public.partner_documents set status = 'sent', sent_at = now() where id = 'ca500000-0000-4000-8000-000000000003';
    raise exception 'ca simulated failure after the send';
  exception when raise_exception then null;
  end;
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000003') not like 'DRAFT-%' then
    raise exception 'CA FAIL: a failed send kept its number';
  end if;
  if public._ca_counter() <> 2 then raise exception 'CA FAIL: a failed send moved the counter (now %)', public._ca_counter(); end if;
end $$;
update public.partner_documents set status = 'sent', sent_at = now() where id = 'ca500000-0000-4000-8000-000000000003';
do $$ begin
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000003') <> 'INV-0002' then
    raise exception 'CA FAIL: after a failed send the next invoice is %, not INV-0002 (a gap)',
      (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000003');
  end if;
end $$;

-- (d) Issued at insert: numbered at insert. A number the caller passes is kept (an older build,
-- the suites). A quote has its own sequence.
insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,bill_to_name,vat_rate_bps,sent_at) values
 ('ca500000-0000-4000-8000-000000000005','ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','invoice','sent','built','Numbering farm',0,now());
insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,number,bill_to_name,vat_rate_bps) values
 ('ca500000-0000-4000-8000-000000000006','ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','invoice','draft','built','CA-KEPT-1','Numbering farm',0),
 ('ca500000-0000-4000-8000-000000000007','ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','quote','draft','built',null,'Numbering farm',0);
insert into public.partner_document_lines(farm_id,document_id,sort_order,kind,description,qty,unit_price_cents) values
 ('ca000000-0000-4000-8000-000000000001','ca500000-0000-4000-8000-000000000006',1,'labour','CA work',1,10000),
 ('ca000000-0000-4000-8000-000000000001','ca500000-0000-4000-8000-000000000007',1,'labour','CA work',1,10000);
update public.partner_documents set status = 'sent', sent_at = now()
 where id in ('ca500000-0000-4000-8000-000000000006','ca500000-0000-4000-8000-000000000007');
do $$ begin
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000005') <> 'INV-0003' then
    raise exception 'CA FAIL: an invoice inserted as sent was not numbered INV-0003';
  end if;
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000006') <> 'CA-KEPT-1' then
    raise exception 'CA FAIL: a number the caller passed was replaced';
  end if;
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000007') <> 'QTE-0001' then
    raise exception 'CA FAIL: the first quote sent is %, not QTE-0001',
      (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000007');
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', false);

-- (e) A received (uploaded) document keeps the number printed on it.
insert into public.partner_documents(id,farm_id,workshop_id,kind,status,source,number,upload_path,subtotal_cents,vat_cents,total_cents,vat_rate_bps,bill_to_name) values
 ('ca500000-0000-4000-8000-000000000008','ca000000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','invoice','sent','uploaded','SUPPLIER-778','fixture/ca.pdf',5000,0,5000,0,'Numbering farm');
do $$ begin
  if (select number from public.partner_documents where id = 'ca500000-0000-4000-8000-000000000008') <> 'SUPPLIER-778' then
    raise exception 'CA FAIL: an uploaded document lost its printed number';
  end if;
end $$;

-- (f) The recurring run: a draft schedule raises an unnumbered draft and says so; an
-- auto-sending one raises INV-0004 and its notice names it.
insert into public.recurring_invoices(id,workshop_id,farm_id,name,cadence,next_issue_date,vat_rate_bps,auto_send,created_by) values
 ('ca900000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','ca000000-0000-4000-8000-000000000001','CA draft schedule','monthly',current_date - 2,0,false,'ca100000-0000-4000-8000-000000000002'),
 ('ca900000-0000-4000-8000-000000000002','ca200000-0000-4000-8000-000000000001','ca000000-0000-4000-8000-000000000001','CA auto schedule','monthly',current_date - 2,0,true,'ca100000-0000-4000-8000-000000000002');
insert into public.recurring_invoice_lines(recurring_id,workshop_id,sort_order,kind,description,qty,unit_price_cents) values
 ('ca900000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001',0,'other','CA retainer',1,100000),
 ('ca900000-0000-4000-8000-000000000002','ca200000-0000-4000-8000-000000000001',0,'other','CA retainer',1,100000);
do $$ declare v_draft uuid; v_auto uuid; v_counter int; begin
  v_counter := public._ca_counter();
  perform app.generate_recurring_invoices('ca900000-0000-4000-8000-000000000001');
  select last_document_id into v_draft from public.recurring_invoices where id = 'ca900000-0000-4000-8000-000000000001';
  if (select number from public.partner_documents where id = v_draft) not like 'DRAFT-%' then
    raise exception 'CA FAIL: a recurring draft took a number';
  end if;
  if public._ca_counter() <> v_counter then raise exception 'CA FAIL: a recurring draft moved the counter'; end if;
  if not exists (select 1 from public.notifications where template = 'recurring_raised'
      and payload->>'document_id' = v_draft::text and payload->>'number' like 'DRAFT-%') then
    raise exception 'CA FAIL: the recurring draft''s notice does not carry its placeholder';
  end if;
  perform app.generate_recurring_invoices('ca900000-0000-4000-8000-000000000002');
  select last_document_id into v_auto from public.recurring_invoices where id = 'ca900000-0000-4000-8000-000000000002';
  if (select number from public.partner_documents where id = v_auto) <> 'INV-0004' then
    raise exception 'CA FAIL: an auto-sent recurring invoice is %, not INV-0004',
      (select number from public.partner_documents where id = v_auto);
  end if;
  if not exists (select 1 from public.notifications where template = 'recurring_raised'
      and payload->>'document_id' = v_auto::text and payload->>'number' = 'INV-0004') then
    raise exception 'CA FAIL: the auto-sent invoice''s notice does not name INV-0004';
  end if;
  -- The run keeps the South African clock 20261208120000 gave it.
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'generate_recurring_invoices'
        and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where lower(c) = 'timezone=africa/johannesburg')) then
    raise exception 'CA FAIL: the recurring run lost its South African clock';
  end if;
end $$;

rollback;
\echo 'numbers_when_sent: PASS'
