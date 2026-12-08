\set ON_ERROR_STOP on
-- Partner access that ends (20261208150000): seven days at most for a contractor that is not
-- an approved FLEETWISE partner, no end for one that is, and access stops at the end even
-- before the minute job marks the link revoked.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('a7000000-0000-4000-9000-000000000001', 'Expiry farm', 'complete', 'active', 'monthly');
insert into public.workshops (id, name, kind) values
  ('a7200000-0000-4000-9000-000000000001', 'Temp Contractor', 'mechanic');
insert into public.workshops (id, name, kind, partner_approved_at) values
  ('a7200000-0000-4000-9000-000000000002', 'Approved Partner', 'mechanic', now() - interval '30 days');
insert into auth.users (id, email) values
  ('a7100000-0000-4000-9000-000000000001', 'owner@expiry.test'),
  ('a7100000-0000-4000-9000-000000000002', 'temp@contractor.test'),
  ('a7100000-0000-4000-9000-000000000003', 'partner@approved.test'),
  ('a7100000-0000-4000-9000-000000000004', 'admin@expiry.test');
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('a7100000-0000-4000-9000-000000000001', 'a7000000-0000-4000-9000-000000000001', null, 'owner', 'Owner', 'owner@expiry.test', true),
  ('a7100000-0000-4000-9000-000000000002', null, 'a7200000-0000-4000-9000-000000000001', 'workshop', 'Temp', 'temp@contractor.test', true),
  ('a7100000-0000-4000-9000-000000000003', null, 'a7200000-0000-4000-9000-000000000002', 'workshop', 'Partner', 'partner@approved.test', true),
  ('a7100000-0000-4000-9000-000000000004', null, null, 'rr_admin', 'Admin', 'admin@expiry.test', true);
insert into public.partners (id, farm_id, name, kind, workshop_id) values
  ('a7300000-0000-4000-9000-000000000001', 'a7000000-0000-4000-9000-000000000001', 'Temp Contractor', 'mechanic',
   'a7200000-0000-4000-9000-000000000001');

-- (a) Shape and grants.
do $t$
begin
  if has_function_privilege('authenticated', 'app.expire_partner_access()', 'EXECUTE')
     or has_function_privilege('anon', 'app.expire_partner_access()', 'EXECUTE')
     or has_function_privilege('service_role', 'app.expire_partner_access()', 'EXECUTE') then
    raise exception 'expire_partner_access is callable from the API';
  end if;
  if has_function_privilege('authenticated', 'app.workshop_link_cap_access()', 'EXECUTE')
     or has_function_privilege('anon', 'app.workshop_guard_partner_approval()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.workshop_partner_approval_withdrawn()', 'EXECUTE') then
    raise exception 'a partner-expiry trigger function is callable from the API';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'workshop_links_cap_access' and not tgisinternal)
     or not exists (select 1 from pg_trigger where tgname = 'workshops_guard_partner_approval' and not tgisinternal) then
    raise exception 'a partner-expiry trigger is missing';
  end if;
  begin
    insert into public.partner_invites (farm_id, partner_id, token_hash, code_hash, expires_at, access_days)
    values ('a7000000-0000-4000-9000-000000000001', 'a7300000-0000-4000-9000-000000000001',
            'tok-zero', 'code-zero', now() + interval '7 days', 0);
    raise exception 'an invite for zero days was accepted';
  exception when check_violation then null;
  end;
end $t$;

-- (b) A contractor that is not an approved partner: seven days at most.
insert into public.workshop_links (id, workshop_id, farm_id, status, see_all_vehicles) values
  ('a7400000-0000-4000-9000-000000000001', 'a7200000-0000-4000-9000-000000000001',
   'a7000000-0000-4000-9000-000000000001', 'active', true);
do $t$
declare v timestamptz;
begin
  select access_until into v from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001';
  if v is distinct from now() + interval '7 days' then raise exception 'no end given: % (want seven days)', v; end if;

  update public.workshop_links set access_until = now() + interval '30 days'
   where id = 'a7400000-0000-4000-9000-000000000001';
  select access_until into v from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001';
  if v is distinct from now() + interval '7 days' then raise exception 'thirty days was not capped: %', v; end if;

  update public.workshop_links set access_until = now() + interval '3 days'
   where id = 'a7400000-0000-4000-9000-000000000001';
  select access_until into v from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001';
  if v is distinct from now() + interval '3 days' then raise exception 'three days was changed: %', v; end if;

  -- Changing what they may see leaves the end alone.
  update public.workshop_links set see_costs = true where id = 'a7400000-0000-4000-9000-000000000001';
  select access_until into v from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001';
  if v is distinct from now() + interval '3 days' then raise exception 'a grant change moved the end: %', v; end if;

  begin
    update public.workshop_links set access_until = now() - interval '1 hour'
     where id = 'a7400000-0000-4000-9000-000000000001';
    raise exception 'an end in the past was accepted';
  exception when sqlstate '22023' then null;
  end;
end $t$;

-- (c) An approved FLEETWISE partner: no end, or any end the farm picks.
insert into public.workshop_links (id, workshop_id, farm_id, status) values
  ('a7400000-0000-4000-9000-000000000002', 'a7200000-0000-4000-9000-000000000002',
   'a7000000-0000-4000-9000-000000000001', 'active');
