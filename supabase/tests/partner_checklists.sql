-- A partner writes checklists for a business it works for; the business accepts them (20261216110000).
-- Prefix c4ec. Every check is scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

create function pg_temp.login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.raises(p_sql text, p_like text) returns boolean language plpgsql as $$
begin execute p_sql; return false; exception when others then return sqlerrm like p_like; end $$;
grant execute on function pg_temp.login(uuid) to authenticated;
grant execute on function pg_temp.raises(text, text) to authenticated;

insert into public.farms(id,name,plan,status) values
 ('c4ec0000-0000-4000-8000-000000000001','Checklist farm','professional','active'),
 ('c4ec0000-0000-4000-8000-000000000002','Farm the partner does not reach','professional','active');
insert into public.workshops(id,name) values
 ('c4ec2000-0000-4000-8000-000000000001','Checklist partner'),
 ('c4ec2000-0000-4000-8000-000000000002','Other partner');
insert into public.workshop_links(farm_id,workshop_id,status) values
 ('c4ec0000-0000-4000-8000-000000000001','c4ec2000-0000-4000-8000-000000000001','active'),
 ('c4ec0000-0000-4000-8000-000000000001','c4ec2000-0000-4000-8000-000000000002','active');
insert into auth.users(id,email) values
 ('c4ec1000-0000-4000-8000-000000000001','c4ec.owner@example.test'),
 ('c4ec1000-0000-4000-8000-000000000002','c4ec.partner@example.test'),
 ('c4ec1000-0000-4000-8000-000000000003','c4ec.other@example.test'),
 ('c4ec1000-0000-4000-8000-000000000004','c4ec.mechanic@example.test');
insert into public.users(id,farm_id,role,name,workshop_id,active) values
 ('c4ec1000-0000-4000-8000-000000000001','c4ec0000-0000-4000-8000-000000000001','owner','C4 owner',null,true),
 ('c4ec1000-0000-4000-8000-000000000002',null,'workshop','C4 partner','c4ec2000-0000-4000-8000-000000000001',true),
 ('c4ec1000-0000-4000-8000-000000000003',null,'workshop','C4 other partner','c4ec2000-0000-4000-8000-000000000002',true),
 ('c4ec1000-0000-4000-8000-000000000004','c4ec0000-0000-4000-8000-000000000001','mechanic','C4 mechanic',null,true);

set local role authenticated;

-- (a) The partner writes a checklist for the business it works for, flagged as its own.
select pg_temp.login('c4ec1000-0000-4000-8000-000000000002');
insert into public.checklist_templates(id,farm_id,workshop_id,name,created_by,accepted_at) values
 ('c4ec3000-0000-4000-8000-000000000001','c4ec0000-0000-4000-8000-000000000001','c4ec2000-0000-4000-8000-000000000001',
  'C4 brake check','c4ec1000-0000-4000-8000-000000000002', now());
insert into public.checklist_template_fields(template_id,farm_id,sort_order,field_type,label) values
 ('c4ec3000-0000-4000-8000-000000000001','c4ec0000-0000-4000-8000-000000000001',0,'checkbox','C4 pads above 3 mm');
