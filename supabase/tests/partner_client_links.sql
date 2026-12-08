\set ON_ERROR_STOP on
-- A partner's link for one client (20261208170000): the partner makes and ends it through
-- its own login; the page writes only through public.client_link_submit (service role),
-- which keeps to the link's own client, a rate, and files where the server put them.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.workshops (id, name, kind) values
  ('c1200000-0000-4000-9000-000000000001', 'Link Partner', 'mechanic'),
  ('c1200000-0000-4000-9000-000000000002', 'Other Partner', 'mechanic');
insert into auth.users (id, email) values
  ('c1100000-0000-4000-9000-000000000001', 'one@linkpartner.test'),
  ('c1100000-0000-4000-9000-000000000002', 'two@otherpartner.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('c1100000-0000-4000-9000-000000000001', null, 'c1200000-0000-4000-9000-000000000001', 'workshop', 'One', 'one@linkpartner.test', true),
  ('c1100000-0000-4000-9000-000000000002', null, 'c1200000-0000-4000-9000-000000000002', 'workshop', 'Two', 'two@otherpartner.test', true);
insert into public.partner_clients (id, workshop_id, name) values
  ('c1300000-0000-4000-9000-000000000001', 'c1200000-0000-4000-9000-000000000001', 'Karoo Transport'),
  ('c1300000-0000-4000-9000-000000000002', 'c1200000-0000-4000-9000-000000000001', 'Second Client'),
  ('c1300000-0000-4000-9000-000000000003', 'c1200000-0000-4000-9000-000000000002', 'Not Yours');
insert into public.partner_client_vehicles (id, workshop_id, client_id, name) values
  ('c1400000-0000-4000-9000-000000000001', 'c1200000-0000-4000-9000-000000000001', 'c1300000-0000-4000-9000-000000000001', 'Truck 1'),
  ('c1400000-0000-4000-9000-000000000002', 'c1200000-0000-4000-9000-000000000001', 'c1300000-0000-4000-9000-000000000002', 'Other truck');
insert into public.partner_documents (id, workshop_id, farm_id, partner_client_id, kind, status, number, bill_to_name) values
  ('c1500000-0000-4000-9000-000000000001', 'c1200000-0000-4000-9000-000000000001', null, 'c1300000-0000-4000-9000-000000000001', 'invoice', 'sent', 'INV-1', 'Karoo Transport'),
  ('c1500000-0000-4000-9000-000000000002', 'c1200000-0000-4000-9000-000000000001', null, 'c1300000-0000-4000-9000-000000000001', 'invoice', 'draft', 'INV-2', 'Karoo Transport'),
  ('c1500000-0000-4000-9000-000000000003', 'c1200000-0000-4000-9000-000000000001', null, 'c1300000-0000-4000-9000-000000000002', 'invoice', 'sent', 'INV-3', 'Second Client');

-- (a) Shape and grants.
do $t$
begin
  if has_function_privilege('anon', 'public.client_link_submit(text,text,text,text,uuid,uuid,text,text,text,integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.client_link_submit(text,text,text,text,uuid,uuid,text,text,text,integer)', 'EXECUTE') then
    raise exception 'client_link_submit is callable by a browser';
  end if;
  if not has_function_privilege('service_role', 'public.client_link_submit(text,text,text,text,uuid,uuid,text,text,text,integer)', 'EXECUTE') then
    raise exception 'the server cannot call client_link_submit';
  end if;
  if has_function_privilege('authenticated', 'app.partner_client_link_bind()', 'EXECUTE')
     or has_function_privilege('anon', 'app.partner_client_link_bind()', 'EXECUTE') then
    raise exception 'the link trigger function is callable from the API';
  end if;
  if has_column_privilege('authenticated', 'public.partner_client_links', 'token_hash', 'SELECT') then
    raise exception 'a signed-in reader can read a link''s token hash';
  end if;
  if has_table_privilege('authenticated', 'public.partner_client_messages', 'INSERT')
     or has_table_privilege('anon', 'public.partner_client_messages', 'SELECT')
     or has_table_privilege('anon', 'public.partner_client_links', 'SELECT') then
    raise exception 'messages or links are open beyond the partner';
  end if;
  if has_column_privilege('authenticated', 'public.partner_client_messages', 'body', 'UPDATE') then
    raise exception 'a partner can rewrite what the client sent';
  end if;
  if not exists (select 1 from pg_class where relname = 'partner_client_links' and relrowsecurity and relforcerowsecurity)
     or not exists (select 1 from pg_class where relname = 'partner_client_messages' and relrowsecurity and relforcerowsecurity) then
    raise exception 'row security is not forced on the new tables';
  end if;
  if not exists (select 1 from app.audit_table_rules where table_name = 'partner_client_links')
     or not exists (select 1 from app.audit_table_rules where table_name = 'partner_client_messages') then
    raise exception 'the new tables are not in the audit registry';
  end if;
  begin
    update public.partner_client_vehicles set status = 'lost' where id = 'c1400000-0000-4000-9000-000000000001';
    raise exception 'an unknown vehicle status was accepted';
  exception when check_violation then null;
  end;
end $t$;

-- (b) The partner makes a link for its own client, through its own login.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"c1100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
insert into public.partner_client_links (id, workshop_id, client_id, token_hash, expires_at, created_by) values
  ('c1600000-0000-4000-9000-000000000001', 'c1200000-0000-4000-9000-000000000001', 'c1300000-0000-4000-9000-000000000001',
   repeat('a', 64), now() + interval '90 days', 'c1100000-0000-4000-9000-000000000001');
do $t$
begin
  -- Another partner's client: refused, whichever workshop the row claims.
  begin
    insert into public.partner_client_links (workshop_id, client_id, token_hash, expires_at) values
      ('c1200000-0000-4000-9000-000000000001', 'c1300000-0000-4000-9000-000000000003', repeat('b', 64), now() + interval '30 days');
    raise exception 'a link was made for another partner''s client';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;
  -- Longer than a year: refused.
  begin
    insert into public.partner_client_links (workshop_id, client_id, token_hash, expires_at) values
      ('c1200000-0000-4000-9000-000000000001', 'c1300000-0000-4000-9000-000000000002', repeat('c', 64), now() + interval '400 days');
    raise exception 'a link for more than a year was accepted';
  exception when invalid_parameter_value then null;
  end;
  -- Already ended: refused.
  begin
    insert into public.partner_client_links (workshop_id, client_id, token_hash, expires_at) values
      ('c1200000-0000-4000-9000-000000000001', 'c1300000-0000-4000-9000-000000000002', repeat('d', 64), now() - interval '1 day');
    raise exception 'a link that has already ended was accepted';
  exception when invalid_parameter_value then null;
  end;
  if (select count(*) from public.partner_client_links) <> 1 then
    raise exception 'the partner does not see exactly its one link';
  end if;
end $t$;
reset role;

-- (c) The other partner sees none of it.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"c1100000-0000-4000-9000-000000000002","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if exists (select 1 from public.partner_client_links) then
    raise exception 'another partner sees this partner''s links';
  end if;
  update public.partner_client_links set revoked_at = now() where id = 'c1600000-0000-4000-9000-000000000001';
end $t$;
reset role;
do $t$
begin
  if (select revoked_at from public.partner_client_links where id = 'c1600000-0000-4000-9000-000000000001') is not null then
    raise exception 'another partner ended this partner''s link';
  end if;
end $t$;

-- (d) Sending from the page.
set local role service_role;
do $t$
declare r record; v_msg uuid;
begin
  select * into r from public.client_link_submit(repeat('f', 64), 'message', 'hello', null, null, null, null, null, null, null);
  if r.outcome <> 'invalid' then raise exception 'an unknown token gave %', r.outcome; end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'shout', 'hello', null, null, null, null, null, null, null);
  if r.outcome <> 'bad-kind' then raise exception 'an unknown kind gave %', r.outcome; end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'message', '   ', null, null, null, null, null, null, null);
  if r.outcome <> 'empty' then raise exception 'an empty message gave %', r.outcome; end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'question', 'Is truck 1 ready?', 'Sipho',
    'c1400000-0000-4000-9000-000000000002', null, null, null, null, null);
  if r.outcome <> 'bad-vehicle' then raise exception 'another client''s vehicle gave %', r.outcome; end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'payment', 'Paid', null,
    null, 'c1500000-0000-4000-9000-000000000003', null, null, null, null);
  if r.outcome <> 'bad-document' then raise exception 'another client''s invoice gave %', r.outcome; end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'payment', 'Paid', null,
    null, 'c1500000-0000-4000-9000-000000000002', null, null, null, null);
  if r.outcome <> 'bad-document' then raise exception 'a draft invoice gave %', r.outcome; end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'file', null, null, null, null,
    'client-uploads/c1200000-0000-4000-9000-000000000002/c1300000-0000-4000-9000-000000000003/0e000000-0000-4000-9000-000000000001.pdf',
    'x.pdf', 'application/pdf', 100);
  if r.outcome <> 'bad-file' then raise exception 'a file in another partner''s folder gave %', r.outcome; end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'file', null, null, null, null,
    'client-uploads/c1200000-0000-4000-9000-000000000001/c1300000-0000-4000-9000-000000000001/0e000000-0000-4000-9000-000000000001.pdf',
    'x.pdf', 'text/html', 100);
  if r.outcome <> 'bad-file' then raise exception 'a file of a refused type gave %', r.outcome; end if;

  if exists (select 1 from public.partner_client_messages) then
    raise exception 'a refused send left a message';
  end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'question', '  Is truck 1 ready?  ', ' Sipho ',
    'c1400000-0000-4000-9000-000000000001', null, null, null, null, null);
  if r.outcome <> 'ok' or r.message_id is null then raise exception 'a good question gave %', r.outcome; end if;
  if not exists (select 1 from public.partner_client_messages
                  where id = r.message_id and body = 'Is truck 1 ready?' and sender_name = 'Sipho'
                    and workshop_id = 'c1200000-0000-4000-9000-000000000001'
                    and client_id = 'c1300000-0000-4000-9000-000000000001'
                    and vehicle_id = 'c1400000-0000-4000-9000-000000000001') then
    raise exception 'the question was not kept as sent';
  end if;
  if not exists (select 1 from public.notifications
                  where user_id = 'c1100000-0000-4000-9000-000000000001' and template = 'client_message_partner'
                    and payload ->> 'message_id' = r.message_id::text
                    and payload ->> 'client_id' = 'c1300000-0000-4000-9000-000000000001') then
    raise exception 'the partner was not told';
  end if;
  if exists (select 1 from public.notifications where user_id = 'c1100000-0000-4000-9000-000000000002') then
    raise exception 'another partner was told';
  end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'payment', 'Paid by EFT', null,
    null, 'c1500000-0000-4000-9000-000000000001', null, null, null, null);
  if r.outcome <> 'ok' then raise exception 'word of a payment gave %', r.outcome; end if;
  if (select payment_claimed_at from public.partner_documents where id = 'c1500000-0000-4000-9000-000000000001') is null then
    raise exception 'word of a payment did not mark the invoice';
  end if;
  if (select status::text from public.partner_documents where id = 'c1500000-0000-4000-9000-000000000001') <> 'sent' then
    raise exception 'word of a payment changed the invoice''s status';
  end if;

  select * into r from public.client_link_submit(repeat('a', 64), 'file', null, null, null, null,
    'client-uploads/c1200000-0000-4000-9000-000000000001/c1300000-0000-4000-9000-000000000001/0e000000-0000-4000-9000-000000000001.pdf',
    'licence.pdf', 'application/pdf', 2048);
  if r.outcome <> 'ok' then raise exception 'a good file gave %', r.outcome; end if;
