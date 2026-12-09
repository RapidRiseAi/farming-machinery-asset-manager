\set ON_ERROR_STOP on
-- A document names the client's own vehicle, and a client record belongs to the partner
-- that uses it (20261209130000). Fixture ids start c6.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.workshops (id, name, kind, plan) values
  ('c6200000-0000-4000-9000-000000000001', 'Vehicle Book Diesel', 'mechanic', 'books'),
  ('c6200000-0000-4000-9000-000000000002', 'Other Book Diesel', 'mechanic', 'books');
insert into auth.users (id, email) values
  ('c6100000-0000-4000-9000-000000000001', 'me@vehiclebook.test'),
  ('c6100000-0000-4000-9000-000000000002', 'me@otherbook.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('c6100000-0000-4000-9000-000000000001', null, 'c6200000-0000-4000-9000-000000000001', 'workshop', 'Vehicle Book', 'me@vehiclebook.test', true),
  ('c6100000-0000-4000-9000-000000000002', null, 'c6200000-0000-4000-9000-000000000002', 'workshop', 'Other Book', 'me@otherbook.test', true);
insert into public.partner_clients (id, workshop_id, name, email, phone, vat_number) values
  ('c6300000-0000-4000-9000-000000000001', 'c6200000-0000-4000-9000-000000000001', 'Swartberg Haulage', 'accounts@swartberg.test', '0215550101', '4110000001'),
  ('c6300000-0000-4000-9000-000000000002', 'c6200000-0000-4000-9000-000000000001', 'Klipfontein Bakkies', null, null, null),
  ('c6300000-0000-4000-9000-000000000003', 'c6200000-0000-4000-9000-000000000002', 'Other Book Client', null, null, null);
insert into public.partner_client_vehicles (id, workshop_id, client_id, name, reg_no) values
  ('c6400000-0000-4000-9000-000000000001', 'c6200000-0000-4000-9000-000000000001', 'c6300000-0000-4000-9000-000000000001', 'Truck 1', 'CA 123-456'),
  ('c6400000-0000-4000-9000-000000000002', 'c6200000-0000-4000-9000-000000000001', 'c6300000-0000-4000-9000-000000000002', 'Bakkie', 'CY 9-001');

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

-- (a) The partner, through row security, writes a quote for Swartberg's Truck 1. It is
-- refused for Klipfontein's bakkie, and refused for a vehicle with no client at all.
select pg_temp.as_user('c6100000-0000-4000-9000-000000000001');
set local role authenticated;
do $t$
declare refused text;
begin
  insert into public.partner_documents (id, partner_client_id, partner_client_vehicle_id, workshop_id, kind, status, source, number, issue_date)
  values ('c6500000-0000-4000-9000-000000000001', 'c6300000-0000-4000-9000-000000000001', 'c6400000-0000-4000-9000-000000000001',
          'c6200000-0000-4000-9000-000000000001', 'quote', 'draft', 'built', 'VB-0001', current_date);
  if (select partner_client_vehicle_id from public.partner_documents where id = 'c6500000-0000-4000-9000-000000000001')
     is distinct from 'c6400000-0000-4000-9000-000000000001' then
    raise exception 'the quote did not keep the vehicle it names';
  end if;

  refused := null;
  begin
    insert into public.partner_documents (partner_client_id, partner_client_vehicle_id, workshop_id, kind, status, source, number, issue_date)
    values ('c6300000-0000-4000-9000-000000000001', 'c6400000-0000-4000-9000-000000000002',
            'c6200000-0000-4000-9000-000000000001', 'quote', 'draft', 'built', 'VB-0002', current_date);
  exception when foreign_key_violation then refused := 'fk';
  end;
  if refused is null then raise exception 'a document for one client named another client''s vehicle'; end if;

  refused := null;
  begin
    insert into public.partner_documents (partner_client_vehicle_id, workshop_id, kind, status, source, number, issue_date, bill_to_name)
    values ('c6400000-0000-4000-9000-000000000001', 'c6200000-0000-4000-9000-000000000001',
            'quote', 'draft', 'built', 'VB-0003', current_date, 'Walk-in');
  exception when check_violation then refused := 'check';
  end;
  if refused is null then raise exception 'a walk-in document named a client''s vehicle'; end if;

  -- Moving the quote to the other client while it still names Truck 1 is refused too.
  refused := null;
  begin
    update public.partner_documents set partner_client_id = 'c6300000-0000-4000-9000-000000000002'
     where id = 'c6500000-0000-4000-9000-000000000001';
  exception when foreign_key_violation then refused := 'fk';
  end;
  if refused is null then raise exception 'a document moved to another client kept the first client''s vehicle'; end if;
end $t$;
reset role;

-- (b) The other partner cannot reach Vehicle Book's client by its id: not on a document
-- (whose addressee trigger would have copied the client's details onto it), not by adding a
-- vehicle to that client, not on a recurring schedule, not on a statement email record.
select pg_temp.as_user('c6100000-0000-4000-9000-000000000002');
set local role authenticated;
do $t$
declare refused boolean;
begin
  refused := false;
  begin
    insert into public.partner_documents (partner_client_id, workshop_id, kind, status, source, number, issue_date)
    values ('c6300000-0000-4000-9000-000000000001', 'c6200000-0000-4000-9000-000000000002',
            'invoice', 'draft', 'built', 'OB-0001', current_date);
  exception when foreign_key_violation then refused := true;
  end;
  if not refused then raise exception 'a partner made a document for another partner''s client'; end if;

  refused := false;
  begin
    insert into public.partner_client_vehicles (workshop_id, client_id, name)
    values ('c6200000-0000-4000-9000-000000000002', 'c6300000-0000-4000-9000-000000000001', 'Planted');
  exception when foreign_key_violation then refused := true;
  end;
  if not refused then raise exception 'a partner added a vehicle to another partner''s client'; end if;

  refused := false;
  begin
    insert into public.recurring_invoices (workshop_id, partner_client_id, name, next_issue_date)
    values ('c6200000-0000-4000-9000-000000000002', 'c6300000-0000-4000-9000-000000000001', 'Planted', current_date + 1);
  exception when foreign_key_violation then refused := true;
  end;
  if not refused then raise exception 'a partner scheduled invoices for another partner''s client'; end if;

  -- Its own client still works, which is what a partner does every day.
  insert into public.partner_documents (id, partner_client_id, workshop_id, kind, status, source, number, issue_date)
  values ('c6500000-0000-4000-9000-000000000002', 'c6300000-0000-4000-9000-000000000003',
          'c6200000-0000-4000-9000-000000000002', 'invoice', 'draft', 'built', 'OB-0002', current_date);
end $t$;
reset role;

-- The statement email record is written by the server; the rule holds there as well.
do $t$
declare refused boolean := false;
begin
  begin
    insert into public.document_emails (workshop_id, partner_client_id, to_email, subject, period_from, period_to)
    values ('c6200000-0000-4000-9000-000000000002', 'c6300000-0000-4000-9000-000000000001',
            'x@example.test', 'Statement', current_date - 30, current_date);
  exception when foreign_key_violation then refused := true;
  end;
  if not refused then raise exception 'a statement record named another partner''s client'; end if;
  if exists (select 1 from public.partner_documents where number = 'OB-0001'
               and workshop_id = 'c6200000-0000-4000-9000-000000000002') then
    raise exception 'the refused document was kept';
  end if;
end $t$;

rollback;
\echo 'documents_name_a_client_vehicle: PASS'
