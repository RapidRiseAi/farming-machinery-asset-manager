\set ON_ERROR_STOP on
-- A business hears when a contractor asks to connect, and the contractor it already lists is
-- the one that connects (20261209100000).
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('ed000000-0000-4000-9000-000000000001', 'Asking Farm', 'complete', 'active', 'monthly'),
  ('ed000000-0000-4000-9000-000000000002', 'Twice Farm', 'complete', 'active', 'monthly');
insert into public.workshops (id, name, trading_name, kind, phone, email) values
  ('ed200000-0000-4000-9000-000000000001', 'Boland Trek (Pty) Ltd (test)', 'Boland Trek', 'mechanic', '+27 82 555 0101', 'office@bolandtrek.test'),
  ('ed200000-0000-4000-9000-000000000002', 'Phone Only Diesel', null, 'mechanic', '082 555 0202', null),
  ('ed200000-0000-4000-9000-000000000003', 'Unlisted Diesel', null, 'mechanic', '082 555 0303', null),
  ('ed200000-0000-4000-9000-000000000004', 'Twice Diesel', null, 'mechanic', '082 555 0404', null);
insert into auth.users (id, email) values
  ('ed100000-0000-4000-9000-000000000001', 'owner@asking.test'),
  ('ed100000-0000-4000-9000-000000000002', 'manager@asking.test'),
  ('ed100000-0000-4000-9000-000000000003', 'operator@asking.test'),
  ('ed100000-0000-4000-9000-000000000004', 'mech@bolandtrek.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('ed100000-0000-4000-9000-000000000001', 'ed000000-0000-4000-9000-000000000001', null, 'owner', 'Owner', 'owner@asking.test', true),
  ('ed100000-0000-4000-9000-000000000002', 'ed000000-0000-4000-9000-000000000001', null, 'manager', 'Manager', 'manager@asking.test', true),
  ('ed100000-0000-4000-9000-000000000003', 'ed000000-0000-4000-9000-000000000001', null, 'operator', 'Operator', 'operator@asking.test', true),
  ('ed100000-0000-4000-9000-000000000004', null, 'ed200000-0000-4000-9000-000000000001', 'workshop', 'Mech', 'mech@bolandtrek.test', true);

-- The business's own directory, written before anyone was on FLEETWISE.
insert into public.partners (id, farm_id, name, kind, phone, whatsapp, email) values
  ('ed300000-0000-4000-9000-000000000001', 'ed000000-0000-4000-9000-000000000001', '  boland   TREK ', 'mechanic', '021 000 0000', null, null),
  ('ed300000-0000-4000-9000-000000000002', 'ed000000-0000-4000-9000-000000000001', 'Kobus (diesel)', 'mechanic', null, '082 555 0202', null),
  ('ed300000-0000-4000-9000-000000000003', 'ed000000-0000-4000-9000-000000000001', 'Somebody Else', 'tyre', '083 111 2222', null, null),
  ('ed300000-0000-4000-9000-000000000004', 'ed000000-0000-4000-9000-000000000002', 'Twice Diesel', 'mechanic', null, null, null),
  ('ed300000-0000-4000-9000-000000000005', 'ed000000-0000-4000-9000-000000000002', 'Twice Diesel workshop', 'mechanic', '+27825550404', null, null);

create or replace function pg_temp.asked(p_workshop uuid) returns bigint language sql as $$
  select count(*) from public.notifications where template = 'contractor_asked'
     and farm_id = 'ed000000-0000-4000-9000-000000000001' and payload->>'workshop_id' = p_workshop::text $$;
create or replace function pg_temp.bound(p_partner uuid) returns uuid language sql as $$
  select workshop_id from public.partners where id = p_partner $$;

-- (a) None of the new functions is callable from the API, the two keys excepted.
do $t$
begin
  if has_function_privilege('authenticated', 'app.workshop_link_requested()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.workshop_link_listing()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.bind_partner_listing(uuid, uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'app.bind_partner_listing(uuid, uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'app.partner_name_key(text)', 'EXECUTE')
     or has_function_privilege('anon', 'app.partner_phone_key(text)', 'EXECUTE') then
    raise exception 'a connection-notice function is callable from the API';
  end if;
  if app.partner_phone_key('+27 82 555 0101') <> '0825550101'
     or app.partner_name_key('  Boland   TREK ') <> 'boland trek'
     or app.partner_phone_key('') is not null then
    raise exception 'the match keys do not normalise';
  end if;
end $t$;

-- (b) A contractor asks: the owner and the manager are told, once each, with its name.
insert into public.workshop_links (workshop_id, farm_id, status) values
  ('ed200000-0000-4000-9000-000000000001', 'ed000000-0000-4000-9000-000000000001', 'pending');
do $t$
begin
  if pg_temp.asked('ed200000-0000-4000-9000-000000000001') <> 2 then
    raise exception 'expected the owner and the manager to hear of the request, got %',
      pg_temp.asked('ed200000-0000-4000-9000-000000000001');
  end if;
  if exists (select 1 from public.notifications where template = 'contractor_asked'
               and user_id in ('ed100000-0000-4000-9000-000000000003', 'ed100000-0000-4000-9000-000000000004')) then
    raise exception 'an operator or the contractor heard of the request';
  end if;
  if exists (select 1 from public.notifications where template = 'contractor_asked'
               and farm_id = 'ed000000-0000-4000-9000-000000000001' and payload->>'contractor' <> 'Boland Trek') then
    raise exception 'the request notice does not name the contractor by its trading name';
  end if;
  -- Asked is not connected: nothing is bound yet.
  if pg_temp.bound('ed300000-0000-4000-9000-000000000001') is not null then
    raise exception 'a pending request bound the business''s listing';
  end if;
end $t$;

-- (c) A change to a pending request tells nobody again; declining and asking again does.
update public.workshop_links set status = 'pending'
 where workshop_id = 'ed200000-0000-4000-9000-000000000001' and farm_id = 'ed000000-0000-4000-9000-000000000001';
do $t$
begin
  if pg_temp.asked('ed200000-0000-4000-9000-000000000001') <> 2 then
    raise exception 'an unchanged pending request was told again';
  end if;
end $t$;
update public.workshop_links set status = 'revoked'
 where workshop_id = 'ed200000-0000-4000-9000-000000000001' and farm_id = 'ed000000-0000-4000-9000-000000000001';
update public.workshop_links set status = 'pending'
 where workshop_id = 'ed200000-0000-4000-9000-000000000001' and farm_id = 'ed000000-0000-4000-9000-000000000001';
do $t$
begin
  if pg_temp.asked('ed200000-0000-4000-9000-000000000001') <> 4 then
    raise exception 'asking again after a refusal was not told';
  end if;
end $t$;

-- (d) The owner approves under their own session: the one listing that matches by name
-- (case and spacing ignored, trading name) is bound; the others are not touched.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"ed100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
update public.workshop_links set status = 'active'
 where workshop_id = 'ed200000-0000-4000-9000-000000000001' and farm_id = 'ed000000-0000-4000-9000-000000000001';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if (select status from public.workshop_links where workshop_id = 'ed200000-0000-4000-9000-000000000001') <> 'active' then
    raise exception 'setup: the owner could not approve the request';
  end if;
  if pg_temp.bound('ed300000-0000-4000-9000-000000000001') is distinct from 'ed200000-0000-4000-9000-000000000001' then
    raise exception 'the business''s own listing of the contractor was not bound on approval';
  end if;
  if pg_temp.bound('ed300000-0000-4000-9000-000000000002') is not null
     or pg_temp.bound('ed300000-0000-4000-9000-000000000003') is not null then
    raise exception 'another listing was bound to the contractor';
  end if;
end $t$;

-- (e) A contractor connected by the server matches on a WhatsApp number written differently.
insert into public.workshop_links (workshop_id, farm_id, status, access_until) values
  ('ed200000-0000-4000-9000-000000000002', 'ed000000-0000-4000-9000-000000000001', 'active', now() + interval '3 days');
do $t$
begin
  if pg_temp.bound('ed300000-0000-4000-9000-000000000002') is distinct from 'ed200000-0000-4000-9000-000000000002' then
    raise exception 'a listing with the contractor''s number was not bound';
  end if;
end $t$;

-- (f) No listing fits: nothing is created and nothing else is bound.
insert into public.workshop_links (workshop_id, farm_id, status, access_until) values
  ('ed200000-0000-4000-9000-000000000003', 'ed000000-0000-4000-9000-000000000001', 'active', now() + interval '3 days');
do $t$
begin
  if exists (select 1 from public.partners where workshop_id = 'ed200000-0000-4000-9000-000000000003') then
    raise exception 'a listing was created or bound for a contractor the business never listed';
  end if;
  if (select count(*) from public.partners where farm_id = 'ed000000-0000-4000-9000-000000000001') <> 3 then
    raise exception 'the business''s directory grew';
  end if;
end $t$;

-- (g) Two listings fit (one by name, one by number): neither is bound.
insert into public.workshop_links (workshop_id, farm_id, status, access_until) values
  ('ed200000-0000-4000-9000-000000000004', 'ed000000-0000-4000-9000-000000000002', 'active', now() + interval '3 days');
do $t$
begin
  if pg_temp.bound('ed300000-0000-4000-9000-000000000004') is not null
     or pg_temp.bound('ed300000-0000-4000-9000-000000000005') is not null then
    raise exception 'a listing was bound when two of them fitted';
  end if;
end $t$;

-- (h) Ending and reconnecting a contractor already bound changes nothing.
update public.workshop_links set status = 'revoked'
 where workshop_id = 'ed200000-0000-4000-9000-000000000001' and farm_id = 'ed000000-0000-4000-9000-000000000001';
update public.workshop_links set status = 'active'
 where workshop_id = 'ed200000-0000-4000-9000-000000000001' and farm_id = 'ed000000-0000-4000-9000-000000000001';
do $t$
begin
  if (select count(*) from public.partners where workshop_id = 'ed200000-0000-4000-9000-000000000001') <> 1 then
    raise exception 'reconnecting bound a second listing';
  end if;
end $t$;

-- (i) The owner reads the request notices addressed to them.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"ed100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if (select count(*) from public.notifications where template = 'contractor_asked') <> 2 then
    raise exception 'the owner cannot read the request notices addressed to them';
  end if;
end $t$;
reset role;

rollback;
\echo 'partner_connection_notices: PASS'
