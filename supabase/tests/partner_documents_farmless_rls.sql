\set ON_ERROR_STOP on
-- A partner's own paperwork for customers who are not on FLEETWISE (20261209090000), proved
-- as the people concerned with row security ON. The G2 section of rls_isolation.sql makes
-- these documents as the superuser, which is how the September regression (every farmless
-- document refused to the partner who issued it) went unseen for three months.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('d7000000-0000-4000-9000-000000000001', 'Farmless Check Farm', 'complete', 'active', 'monthly');
insert into public.billing_subscriptions (farm_id, plan, billing_period, status,
  current_period_start, current_period_end, next_billing_on) values
  ('d7000000-0000-4000-9000-000000000001', 'complete', 'monthly', 'active', current_date - 10, current_date + 19, current_date + 20);
insert into public.workshops (id, name, kind, plan) values
  ('d7200000-0000-4000-9000-000000000001', 'Own Book Diesel', 'mechanic', 'books'),
  ('d7200000-0000-4000-9000-000000000002', 'Rival Diesel', 'mechanic', 'books');
insert into auth.users (id, email) values
  ('d7100000-0000-4000-9000-000000000001', 'owner@farmless.test'),
  ('d7100000-0000-4000-9000-000000000002', 'operator@farmless.test'),
  ('d7100000-0000-4000-9000-000000000003', 'mechanic@farmless.test'),
  ('d7100000-0000-4000-9000-000000000004', 'me@ownbook.test'),
  ('d7100000-0000-4000-9000-000000000005', 'me@rival.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('d7100000-0000-4000-9000-000000000001', 'd7000000-0000-4000-9000-000000000001', null, 'owner', 'Owner', 'owner@farmless.test', true),
  ('d7100000-0000-4000-9000-000000000002', 'd7000000-0000-4000-9000-000000000001', null, 'operator', 'Operator', 'operator@farmless.test', true),
  ('d7100000-0000-4000-9000-000000000003', 'd7000000-0000-4000-9000-000000000001', null, 'mechanic', 'Mechanic', 'mechanic@farmless.test', true),
  ('d7100000-0000-4000-9000-000000000004', null, 'd7200000-0000-4000-9000-000000000001', 'workshop', 'Own Book', 'me@ownbook.test', true),
  ('d7100000-0000-4000-9000-000000000005', null, 'd7200000-0000-4000-9000-000000000002', 'workshop', 'Rival', 'me@rival.test', true);
insert into public.workshop_links (workshop_id, farm_id, status) values
  ('d7200000-0000-4000-9000-000000000001', 'd7000000-0000-4000-9000-000000000001', 'active');
insert into public.partner_clients (id, workshop_id, name, vat_number, payment_terms_days) values
  ('d7300000-0000-4000-9000-000000000001', 'd7200000-0000-4000-9000-000000000001', 'Off Grid Transport', '4560012345', 30);

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;
-- What the caller can see of the fixture's documents, lines and payments.
create or replace function pg_temp.seen(p_doc uuid) returns text language sql as $$
  select (select count(*) from public.partner_documents where id = p_doc)::text || '/'
      || (select count(*) from public.partner_document_lines where document_id = p_doc)::text || '/'
      || (select count(*) from public.partner_payments where document_id = p_doc)::text $$;

-- (a) The partner builds, sends and is paid on an invoice for a client in their own book,
-- and on one for a walk-in, every step through its own row security.
select pg_temp.as_user('d7100000-0000-4000-9000-000000000004');
set local role authenticated;
do $t$
begin
  insert into public.partner_documents (id, partner_client_id, workshop_id, kind, status, source, number, issue_date, due_date)
  values ('d7500000-0000-4000-9000-000000000001', 'd7300000-0000-4000-9000-000000000001',
          'd7200000-0000-4000-9000-000000000001', 'invoice', 'draft', 'built', 'FL-0001', current_date, current_date + 30);
  insert into public.partner_document_lines (document_id, sort_order, kind, description, qty, unit_price_cents)
  values ('d7500000-0000-4000-9000-000000000001', 0, 'labour', 'Brakes', 2, 65000);
  update public.partner_documents set status = 'sent', sent_at = now()
   where id = 'd7500000-0000-4000-9000-000000000001';
  if not found then raise exception 'the partner could not send their own client invoice'; end if;
  insert into public.partner_payments (document_id, amount_cents, paid_on, method, reference)
  values ('d7500000-0000-4000-9000-000000000001', 50000, current_date, 'eft', 'part');

  insert into public.partner_documents (id, workshop_id, kind, status, source, number, issue_date, bill_to_name)
  values ('d7500000-0000-4000-9000-000000000002', 'd7200000-0000-4000-9000-000000000001',
          'quote', 'draft', 'built', 'FL-0002', current_date, 'Walk-in customer');
  insert into public.partner_document_lines (document_id, sort_order, kind, description, qty, unit_price_cents)
  values ('d7500000-0000-4000-9000-000000000002', 0, 'part', 'Tube', 1, 30000);

  -- And one for the connected farm, which must still behave as before.
  insert into public.partner_documents (id, farm_id, workshop_id, kind, status, source, number, issue_date)
  values ('d7500000-0000-4000-9000-000000000003', 'd7000000-0000-4000-9000-000000000001',
          'd7200000-0000-4000-9000-000000000001', 'invoice', 'draft', 'built', 'FL-0003', current_date);
  insert into public.partner_document_lines (document_id, farm_id, sort_order, kind, description, qty, unit_price_cents)
  values ('d7500000-0000-4000-9000-000000000003', 'd7000000-0000-4000-9000-000000000001', 0, 'labour', 'Service', 1, 100000);
  update public.partner_documents set status = 'sent', sent_at = now()
   where id = 'd7500000-0000-4000-9000-000000000003';

  if pg_temp.seen('d7500000-0000-4000-9000-000000000001') <> '1/1/1' then
    raise exception 'the partner sees % of their client invoice (document/lines/payments), expected 1/1/1',
      pg_temp.seen('d7500000-0000-4000-9000-000000000001');
  end if;
  if pg_temp.seen('d7500000-0000-4000-9000-000000000002') <> '1/1/0' then
    raise exception 'the partner sees % of their walk-in quote, expected 1/1/0', pg_temp.seen('d7500000-0000-4000-9000-000000000002');
  end if;
end $t$;
reset role;

do $t$
declare v record;
begin
  select status, amount_paid_cents, bill_to_name, bill_to_vat_number into v
    from public.partner_documents where id = 'd7500000-0000-4000-9000-000000000001';
  if v.status <> 'part_paid' or v.amount_paid_cents <> 50000 then
    raise exception 'the client invoice did not take its payment: %', row_to_json(v);
  end if;
  if v.bill_to_name <> 'Off Grid Transport' or v.bill_to_vat_number <> '4560012345' then
    raise exception 'the client invoice was not addressed from the client record: %', row_to_json(v);
  end if;
  if exists (select 1 from public.cost_entries where source_type = 'partner_document'
               and source_id in ('d7500000-0000-4000-9000-000000000001', 'd7500000-0000-4000-9000-000000000002')) then
    raise exception 'a farmless document booked a farm cost';
  end if;
end $t$;

-- (b) Another workshop sees none of it and cannot write into it or forge one.
select pg_temp.as_user('d7100000-0000-4000-9000-000000000005');
set local role authenticated;
do $t$
declare refused boolean;
begin
  if pg_temp.seen('d7500000-0000-4000-9000-000000000001') <> '0/0/0'
     or pg_temp.seen('d7500000-0000-4000-9000-000000000002') <> '0/0/0'
     or pg_temp.seen('d7500000-0000-4000-9000-000000000003') <> '0/0/0' then
    raise exception 'a rival workshop can see another partner''s documents';
  end if;
  refused := false;
  begin
    insert into public.partner_documents (workshop_id, kind, status, source, number, issue_date, bill_to_name)
    values ('d7200000-0000-4000-9000-000000000001', 'invoice', 'draft', 'built', 'FL-9999', current_date, 'Forged');
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'a rival workshop made a document in another partner''s name'; end if;
  refused := false;
  begin
    insert into public.partner_document_lines (document_id, sort_order, kind, description, qty, unit_price_cents)
    values ('d7500000-0000-4000-9000-000000000002', 1, 'part', 'Sneaked in', 1, 100);
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'a rival workshop added a line to another partner''s quote'; end if;
  update public.partner_documents set subject = 'tampered' where id = 'd7500000-0000-4000-9000-000000000002';
  if found then raise exception 'a rival workshop changed another partner''s quote'; end if;
end $t$;
reset role;

-- (c) The farm sees the document addressed to it, never the partner's other customers'.
-- Its operator sees no partner document at all (the September rule, kept).
select pg_temp.as_user('d7100000-0000-4000-9000-000000000001');
set local role authenticated;
do $t$
begin
  if pg_temp.seen('d7500000-0000-4000-9000-000000000003') <> '1/1/0' then
    raise exception 'the owner sees % of the invoice addressed to the farm, expected 1/1/0', pg_temp.seen('d7500000-0000-4000-9000-000000000003');
  end if;
  if pg_temp.seen('d7500000-0000-4000-9000-000000000001') <> '0/0/0'
     or pg_temp.seen('d7500000-0000-4000-9000-000000000002') <> '0/0/0' then
    raise exception 'a farm owner can see a partner''s documents for other customers';
  end if;
end $t$;
reset role;

select pg_temp.as_user('d7100000-0000-4000-9000-000000000003');
set local role authenticated;
do $t$
begin
  if pg_temp.seen('d7500000-0000-4000-9000-000000000003') <> '1/1/0' then
    raise exception 'the farm mechanic sees % of the farm invoice, expected 1/1/0', pg_temp.seen('d7500000-0000-4000-9000-000000000003');
  end if;
  if pg_temp.seen('d7500000-0000-4000-9000-000000000001') <> '0/0/0' then
    raise exception 'a farm mechanic can see a partner''s client invoice';
  end if;
end $t$;
reset role;

select pg_temp.as_user('d7100000-0000-4000-9000-000000000002');
set local role authenticated;
do $t$
begin
  if pg_temp.seen('d7500000-0000-4000-9000-000000000003') <> '0/0/0'
     or pg_temp.seen('d7500000-0000-4000-9000-000000000001') <> '0/0/0' then
    raise exception 'an operator can see partner documents';
  end if;
end $t$;
reset role;

-- (d) Nobody signed in sees anything.
set local role anon;
do $t$
begin
  if exists (select 1 from public.partner_documents where id::text like 'd75%') then
    raise exception 'anon can read partner documents';
  end if;
exception when insufficient_privilege then null;
end $t$;
reset role;

rollback;
\echo 'partner_documents_farmless_rls: PASS'
