\set ON_ERROR_STOP on
-- A contractor asks a business for more time (20261208230000): only for its own active link
-- with an end still to come, at most once in twelve hours, told to the business's owners and
-- managers; the business moving the end or the link stopping settles the ask; a stopped
-- business is refused like every other writer.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period, suspended_for) values
  ('d5000000-0000-4000-9000-000000000001', 'Ask Farm', 'complete', 'active', 'monthly', null),
  ('d5000000-0000-4000-9000-000000000002', 'Stopped Ask Farm', 'complete', 'suspended', 'monthly', 'billing');
insert into public.billing_subscriptions (farm_id, plan, billing_period, status,
  current_period_start, current_period_end, next_billing_on) values
  ('d5000000-0000-4000-9000-000000000001', 'complete', 'monthly', 'active', current_date - 10, current_date + 19, current_date + 20),
  ('d5000000-0000-4000-9000-000000000002', 'complete', 'monthly', 'suspended', current_date - 40, current_date - 11, current_date - 10);
insert into public.workshops (id, name, trading_name, kind, partner_approved_at) values
  ('d5200000-0000-4000-9000-000000000001', 'Ask Diesel (Pty) Ltd', 'Ask Diesel', 'mechanic', null),
  ('d5200000-0000-4000-9000-000000000002', 'Partner Ask Diesel', null, 'mechanic', now()),
  ('d5200000-0000-4000-9000-000000000003', 'Stranger Diesel', null, 'mechanic', null);
