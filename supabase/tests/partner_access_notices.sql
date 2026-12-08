\set ON_ERROR_STOP on
-- A contractor is warned before their access ends and told when it has (20261208210000):
-- warned once about a day before, never for an end already that close when set, again for a
-- moved end; told when it runs out or the customer ends it, not when they leave themselves.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('d7000000-0000-4000-9000-000000000001', 'Ending Farm', 'complete', 'active', 'monthly');
insert into public.workshops (id, name, kind) values
  ('d7200000-0000-4000-9000-000000000001', 'Ending Diesel', 'mechanic');
insert into auth.users (id, email) values
  ('d7100000-0000-4000-9000-000000000001', 'owner@ending.test'),
  ('d7100000-0000-4000-9000-000000000002', 'one@endingdiesel.test'),
  ('d7100000-0000-4000-9000-000000000003', 'two@endingdiesel.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('d7100000-0000-4000-9000-000000000001', 'd7000000-0000-4000-9000-000000000001', null, 'owner', 'Owner', 'owner@ending.test', true),
  ('d7100000-0000-4000-9000-000000000002', null, 'd7200000-0000-4000-9000-000000000001', 'workshop', 'One', 'one@endingdiesel.test', true),
  ('d7100000-0000-4000-9000-000000000003', null, 'd7200000-0000-4000-9000-000000000001', 'workshop', 'Two', 'two@endingdiesel.test', true);
insert into public.workshop_links (id, workshop_id, farm_id, status, access_until) values
  ('d7400000-0000-4000-9000-000000000001', 'd7200000-0000-4000-9000-000000000001', 'd7000000-0000-4000-9000-000000000001',
   'active', now() + interval '3 days');

create temp table seen (template text, n bigint);
create or replace function pg_temp.notes(p_template text) returns bigint language sql as $$
  select count(*) from public.notifications where template = p_template
     and user_id in ('d7100000-0000-4000-9000-000000000002', 'd7100000-0000-4000-9000-000000000003') $$;

-- (a) The trigger functions are not callable from the API.
do $t$
begin
  if has_function_privilege('authenticated', 'app.workshop_link_access_warning()', 'EXECUTE')
     or has_function_privilege('anon', 'app.workshop_link_access_ended()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.workshop_link_access_ended()', 'EXECUTE')
     or has_function_privilege('service_role', 'app.expire_partner_access()', 'EXECUTE') then
    raise exception 'an access notice function is callable from the API';
  end if;
end $t$;

-- (b) Three days left: nothing yet.
select app.expire_partner_access();
do $t$
begin
  if pg_temp.notes('access_ending_partner') <> 0 then raise exception 'warned with three days left'; end if;
  if (select access_warned_at from public.workshop_links where id = 'd7400000-0000-4000-9000-000000000001') is not null then
    raise exception 'a three-day end is marked as warned';
  end if;
end $t$;

-- (c) A day later (the warning mark cleared behind the trigger's back, as time passing
-- would leave it, with the end now within a day): warned once, each person, then not again.
alter table public.workshop_links disable trigger workshop_links_cap_access;
alter table public.workshop_links disable trigger workshop_links_zz_access_warning;
update public.workshop_links set access_until = now() + interval '20 hours', access_warned_at = null
 where id = 'd7400000-0000-4000-9000-000000000001';
alter table public.workshop_links enable trigger workshop_links_cap_access;
alter table public.workshop_links enable trigger workshop_links_zz_access_warning;
select app.expire_partner_access();
select app.expire_partner_access();
do $t$
declare n record;
begin
  if pg_temp.notes('access_ending_partner') <> 2 then
    raise exception 'expected one warning for each of the two people, got %', pg_temp.notes('access_ending_partner');
  end if;
  select * into n from public.notifications where template = 'access_ending_partner'
    and user_id = 'd7100000-0000-4000-9000-000000000002';
  if n.payload->>'customer' <> 'Ending Farm' or (n.payload->>'ends_at') is null
     or n.farm_id is distinct from 'd7000000-0000-4000-9000-000000000001' then
    raise exception 'the warning does not say whose access ends when: %', row_to_json(n);
  end if;
  if exists (select 1 from public.notifications where template like 'access_%'
               and user_id = 'd7100000-0000-4000-9000-000000000001') then
    raise exception 'the customer was sent the contractor''s notice';
  end if;
end $t$;

-- (d) Extended: the new end gets its own warning later; cut short to under a day: no warning.
update public.workshop_links set access_until = now() + interval '5 days'
 where id = 'd7400000-0000-4000-9000-000000000001';
do $t$
begin
  if (select access_warned_at from public.workshop_links where id = 'd7400000-0000-4000-9000-000000000001') is not null then
    raise exception 'an extended end kept the old warning mark, so it would never be warned';
  end if;
end $t$;
update public.workshop_links set access_until = now() + interval '6 hours'
 where id = 'd7400000-0000-4000-9000-000000000001';
select app.expire_partner_access();
do $t$
begin
  if pg_temp.notes('access_ending_partner') <> 2 then
    raise exception 'an end set less than a day away was warned about';
  end if;
end $t$;

-- (e) It runs out: the minute job ends it and each person is told it ran out.
alter table public.workshop_links disable trigger workshop_links_cap_access;
update public.workshop_links set access_until = now() - interval '1 minute'
 where id = 'd7400000-0000-4000-9000-000000000001';
alter table public.workshop_links enable trigger workshop_links_cap_access;
select app.expire_partner_access();
do $t$
begin
  if (select status from public.workshop_links where id = 'd7400000-0000-4000-9000-000000000001') <> 'revoked' then
    raise exception 'the job did not end access that ran out';
  end if;
  if pg_temp.notes('access_ended_partner') <> 2 then
    raise exception 'expected one ended notice for each person, got %', pg_temp.notes('access_ended_partner');
  end if;
  -- Scoped to this suite's people: on CI every suite shares one database.
  if exists (select 1 from public.notifications where template = 'access_ended_partner'
               and user_id in ('d7100000-0000-4000-9000-000000000002', 'd7100000-0000-4000-9000-000000000003')
               and (payload->>'ran_out')::boolean is not true) then
    raise exception 'access that ran out was not told as running out';
  end if;
end $t$;

-- (f) Connected again and ended by the customer: told, and not as running out.
update public.workshop_links set status = 'active', access_until = now() + interval '3 days'
 where id = 'd7400000-0000-4000-9000-000000000001';
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"d7100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
update public.workshop_links set status = 'revoked'
 where workshop_id = 'd7200000-0000-4000-9000-000000000001' and farm_id = 'd7000000-0000-4000-9000-000000000001';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if pg_temp.notes('access_ended_partner') <> 4 then
    raise exception 'the customer ending access did not tell each person once, got %', pg_temp.notes('access_ended_partner');
  end if;
  if (select count(*) from public.notifications where template = 'access_ended_partner'
        and user_id in ('d7100000-0000-4000-9000-000000000002', 'd7100000-0000-4000-9000-000000000003')
        and (payload->>'ran_out')::boolean is false) <> 2 then
    raise exception 'access the customer ended was told as running out';
  end if;
end $t$;

-- (g) The contractor can read their notices under their own session.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"d7100000-0000-4000-9000-000000000002","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if (select count(*) from public.notifications where template in ('access_ending_partner', 'access_ended_partner')) <> 3 then
    raise exception 'the contractor cannot read their own access notices';
  end if;
end $t$;
reset role;

rollback;
\echo 'partner_access_notices: PASS'
