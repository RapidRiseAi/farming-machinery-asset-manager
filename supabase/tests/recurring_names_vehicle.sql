-- A recurring invoice names its client's vehicle (20261209190000). Prefix cc.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into public.workshops(id,name) values ('cc200000-0000-4000-8000-000000000001','Schedule partner');
insert into auth.users(id,email) values ('cc100000-0000-4000-8000-000000000002','cc.partner@example.test');
insert into public.users(id,farm_id,role,name,workshop_id) values
 ('cc100000-0000-4000-8000-000000000002',null,'workshop','Schedule partner','cc200000-0000-4000-8000-000000000001');
insert into public.partner_clients(id,workshop_id,name) values
 ('cc300000-0000-4000-8000-000000000001','cc200000-0000-4000-8000-000000000001','CC Transport'),
 ('cc300000-0000-4000-8000-000000000002','cc200000-0000-4000-8000-000000000001','CC Other client');
insert into public.partner_client_vehicles(id,client_id,workshop_id,name,reg_no) values
 ('cc400000-0000-4000-8000-000000000001','cc300000-0000-4000-8000-000000000001','cc200000-0000-4000-8000-000000000001','CC Truck 1','CC 1'),
 ('cc400000-0000-4000-8000-000000000002','cc300000-0000-4000-8000-000000000002','cc200000-0000-4000-8000-000000000001','CC Other truck','CC 2');
insert into public.recurring_invoices(id,workshop_id,partner_client_id,name,cadence,next_issue_date,vat_rate_bps,created_by) values
 ('cc900000-0000-4000-8000-000000000001','cc200000-0000-4000-8000-000000000001','cc300000-0000-4000-8000-000000000001','CC monthly service','monthly',current_date - 40,0,'cc100000-0000-4000-8000-000000000002');
insert into public.recurring_invoices(id,workshop_id,bill_to_name,name,cadence,next_issue_date,vat_rate_bps,created_by) values
 ('cc900000-0000-4000-8000-000000000002','cc200000-0000-4000-8000-000000000001','CC walk-in','CC walk-in schedule','monthly',current_date - 5,0,'cc100000-0000-4000-8000-000000000002');
insert into public.recurring_invoice_lines(recurring_id,workshop_id,sort_order,kind,description,qty,unit_price_cents) values
 ('cc900000-0000-4000-8000-000000000001','cc200000-0000-4000-8000-000000000001',0,'other','CC service',1,50000);

-- (a) A schedule names only a vehicle of its own client, and a vehicle needs a client.
do $$ declare ok boolean := false; begin
  begin
    update public.recurring_invoices set partner_client_vehicle_id = 'cc400000-0000-4000-8000-000000000002'
     where id = 'cc900000-0000-4000-8000-000000000001';
  exception when foreign_key_violation then ok := true; end;
  if not ok then raise exception 'CC FAIL: a schedule named another client''s vehicle'; end if;
  ok := false;
  begin
    update public.recurring_invoices set partner_client_vehicle_id = 'cc400000-0000-4000-8000-000000000001'
     where id = 'cc900000-0000-4000-8000-000000000002';
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'CC FAIL: a walk-in schedule named a vehicle'; end if;
end $$;

-- (b) Its own client's vehicle is kept, and each invoice it raises names it.
update public.recurring_invoices set partner_client_vehicle_id = 'cc400000-0000-4000-8000-000000000001'
 where id = 'cc900000-0000-4000-8000-000000000001';
do $$ declare v_doc uuid; begin
  perform app.generate_recurring_invoices('cc900000-0000-4000-8000-000000000001');
  select last_document_id into v_doc from public.recurring_invoices where id = 'cc900000-0000-4000-8000-000000000001';
  if (select partner_client_vehicle_id from public.partner_documents where id = v_doc)
     is distinct from 'cc400000-0000-4000-8000-000000000001'::uuid then
    raise exception 'CC FAIL: the raised invoice does not name the schedule''s vehicle';
  end if;
end $$;

-- (c) A vehicle since removed from the client's record is not named on the next one.
update public.partner_client_vehicles set deleted_at = now() where id = 'cc400000-0000-4000-8000-000000000001';
do $$ declare v_doc uuid; begin
  perform app.generate_recurring_invoices('cc900000-0000-4000-8000-000000000001');
  select last_document_id into v_doc from public.recurring_invoices where id = 'cc900000-0000-4000-8000-000000000001';
  if (select partner_client_vehicle_id from public.partner_documents where id = v_doc) is not null then
    raise exception 'CC FAIL: an invoice named a vehicle removed from the client''s record';
  end if;
  if (select count(*) from public.partner_documents where workshop_id = 'cc200000-0000-4000-8000-000000000001' and kind = 'invoice') <> 2 then
    raise exception 'CC FAIL: expected two raised invoices';
  end if;
  -- Still on the South African clock, and still numbering only when sent.
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'generate_recurring_invoices'
        and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where lower(c) = 'timezone=africa/johannesburg')) then
    raise exception 'CC FAIL: the recurring run lost its South African clock';
  end if;
  if exists (select 1 from public.partner_documents where workshop_id = 'cc200000-0000-4000-8000-000000000001' and number not like 'DRAFT-%') then
    raise exception 'CC FAIL: a recurring draft took a number';
  end if;
end $$;

rollback;
\echo 'recurring_names_vehicle: PASS'
