-- Announcements (20261209230000). Prefix cg. Every check is scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into public.farms(id,name,plan,status) values ('d2000000-0000-4000-8000-000000000001','CG farm','professional','active');
insert into public.workshops(id,name) values ('d2200000-0000-4000-8000-000000000001','CG partner');
insert into auth.users(id,email) values
 ('d2100000-0000-4000-8000-000000000001','cg.owner@example.test'),
 ('d2100000-0000-4000-8000-000000000002','cg.driver@example.test'),
 ('d2100000-0000-4000-8000-000000000003','cg.partner@example.test'),
 ('d2100000-0000-4000-8000-000000000004','cg.admin@example.test'),
 ('d2100000-0000-4000-8000-000000000005','cg.mechanic@example.test');
insert into public.users(id,farm_id,role,name,workshop_id) values
 ('d2100000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','owner','CG Owner',null),
 ('d2100000-0000-4000-8000-000000000002','d2000000-0000-4000-8000-000000000001','operator','CG Driver',null),
 ('d2100000-0000-4000-8000-000000000003',null,'workshop','CG Partner','d2200000-0000-4000-8000-000000000001'),
 ('d2100000-0000-4000-8000-000000000004',null,'rr_admin','CG Admin',null),
 ('d2100000-0000-4000-8000-000000000005','d2000000-0000-4000-8000-000000000001','mechanic','CG Mechanic',null);

create temp table cg_ids (audience text, id uuid);
grant all on cg_ids to authenticated;

select set_config('request.jwt.claims','{"sub":"d2100000-0000-4000-8000-000000000004","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
insert into cg_ids select 'everyone', public.send_announcement('CG new reports', 'Monthly reports are here.', 'everyone', '/reports');
insert into cg_ids select 'partners', public.send_announcement('CG partner news', '', 'partners');
insert into cg_ids select 'drivers', public.send_announcement('CG driver news', '', 'drivers');
insert into cg_ids select 'farm_admins', public.send_announcement('CG owner news', '', 'farm_admins');
do $$ declare ok boolean := false; begin
  begin perform public.send_announcement('CG bad link', '', 'everyone', 'https://evil.example'); exception when check_violation then ok := true; end;
  if not ok then raise exception 'CG FAIL: an announcement linked off the site'; end if;
  ok := false;
  begin perform public.send_announcement('CG sneaky link', '', 'everyone', '//evilexample'); exception when check_violation then ok := true; end;
  if not ok then raise exception 'CG FAIL: an announcement linked to //host, another site'; end if;
end $$;
reset role;

-- (a) Each group reached exactly its people, never Rapid Rise.
do $$
declare
  who text;
  expect text[];
begin
  for who, expect in values
    ('everyone',    array['CG Driver','CG Mechanic','CG Owner','CG Partner']),
    ('partners',    array['CG Partner']),
    ('drivers',     array['CG Driver']),
    ('farm_admins', array['CG Owner'])
  loop
    if (select array_agg(u.name order by u.name)
          from public.notifications n join public.users u on u.id = n.user_id
         where n.template = 'announcement' and n.payload->>'announcement_id' = (select id::text from cg_ids where audience = who)
           and u.name like 'CG %') is distinct from expect then
      raise exception 'CG FAIL: "%" reached the wrong people', who;
    end if;
  end loop;
end $$;

-- (b) Anyone signed in reads the list; only Rapid Rise sends.
select set_config('request.jwt.claims','{"sub":"d2100000-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
do $$ declare ok boolean := false; begin
  if not exists (select 1 from public.announcements where title = 'CG new reports') then raise exception 'CG FAIL: a driver cannot read announcements'; end if;
  begin perform public.send_announcement('CG from a driver', '', 'everyone'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'CG FAIL: a driver sent an announcement'; end if;
  ok := false;
  begin insert into public.announcements(title) values ('CG direct'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'CG FAIL: the table took a direct insert'; end if;
end $$;
reset role;

-- (c) The count is recorded.
do $$ begin
  if (select sent_count from public.announcements where title = 'CG partner news') < 1 then
    raise exception 'CG FAIL: the reach was not recorded';
  end if;
end $$;

rollback;
\echo 'announcements: PASS'