end $t$;
reset role;

-- (e) The partner reads and deals with what came in; it cannot rewrite it.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"c1100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
update public.partner_client_messages set read_at = now(), handled_at = now() where kind = 'question';
update public.partner_client_vehicles set status = 'ready', status_note = 'Washed too', status_updated_at = now()
 where id = 'c1400000-0000-4000-9000-000000000001';
do $t$
begin
  if (select count(*) from public.partner_client_messages) <> 3 then
    raise exception 'the partner does not see its three messages';
  end if;
  if not exists (select 1 from public.partner_client_messages where kind = 'question' and handled_at is not null) then
    raise exception 'the partner could not mark a message dealt with';
  end if;
  begin
    update public.partner_client_messages set body = 'changed' where kind = 'question';
    raise exception 'the partner rewrote what the client sent';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.partner_client_links set expires_at = now() + interval '300 days'
     where id = 'c1600000-0000-4000-9000-000000000001';
    raise exception 'the partner lengthened a link';
  exception when insufficient_privilege then null;
  end;
end $t$;
reset role;

select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"c1100000-0000-4000-9000-000000000002","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if exists (select 1 from public.partner_client_messages) then
    raise exception 'another partner sees this partner''s messages';
  end if;
end $t$;
reset role;

-- (f) At most twenty sends an hour on one link.
set local role service_role;
do $t$
declare r record; i integer;
begin
  for i in 1..17 loop
    select * into r from public.client_link_submit(repeat('a', 64), 'message', 'note ' || i, null, null, null, null, null, null, null);
    if r.outcome <> 'ok' then raise exception 'send % of twenty gave %', i + 3, r.outcome; end if;
  end loop;
  select * into r from public.client_link_submit(repeat('a', 64), 'message', 'one too many', null, null, null, null, null, null, null);
  if r.outcome <> 'too-many' then raise exception 'the twenty-first send gave %', r.outcome; end if;