do $$ begin
  if (select accepted_at from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000001') is not null then
    raise exception 'PARTNER CHECKLISTS FAIL: a partner''s checklist was born accepted';
  end if;
  if (select count(*) from public.checklist_template_fields where template_id = 'c4ec3000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'PARTNER CHECKLISTS FAIL: the partner cannot read the field it wrote';
  end if;
end $$;
-- It changes it while the business has not accepted it.
update public.checklist_templates set name = 'C4 brake check (rear too)' where id = 'c4ec3000-0000-4000-8000-000000000001';
delete from public.checklist_template_fields where template_id = 'c4ec3000-0000-4000-8000-000000000001';
insert into public.checklist_template_fields(template_id,farm_id,sort_order,field_type,label) values
 ('c4ec3000-0000-4000-8000-000000000001','c4ec0000-0000-4000-8000-000000000001',0,'checkbox','C4 front pads'),
 ('c4ec3000-0000-4000-8000-000000000001','c4ec0000-0000-4000-8000-000000000001',1,'checkbox','C4 rear pads');
do $$ begin
  if (select name from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000001') <> 'C4 brake check (rear too)'
     or (select count(*) from public.checklist_template_fields where template_id = 'c4ec3000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'PARTNER CHECKLISTS FAIL: the partner could not change its own unaccepted checklist';
  end if;
end $$;

-- (b) Not for a business it does not reach, not as another partner, and not as the business's own.
do $$ begin
  if not pg_temp.raises($q$insert into public.checklist_templates(farm_id,workshop_id,name) values
      ('c4ec0000-0000-4000-8000-000000000002','c4ec2000-0000-4000-8000-000000000001','C4 elsewhere')$q$, '%row-level security%') then
    raise exception 'PARTNER CHECKLISTS FAIL: a partner wrote a checklist for a business it does not reach';
  end if;
  if not pg_temp.raises($q$insert into public.checklist_templates(farm_id,workshop_id,name) values
      ('c4ec0000-0000-4000-8000-000000000001','c4ec2000-0000-4000-8000-000000000002','C4 in the other''s name')$q$, '%row-level security%') then
    raise exception 'PARTNER CHECKLISTS FAIL: a partner wrote a checklist in another partner''s name';
  end if;
  if not pg_temp.raises($q$insert into public.checklist_templates(farm_id,name) values
      ('c4ec0000-0000-4000-8000-000000000001','C4 unflagged')$q$, '%row-level security%') then
    raise exception 'PARTNER CHECKLISTS FAIL: a partner wrote an unflagged business checklist';
  end if;
  if not pg_temp.raises($q$insert into public.checklist_templates(farm_id,workshop_id,name) values
      (null,'c4ec2000-0000-4000-8000-000000000001','C4 global')$q$, '%') then
    raise exception 'PARTNER CHECKLISTS FAIL: a partner wrote a library checklist';
  end if;
end $$;

-- (c) It cannot accept its own checklist.
do $$ begin
  if not pg_temp.raises($q$update public.checklist_templates set accepted_at = now() where id = 'c4ec3000-0000-4000-8000-000000000001'$q$, '%checklist-accept-owner%') then
    raise exception 'PARTNER CHECKLISTS FAIL: the partner was not told it cannot accept its own checklist';
  end if;
end $$;
reset role;
do $$ begin
  if (select accepted_at from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000001') is not null then
    raise exception 'PARTNER CHECKLISTS FAIL: the partner accepted its own checklist';
  end if;
end $$;
set local role authenticated;

-- (d) Another partner of the same business sees it (it is the business's list) but cannot change it.
select pg_temp.login('c4ec1000-0000-4000-8000-000000000003');
update public.checklist_templates set name = 'C4 taken over' where id = 'c4ec3000-0000-4000-8000-000000000001';
delete from public.checklist_template_fields where template_id = 'c4ec3000-0000-4000-8000-000000000001';
reset role;
do $$ begin
  if (select name from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000001') <> 'C4 brake check (rear too)'
     or (select count(*) from public.checklist_template_fields where template_id = 'c4ec3000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'PARTNER CHECKLISTS FAIL: another partner changed a partner''s checklist';
  end if;
end $$;
set local role authenticated;

-- (e) A mechanic of the business cannot accept it; the owner can, and it is stamped by the database.
select pg_temp.login('c4ec1000-0000-4000-8000-000000000004');
do $$ begin
  if not pg_temp.raises($q$update public.checklist_templates set accepted_at = now() where id = 'c4ec3000-0000-4000-8000-000000000001'$q$, '%checklist-accept-owner%') then
    raise exception 'PARTNER CHECKLISTS FAIL: a mechanic accepted a partner''s checklist';
  end if;
end $$;
select pg_temp.login('c4ec1000-0000-4000-8000-000000000001');
update public.checklist_templates set accepted_at = '2000-01-01' where id = 'c4ec3000-0000-4000-8000-000000000001';
reset role;
do $$ begin
  if (select accepted_at::date = (now() at time zone 'utc')::date and accepted_by = 'c4ec1000-0000-4000-8000-000000000001'
        from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000001') is not true then
    raise exception 'PARTNER CHECKLISTS FAIL: accepting is not stamped with the time and the owner';
  end if;
end $$;
set local role authenticated;

-- (f) Accepted, it is the business's for good: the partner neither changes nor removes it, and the
-- partner flag cannot be wiped off it.
select pg_temp.login('c4ec1000-0000-4000-8000-000000000002');
update public.checklist_templates set name = 'C4 changed after', deleted_at = now() where id = 'c4ec3000-0000-4000-8000-000000000001';
delete from public.checklist_template_fields where template_id = 'c4ec3000-0000-4000-8000-000000000001';
reset role;
do $$ begin
  if (select name from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000001') <> 'C4 brake check (rear too)'
     or (select deleted_at from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000001') is not null
     or (select count(*) from public.checklist_template_fields where template_id = 'c4ec3000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'PARTNER CHECKLISTS FAIL: the partner changed or removed an accepted checklist';
  end if;
end $$;
set local role authenticated;
select pg_temp.login('c4ec1000-0000-4000-8000-000000000001');
do $$ begin
  if not pg_temp.raises($q$update public.checklist_templates set workshop_id = null where id = 'c4ec3000-0000-4000-8000-000000000001'$q$, '%checklist-partner-fixed%') then
    raise exception 'PARTNER CHECKLISTS FAIL: the partner flag was wiped off a checklist';
  end if;
end $$;
-- The partner still reads it, to fill it in.
select pg_temp.login('c4ec1000-0000-4000-8000-000000000002');
do $$ begin
  if not exists (select 1 from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000001') then
    raise exception 'PARTNER CHECKLISTS FAIL: the partner can no longer read the accepted checklist to fill it in';
  end if;
end $$;

-- (g) A second, unaccepted one: the partner removes it; the business can remove one too.
insert into public.checklist_templates(id,farm_id,workshop_id,name) values
 ('c4ec3000-0000-4000-8000-000000000002','c4ec0000-0000-4000-8000-000000000001','c4ec2000-0000-4000-8000-000000000001','C4 tyre check'),
 ('c4ec3000-0000-4000-8000-000000000003','c4ec0000-0000-4000-8000-000000000001','c4ec2000-0000-4000-8000-000000000001','C4 lights check');
update public.checklist_templates set deleted_at = now(), deleted_by = 'c4ec1000-0000-4000-8000-000000000002'
 where id = 'c4ec3000-0000-4000-8000-000000000002';
select pg_temp.login('c4ec1000-0000-4000-8000-000000000001');
update public.checklist_templates set deleted_at = now(), deleted_by = 'c4ec1000-0000-4000-8000-000000000001'
 where id = 'c4ec3000-0000-4000-8000-000000000003';
reset role;
do $$ begin
  if (select count(*) from public.checklist_templates where id in ('c4ec3000-0000-4000-8000-000000000002','c4ec3000-0000-4000-8000-000000000003') and deleted_at is not null) <> 2 then
    raise exception 'PARTNER CHECKLISTS FAIL: a partner''s unaccepted checklist could not be removed by the partner or the business';
  end if;
end $$;

-- (h) A partner whose link ended no longer changes its unaccepted checklist.
insert into public.checklist_templates(id,farm_id,workshop_id,name) values
 ('c4ec3000-0000-4000-8000-000000000004','c4ec0000-0000-4000-8000-000000000001','c4ec2000-0000-4000-8000-000000000001','C4 before the end');
update public.workshop_links set status = 'revoked'
 where farm_id = 'c4ec0000-0000-4000-8000-000000000001' and workshop_id = 'c4ec2000-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.login('c4ec1000-0000-4000-8000-000000000002');
update public.checklist_templates set name = 'C4 after the end' where id = 'c4ec3000-0000-4000-8000-000000000004';
reset role;
do $$ begin
  if (select name from public.checklist_templates where id = 'c4ec3000-0000-4000-8000-000000000004') <> 'C4 before the end' then
    raise exception 'PARTNER CHECKLISTS FAIL: a partner changed a checklist after its access ended';
  end if;
end $$;

\echo 'partner_checklists: PASS'
rollback;
