-- The admin's activity figures say what people really do (20261209210000). Prefix ce.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

-- The platform's figures before this suite's people exist (CI shares one database).
create temp table ce_before as select 0 as people, 0 as signed_in_7d, 0 as signed_in_30d, 0 as new_30d;
grant all on ce_before to authenticated;
insert into auth.users(id,email) values ('ce100000-0000-4000-8000-000000000009','ce.admin@example.test');
insert into public.users(id,farm_id,role,name) values ('ce100000-0000-4000-8000-000000000009',null,'rr_admin','CE Admin');
select set_config('request.jwt.claims','{"sub":"ce100000-0000-4000-8000-000000000009","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $$ declare r record; begin
  select * into r from public.admin_platform_people();
  update ce_before set people = r.people, signed_in_7d = r.signed_in_7d, signed_in_30d = r.signed_in_30d, new_30d = r.new_30d;
end $$;
reset role;

insert into public.farms(id,name,plan,status) values
 ('ce000000-0000-4000-8000-000000000001','CE fuel farm','professional','active'),
 ('ce000000-0000-4000-8000-000000000002','CE home farm','professional','active');
insert into public.workshops(id,name) values ('ce200000-0000-4000-8000-000000000001','CE partner');
insert into auth.users(id,email,last_sign_in_at) values
 ('ce100000-0000-4000-8000-000000000001','ce.owner@example.test', now() - interval '2 days'),
 ('ce100000-0000-4000-8000-000000000002','ce.manager@example.test', now() - interval '20 days'),
 ('ce100000-0000-4000-8000-000000000003','ce.partner@example.test', now() - interval '3 hours'),
 ('ce100000-0000-4000-8000-000000000004','ce.tester@example.test', now() - interval '1 hour');
insert into public.users(id,farm_id,role,name,workshop_id,is_test) values
 ('ce100000-0000-4000-8000-000000000001','ce000000-0000-4000-8000-000000000001','owner','CE Owner',null,false),
 -- Home farm is the other one; works on the fuel farm through a membership.
 ('ce100000-0000-4000-8000-000000000002','ce000000-0000-4000-8000-000000000002','manager','CE Manager',null,false),
 ('ce100000-0000-4000-8000-000000000003',null,'workshop','CE Partner','ce200000-0000-4000-8000-000000000001',false);
-- Never counted as people: a second Rapid Rise admin, and a test account on a test farm.
insert into public.farms(id,name,plan,status,is_test) values
 ('ce000000-0000-4000-8000-000000000003','CE test farm','professional','active',true);
insert into auth.users(id,email,last_sign_in_at) values
 ('ce100000-0000-4000-8000-000000000008','ce.admin2@example.test', now() - interval '1 hour');
insert into public.users(id,farm_id,role,name,is_test) values
 ('ce100000-0000-4000-8000-000000000008',null,'rr_admin','CE Admin two',false),
 ('ce100000-0000-4000-8000-000000000004','ce000000-0000-4000-8000-000000000003','owner','CE Tester',true);
insert into public.user_farm_memberships(user_id,farm_id,role) values
 ('ce100000-0000-4000-8000-000000000002','ce000000-0000-4000-8000-000000000001','manager');
insert into public.machines(id,farm_id,name,type,meter_type,status) values
 ('ce300000-0000-4000-8000-000000000001','ce000000-0000-4000-8000-000000000001','CE tractor','tractor','hours','active');

-- The owner records a reading: no job card, no fault, only an ordinary day's record.
select set_config('request.jwt.claims','{"sub":"ce100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
update public.machines set name = 'CE tractor (blue)' where id = 'ce300000-0000-4000-8000-000000000001';
reset role;

-- (a) Rapid Rise: the fuel farm is seen, counts its member, and who changed something.
select set_config('request.jwt.claims','{"sub":"ce100000-0000-4000-8000-000000000009","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $$ declare r record; begin
  select * into r from public.admin_farm_activity(now() - interval '30 days') where farm_id = 'ce000000-0000-4000-8000-000000000001';
  if r.last_activity is not null then raise exception 'CE FAIL: last_activity changed meaning (job cards and faults only)'; end if;
  if r.last_seen is null then raise exception 'CE FAIL: a farm that records every day reads as never seen'; end if;
  if r.active_users <> 2 then raise exception 'CE FAIL: the fuel farm has % active people (owner + member = 2)', r.active_users; end if;
  if r.people_active_7d <> 1 then raise exception 'CE FAIL: % people changed something this week (the owner: 1)', r.people_active_7d; end if;

  -- (b) Sign-ins, per farm and per partner business, real people only.
  select * into r from public.admin_people_signins() where farm_id = 'ce000000-0000-4000-8000-000000000001';
  if r.people <> 2 or r.signed_in_7d <> 1 or r.signed_in_30d <> 2 then
    raise exception 'CE FAIL: fuel farm sign-ins %/%/% (2 people, 1 this week, 2 this month)', r.people, r.signed_in_7d, r.signed_in_30d;
  end if;
  select * into r from public.admin_people_signins() where workshop_id = 'ce200000-0000-4000-8000-000000000001';
  if r.people <> 1 or r.signed_in_7d <> 1 then raise exception 'CE FAIL: the partner''s sign-ins are wrong'; end if;

  -- (c) The platform's figures moved by exactly this suite's real people (the tester and the
  -- admin are not counted).
  select * into r from public.admin_platform_people();
  if r.people - (select people from ce_before) <> 3 then
    raise exception 'CE FAIL: the platform gained % people (3 real ones were added)', r.people - (select people from ce_before);
  end if;
  if r.signed_in_7d - (select signed_in_7d from ce_before) <> 2 or r.signed_in_30d - (select signed_in_30d from ce_before) <> 3 then
    raise exception 'CE FAIL: platform sign-ins moved by %/% (2 this week, 3 this month)',
      r.signed_in_7d - (select signed_in_7d from ce_before), r.signed_in_30d - (select signed_in_30d from ce_before);
  end if;
  if r.active_7d < 1 then raise exception 'CE FAIL: nobody changed anything this week'; end if;
end $$;
reset role;

-- (d) Nobody else reads the platform's or the sign-in figures.
select set_config('request.jwt.claims','{"sub":"ce100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin perform * from public.admin_platform_people(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'CE FAIL: a farm owner read the platform''s figures'; end if;
  if exists (select 1 from public.admin_people_signins()) then raise exception 'CE FAIL: a farm owner read sign-in figures'; end if;
  -- The owner still reads their own farm's activity, as before.
  if (select count(*) from public.admin_farm_activity(now() - interval '30 days')) <> 1 then
    raise exception 'CE FAIL: the owner no longer reads (only) their own farm''s activity';
  end if;
end $$;
reset role;

rollback;
\echo 'admin_activity_truth: PASS'