end $t$;
reset role;

-- (g) A new link ends the old one, and an ended link stays ended.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"c1100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
insert into public.partner_client_links (id, workshop_id, client_id, token_hash, expires_at) values
  ('c1600000-0000-4000-9000-000000000002', 'c1200000-0000-4000-9000-000000000001', 'c1300000-0000-4000-9000-000000000001',
   repeat('e', 64), now() + interval '30 days');
do $t$
begin
  if (select revoked_at from public.partner_client_links where id = 'c1600000-0000-4000-9000-000000000001') is null then
    raise exception 'a new link left the old one open';
  end if;
  begin
    update public.partner_client_links set revoked_at = null where id = 'c1600000-0000-4000-9000-000000000001';
    raise exception 'an ended link was opened again';
  exception when insufficient_privilege then null;
  end;
end $t$;
reset role;

set local role service_role;
do $t$
declare r record;
begin
  select * into r from public.client_link_submit(repeat('a', 64), 'message', 'still there?', null, null, null, null, null, null, null);
  if r.outcome <> 'closed' then raise exception 'an ended link gave %', r.outcome; end if;
  select * into r from public.client_link_submit(repeat('e', 64), 'message', 'new link', null, null, null, null, null, null, null);
  if r.outcome <> 'ok' then raise exception 'the new link gave %', r.outcome; end if;