do $t$
declare v timestamptz;
begin
  select access_until into v from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000002';
  if v is not null then raise exception 'an approved partner was given an end: %', v; end if;
  update public.workshop_links set access_until = now() + interval '90 days'
   where id = 'a7400000-0000-4000-9000-000000000002';
  select access_until into v from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000002';
  if v is distinct from now() + interval '90 days' then raise exception 'ninety days for a partner was changed: %', v; end if;
  update public.workshop_links set access_until = null where id = 'a7400000-0000-4000-9000-000000000002';
end $t$;

-- (d) The farm sets how long, through its own login.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"a7100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
update public.workshop_links set access_until = now() + interval '2 days'
 where workshop_id = 'a7200000-0000-4000-9000-000000000001'
   and farm_id = 'a7000000-0000-4000-9000-000000000001';
reset role;
do $t$
begin
  if (select access_until from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001')
     is distinct from now() + interval '2 days' then
    raise exception 'the owner could not set how long';
  end if;
end $t$;

-- (e) Inside the end, the contractor reaches the farm.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"a7100000-0000-4000-9000-000000000002","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if not app.has_farm_access('a7000000-0000-4000-9000-000000000001') then raise exception 'live link: no farm access'; end if;
  if 'a7000000-0000-4000-9000-000000000001'::uuid not in (select app.accessible_farm_ids()) then
    raise exception 'live link: farm not listed';
  end if;
  if not app.partner_scope('a7000000-0000-4000-9000-000000000001', 'vehicles') then
    raise exception 'live link: the vehicles grant does not hold';
  end if;
end $t$;
reset role;

-- Past the end (set behind the trigger's back, as time passing would), before the job runs.
alter table public.workshop_links disable trigger workshop_links_cap_access;
update public.workshop_links set access_until = now() - interval '1 minute'
 where id = 'a7400000-0000-4000-9000-000000000001';
alter table public.workshop_links enable trigger workshop_links_cap_access;

select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"a7100000-0000-4000-9000-000000000002","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if app.has_farm_access('a7000000-0000-4000-9000-000000000001') then raise exception 'ended link: still has farm access'; end if;
  if 'a7000000-0000-4000-9000-000000000001'::uuid in (select app.accessible_farm_ids()) then
    raise exception 'ended link: farm still listed';
  end if;
  if app.partner_scope('a7000000-0000-4000-9000-000000000001', 'vehicles') then
    raise exception 'ended link: the vehicles grant still holds';
  end if;
end $t$;
reset role;

-- The approved partner on the same farm is untouched.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"a7100000-0000-4000-9000-000000000003","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if not app.has_farm_access('a7000000-0000-4000-9000-000000000001') then raise exception 'approved partner lost access'; end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);

-- (f) The minute job marks it revoked and closes the contractor's open link.
insert into public.partner_invites (id, farm_id, partner_id, token_hash, code_hash, expires_at, access_days) values
  ('a7500000-0000-4000-9000-000000000001', 'a7000000-0000-4000-9000-000000000001',
   'a7300000-0000-4000-9000-000000000001', 'tok-exp', 'code-exp', now() + interval '7 days', 3);
do $t$
declare n integer;
begin
  n := app.expire_partner_access();
  if n <> 1 then raise exception 'expire_partner_access ended % links, expected 1', n; end if;
  if (select status::text from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001') <> 'revoked' then
    raise exception 'the ended link is not revoked';
  end if;
  if (select status::text from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000002') <> 'active' then
    raise exception 'the approved partner was revoked';
  end if;
  if (select revoked_at from public.partner_invites where id = 'a7500000-0000-4000-9000-000000000001') is null then
    raise exception 'the contractor''s open link was left open';
  end if;
  if app.expire_partner_access() <> 0 then raise exception 'a second run ended more links'; end if;
end $t$;

-- (g) Opened again, a stale end is not carried over: seven days from now.
update public.workshop_links set status = 'active' where id = 'a7400000-0000-4000-9000-000000000001';
do $t$
begin
  if (select access_until from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001')
     is distinct from now() + interval '7 days' then
    raise exception 'reopened link: %', (select access_until from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001');
  end if;
end $t$;

-- (h) Only Rapid Rise approves a partner. The contractor may edit its own workshop, not this.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"a7100000-0000-4000-9000-000000000002","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  begin
    update public.workshops set partner_approved_at = now() where id = 'a7200000-0000-4000-9000-000000000001';
    raise exception 'a contractor approved itself';
  exception when insufficient_privilege then null;
  end;
  -- Its other details still save.
  update public.workshops set area = 'Lowveld' where id = 'a7200000-0000-4000-9000-000000000001';
end $t$;
reset role;

select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"a7100000-0000-4000-9000-000000000004","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
update public.workshops set partner_approved_at = now() where id = 'a7200000-0000-4000-9000-000000000001';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if (select partner_approved_at from public.workshops where id = 'a7200000-0000-4000-9000-000000000001') is null then
    raise exception 'Rapid Rise could not approve a partner';
  end if;
  -- Now approved: a longer end stands.
  update public.workshop_links set access_until = now() + interval '60 days'
   where id = 'a7400000-0000-4000-9000-000000000001';
  if (select access_until from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000001')
     is distinct from now() + interval '60 days' then
    raise exception 'an approved partner was still capped';
  end if;
end $t$;

-- (i) Approval withdrawn: every open link of that workshop ends within seven days.
update public.workshops set partner_approved_at = null where id = 'a7200000-0000-4000-9000-000000000002';
do $t$
begin
  if (select access_until from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000002')
     is distinct from now() + interval '7 days' then
    raise exception 'withdrawn approval left %', (select access_until from public.workshop_links where id = 'a7400000-0000-4000-9000-000000000002');
  end if;
end $t$;

rollback;
