\set ON_ERROR_STOP on
-- A business is told when a contractor connects with the link it sent (20261208220000): its
-- owners and managers, once, when the server connects them; not when the business connects
-- someone itself, not for a link that was already active, not the contractor.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('d6000000-0000-4000-9000-000000000001', 'Connect Farm', 'complete', 'active', 'monthly');
insert into public.workshops (id, name, trading_name, kind, partner_approved_at) values
  ('d6200000-0000-4000-9000-000000000001', 'Connect Diesel (Pty) Ltd', 'Connect Diesel', 'mechanic', null),
  ('d6200000-0000-4000-9000-000000000002', 'Asked Diesel', null, 'mechanic', null),
  ('d6200000-0000-4000-9000-000000000003', 'Partner Diesel', null, 'mechanic', now());
insert into auth.users (id, email) values
  ('d6100000-0000-4000-9000-000000000001', 'owner@connect.test'),
  ('d6100000-0000-4000-9000-000000000002', 'manager@connect.test'),
  ('d6100000-0000-4000-9000-000000000003', 'operator@connect.test'),
  ('d6100000-0000-4000-9000-000000000004', 'mech@connectdiesel.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('d6100000-0000-4000-9000-000000000001', 'd6000000-0000-4000-9000-000000000001', null, 'owner', 'Owner', 'owner@connect.test', true),
  ('d6100000-0000-4000-9000-000000000002', 'd6000000-0000-4000-9000-000000000001', null, 'manager', 'Manager', 'manager@connect.test', true),
  ('d6100000-0000-4000-9000-000000000003', 'd6000000-0000-4000-9000-000000000001', null, 'operator', 'Operator', 'operator@connect.test', true),
  ('d6100000-0000-4000-9000-000000000004', null, 'd6200000-0000-4000-9000-000000000001', 'workshop', 'Mech', 'mech@connectdiesel.test', true);

create or replace function pg_temp.told(p_workshop uuid) returns bigint language sql as $$
  select count(*) from public.notifications where template = 'contractor_connected'
     and farm_id = 'd6000000-0000-4000-9000-000000000001' and payload->>'workshop_id' = p_workshop::text $$;

-- (a) The trigger function is not callable from the API.
do $t$
begin
  if has_function_privilege('authenticated', 'app.workshop_link_connected()', 'EXECUTE')
     or has_function_privilege('anon', 'app.workshop_link_connected()', 'EXECUTE') then
    raise exception 'the connected trigger function is callable from the API';
  end if;
end $t$;

-- (b) The server connects a contractor who used the link: owner and manager told, once each.
insert into public.workshop_links (workshop_id, farm_id, status, access_until) values
  ('d6200000-0000-4000-9000-000000000001', 'd6000000-0000-4000-9000-000000000001', 'active', now() + interval '3 days');
do $t$
declare n record;
begin
  if pg_temp.told('d6200000-0000-4000-9000-000000000001') <> 2 then
    raise exception 'expected the owner and the manager to be told, got %', pg_temp.told('d6200000-0000-4000-9000-000000000001');
  end if;
  if exists (select 1 from public.notifications where template = 'contractor_connected'
               and user_id in ('d6100000-0000-4000-9000-000000000003', 'd6100000-0000-4000-9000-000000000004')) then
    raise exception 'an operator or the contractor was told';
  end if;
  select * into n from public.notifications where template = 'contractor_connected'
    and user_id = 'd6100000-0000-4000-9000-000000000001';
  if n.payload->>'contractor' <> 'Connect Diesel' or (n.payload->>'access_until') is null
     or (n.payload->>'approved_partner')::boolean then
    raise exception 'the notice does not say who connected and until when: %', row_to_json(n);
  end if;
end $t$;

-- (c) Changing an active link tells nobody again; ending it and the server reopening it does.
update public.workshop_links set see_costs = true
 where workshop_id = 'd6200000-0000-4000-9000-000000000001' and farm_id = 'd6000000-0000-4000-9000-000000000001';
update public.workshop_links set status = 'active'
 where workshop_id = 'd6200000-0000-4000-9000-000000000001' and farm_id = 'd6000000-0000-4000-9000-000000000001';
do $t$
begin
  if pg_temp.told('d6200000-0000-4000-9000-000000000001') <> 2 then
    raise exception 'an already active link was told again';
  end if;
end $t$;
update public.workshop_links set status = 'revoked'
 where workshop_id = 'd6200000-0000-4000-9000-000000000001' and farm_id = 'd6000000-0000-4000-9000-000000000001';
update public.workshop_links set status = 'active', access_until = now() + interval '2 days'
 where workshop_id = 'd6200000-0000-4000-9000-000000000001' and farm_id = 'd6000000-0000-4000-9000-000000000001';
do $t$
begin
  if pg_temp.told('d6200000-0000-4000-9000-000000000001') <> 4 then
    raise exception 'connecting again with a new link was not told';
  end if;
end $t$;

-- (d) The business approving a contractor's request itself is not told about its own tap.
insert into public.workshop_links (workshop_id, farm_id, status) values
  ('d6200000-0000-4000-9000-000000000002', 'd6000000-0000-4000-9000-000000000001', 'pending');
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"d6100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
update public.workshop_links set status = 'active'
 where workshop_id = 'd6200000-0000-4000-9000-000000000002' and farm_id = 'd6000000-0000-4000-9000-000000000001';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if (select status from public.workshop_links where workshop_id = 'd6200000-0000-4000-9000-000000000002') <> 'active' then
    raise exception 'setup: the owner could not approve the request';
  end if;
  if pg_temp.told('d6200000-0000-4000-9000-000000000002') <> 0 then
    raise exception 'the business was told about a connection it made itself';
  end if;
end $t$;

-- (e) An approved partner with no end says so.
insert into public.workshop_links (workshop_id, farm_id, status, access_until) values
  ('d6200000-0000-4000-9000-000000000003', 'd6000000-0000-4000-9000-000000000001', 'active', null);
do $t$
begin
  if not exists (select 1 from public.notifications where template = 'contractor_connected'
                   and payload->>'workshop_id' = 'd6200000-0000-4000-9000-000000000003'
                   and (payload->>'approved_partner')::boolean and payload->'access_until' = 'null'::jsonb) then
    raise exception 'an approved partner with no end is not told as one';
  end if;
end $t$;

-- (f) The owner reads it under their own session.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"d6100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if (select count(*) from public.notifications where template = 'contractor_connected') <> 3 then
    raise exception 'the owner cannot read the connected notices addressed to them';
  end if;
end $t$;
reset role;

rollback;
\echo 'contractor_connected_notice: PASS'