end $t$;
reset role;

-- (h) A link past its end, or for a client taken out of the book, is closed.
alter table public.partner_client_links disable trigger partner_client_links_bind;
update public.partner_client_links set expires_at = now() - interval '1 minute'
 where id = 'c1600000-0000-4000-9000-000000000002';
alter table public.partner_client_links enable trigger partner_client_links_bind;
set local role service_role;
do $t$
declare r record;
begin
  select * into r from public.client_link_submit(repeat('e', 64), 'message', 'late', null, null, null, null, null, null, null);
  if r.outcome <> 'closed' then raise exception 'a link past its end gave %', r.outcome; end if;
end $t$;
reset role;

alter table public.partner_client_links disable trigger partner_client_links_bind;
update public.partner_client_links set expires_at = now() + interval '1 day'
 where id = 'c1600000-0000-4000-9000-000000000002';
alter table public.partner_client_links enable trigger partner_client_links_bind;
update public.partner_clients set deleted_at = now() where id = 'c1300000-0000-4000-9000-000000000001';
set local role service_role;
do $t$
declare r record;
begin
  select * into r from public.client_link_submit(repeat('e', 64), 'message', 'gone', null, null, null, null, null, null, null);
  if r.outcome <> 'closed' then raise exception 'a link for a removed client gave %', r.outcome; end if;
end $t$;
reset role;

rollback;
\echo 'partner_client_links: PASS'