insert into auth.users (id, email) values
  ('d5100000-0000-4000-9000-000000000001', 'owner@ask.test'),
  ('d5100000-0000-4000-9000-000000000002', 'manager@ask.test'),
  ('d5100000-0000-4000-9000-000000000003', 'operator@ask.test'),
  ('d5100000-0000-4000-9000-000000000004', 'mech@askdiesel.test'),
  ('d5100000-0000-4000-9000-000000000005', 'mech@partnerask.test'),
  ('d5100000-0000-4000-9000-000000000006', 'mech@stranger.test'),
  ('d5100000-0000-4000-9000-000000000007', 'owner@stoppedask.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('d5100000-0000-4000-9000-000000000001', 'd5000000-0000-4000-9000-000000000001', null, 'owner', 'Owner', 'owner@ask.test', true),
  ('d5100000-0000-4000-9000-000000000002', 'd5000000-0000-4000-9000-000000000001', null, 'manager', 'Manager', 'manager@ask.test', true),
  ('d5100000-0000-4000-9000-000000000003', 'd5000000-0000-4000-9000-000000000001', null, 'operator', 'Operator', 'operator@ask.test', true),
  ('d5100000-0000-4000-9000-000000000004', null, 'd5200000-0000-4000-9000-000000000001', 'workshop', 'Mech', 'mech@askdiesel.test', true),
  ('d5100000-0000-4000-9000-000000000005', null, 'd5200000-0000-4000-9000-000000000002', 'workshop', 'Partner Mech', 'mech@partnerask.test', true),
  ('d5100000-0000-4000-9000-000000000006', null, 'd5200000-0000-4000-9000-000000000003', 'workshop', 'Stranger', 'mech@stranger.test', true),
  ('d5100000-0000-4000-9000-000000000007', 'd5000000-0000-4000-9000-000000000002', null, 'owner', 'Stopped Owner', 'owner@stoppedask.test', true);
insert into public.workshop_links (id, workshop_id, farm_id, status, access_until) values
  ('d5400000-0000-4000-9000-000000000001', 'd5200000-0000-4000-9000-000000000001', 'd5000000-0000-4000-9000-000000000001', 'active', now() + interval '2 days'),
  ('d5400000-0000-4000-9000-000000000002', 'd5200000-0000-4000-9000-000000000002', 'd5000000-0000-4000-9000-000000000001', 'active', null),
  ('d5400000-0000-4000-9000-000000000003', 'd5200000-0000-4000-9000-000000000001', 'd5000000-0000-4000-9000-000000000002', 'active', now() + interval '2 days');

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;
create or replace function pg_temp.asks(p_farm uuid) returns bigint language sql as $$
  select count(*) from public.notifications where template = 'contractor_more_time' and farm_id = p_farm $$;
create or replace function pg_temp.asked_at(p_link uuid) returns timestamptz language sql as $$
  select more_time_asked_at from public.workshop_links where id = p_link $$;

-- (a) Who may call what.
do $t$
begin
  if has_function_privilege('anon', 'public.partner_ask_more_time(uuid)', 'EXECUTE') then
    raise exception 'anon can ask for more time';
  end if;
  if not has_function_privilege('authenticated', 'public.partner_ask_more_time(uuid)', 'EXECUTE') then
    raise exception 'a signed-in contractor cannot ask for more time';
  end if;
  if has_function_privilege('authenticated', 'app.workshop_link_more_time_settled()', 'EXECUTE')
     or has_function_privilege('anon', 'app.workshop_link_more_time_settled()', 'EXECUTE') then
    raise exception 'the settle trigger function is callable from the API';
  end if;
end $t$;

-- (b) The contractor asks: the owner and the manager are told, once each, who asks and when
-- access ends; not the operator, not the contractor.
select pg_temp.as_user('d5100000-0000-4000-9000-000000000004');
set local role authenticated;
do $t$
declare v text;
begin
  v := public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001');
  if v <> 'ok' then raise exception 'asking for more time answered %', v; end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
declare n record;
begin
  if pg_temp.asks('d5000000-0000-4000-9000-000000000001') <> 2 then
    raise exception 'expected the owner and the manager to be told, got %', pg_temp.asks('d5000000-0000-4000-9000-000000000001');
  end if;
  if exists (select 1 from public.notifications where template = 'contractor_more_time'
               and user_id in ('d5100000-0000-4000-9000-000000000003', 'd5100000-0000-4000-9000-000000000004')) then
    raise exception 'the operator or the contractor was told';
  end if;
  select * into n from public.notifications where template = 'contractor_more_time'
    and user_id = 'd5100000-0000-4000-9000-000000000001';
  if n.payload->>'contractor' <> 'Ask Diesel' or (n.payload->>'access_until') is null
     or n.payload->>'workshop_id' <> 'd5200000-0000-4000-9000-000000000001' then
    raise exception 'the notice does not say who asks and when access ends: %', row_to_json(n);
  end if;
  if pg_temp.asked_at('d5400000-0000-4000-9000-000000000001') is null then
    raise exception 'the ask was not recorded on the link';
  end if;
end $t$;

-- (c) Asking again straight away is refused and tells nobody.
select pg_temp.as_user('d5100000-0000-4000-9000-000000000004');
set local role authenticated;
do $t$
begin
  if public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001') <> 'recent' then
    raise exception 'a second ask inside twelve hours was not refused';
  end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if pg_temp.asks('d5000000-0000-4000-9000-000000000001') <> 2 then
    raise exception 'a second ask told the business again';
  end if;
end $t$;

-- (d) A contractor cannot clear its own ask to ask again: workshops do not write links.
select pg_temp.as_user('d5100000-0000-4000-9000-000000000004');
set local role authenticated;
update public.workshop_links set more_time_asked_at = null where id = 'd5400000-0000-4000-9000-000000000001';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if pg_temp.asked_at('d5400000-0000-4000-9000-000000000001') is null then
    raise exception 'the contractor cleared its own ask';
  end if;
end $t$;

-- (e) The owner gives more time: the ask is settled, and later the contractor may ask again.
-- Changing anything else about the link leaves it standing.
select pg_temp.as_user('d5100000-0000-4000-9000-000000000001');
set local role authenticated;
update public.workshop_links set see_costs = true where id = 'd5400000-0000-4000-9000-000000000001';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if pg_temp.asked_at('d5400000-0000-4000-9000-000000000001') is null then
    raise exception 'changing what the contractor sees settled the ask';
  end if;
end $t$;
select pg_temp.as_user('d5100000-0000-4000-9000-000000000001');
set local role authenticated;
update public.workshop_links set access_until = now() + interval '5 days' where id = 'd5400000-0000-4000-9000-000000000001';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if pg_temp.asked_at('d5400000-0000-4000-9000-000000000001') is not null then
    raise exception 'moving the end did not settle the ask';
  end if;
end $t$;
select pg_temp.as_user('d5100000-0000-4000-9000-000000000004');
set local role authenticated;
do $t$
begin
  if public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001') <> 'ok' then
    raise exception 'the contractor could not ask again after the end moved';
  end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if pg_temp.asks('d5000000-0000-4000-9000-000000000001') <> 4 then
    raise exception 'the second ask after the end moved was not told';
  end if;
end $t$;

-- (f) An approved partner with no end has nothing to ask for; a contractor with no link to
-- the business, someone at the business, and no session at all are refused.
select pg_temp.as_user('d5100000-0000-4000-9000-000000000005');
set local role authenticated;
do $t$
begin
  if public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001') <> 'no-end' then
    raise exception 'a link with no end was asked about';
  end if;
end $t$;
reset role;
select pg_temp.as_user('d5100000-0000-4000-9000-000000000006');
set local role authenticated;
do $t$
begin
  if public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001') <> 'no-link' then
    raise exception 'a contractor with no link asked a business for more time';
  end if;
end $t$;
reset role;
select pg_temp.as_user('d5100000-0000-4000-9000-000000000001');
set local role authenticated;
do $t$
begin
  if public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001') <> 'not-allowed' then
    raise exception 'the owner asked themselves for more time';
  end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001') <> 'not-allowed' then
    raise exception 'a call with no person asked for more time';
  end if;
  if pg_temp.asks('d5000000-0000-4000-9000-000000000001') <> 4 then
    raise exception 'a refused ask told the business';
  end if;
end $t$;

-- (g) A stopped business is refused like every other writer, and nothing is recorded.
select pg_temp.as_user('d5100000-0000-4000-9000-000000000004');
set local role authenticated;
do $t$
declare v_refused boolean := false;
begin
  begin
    perform public.partner_ask_more_time('d5000000-0000-4000-9000-000000000002');
  exception when sqlstate '42501' then
    v_refused := sqlerrm = 'farm-not-active';
  end;
  if not v_refused then raise exception 'a stopped business was asked for more time'; end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if pg_temp.asks('d5000000-0000-4000-9000-000000000002') <> 0
     or pg_temp.asked_at('d5400000-0000-4000-9000-000000000003') is not null then
    raise exception 'the refused ask to a stopped business left a trace';
  end if;
end $t$;

-- (h) Ending the link settles the ask; an ended link, or one whose end has passed before the
-- minute job ran, cannot be asked about.
update public.workshop_links set more_time_asked_at = now() - interval '13 hours' where id = 'd5400000-0000-4000-9000-000000000001';
update public.workshop_links set status = 'revoked' where id = 'd5400000-0000-4000-9000-000000000001';
do $t$
begin
  if pg_temp.asked_at('d5400000-0000-4000-9000-000000000001') is not null then
    raise exception 'ending the link left the ask standing';
  end if;
end $t$;
select pg_temp.as_user('d5100000-0000-4000-9000-000000000004');
set local role authenticated;
do $t$
begin
  if public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001') <> 'no-link' then
    raise exception 'an ended link was asked about';
  end if;
end $t$;
reset role;
-- Set with triggers off: no write may set an end in the past; time passing does.
set local session_replication_role = replica;
update public.workshop_links set status = 'active', access_until = now() - interval '1 minute'
 where id = 'd5400000-0000-4000-9000-000000000001';
set local session_replication_role = origin;
select pg_temp.as_user('d5100000-0000-4000-9000-000000000004');
set local role authenticated;
do $t$
begin
  if public.partner_ask_more_time('d5000000-0000-4000-9000-000000000001') <> 'no-link' then
    raise exception 'a link past its end was asked about';
  end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);

-- (i) The owner reads the asks addressed to them under their own session.
select pg_temp.as_user('d5100000-0000-4000-9000-000000000001');
set local role authenticated;
do $t$
begin
  if (select count(*) from public.notifications where template = 'contractor_more_time'
        and farm_id = 'd5000000-0000-4000-9000-000000000001') <> 2 then
    raise exception 'the owner cannot read the asks addressed to them';
  end if;
end $t$;
reset role;

rollback;
\echo 'partner_ask_more_time: PASS'
