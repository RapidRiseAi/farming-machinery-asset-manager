\set ON_ERROR_STOP on
-- Two people change the same record (20261217090000): a save never silently undoes someone else's
-- newer change, a real clash waits for an owner or a manager, and deciding applies the choice.
--
-- Every audit row written in this transaction carries now() (the transaction's start), so "after the
-- screen was drawn" is a seen time an hour back; "before it" is an audit row written by hand a day back.
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('ed000000-0000-4000-a7e0-000000000001', 'Review farm', 'complete', 'active', 'monthly'),
  ('ed000000-0000-4000-a7e0-000000000002', 'Other farm', 'complete', 'active', 'monthly');
insert into public.billing_subscriptions (farm_id, plan, billing_period, status, current_period_start, current_period_end, next_billing_on)
select f, 'complete', 'monthly', 'active', current_date - 5, current_date + 25, current_date + 26
  from unnest(array['ed000000-0000-4000-a7e0-000000000001', 'ed000000-0000-4000-a7e0-000000000002']::uuid[]) f;
insert into public.workshops (id, name) values ('ed200000-0000-4000-a7e0-000000000001', 'Review workshop');

insert into auth.users (id, email)
select ('ed100000-0000-4000-a7e0-00000000000' || n)::uuid, 'rv' || n || '@review.test' from generate_series(1, 6) n;
insert into public.users (id, farm_id, workshop_id, role, name, email, active) values
  ('ed100000-0000-4000-a7e0-000000000001', 'ed000000-0000-4000-a7e0-000000000001', null, 'owner',    'Owner',    'rv1@review.test', true),
  ('ed100000-0000-4000-a7e0-000000000002', 'ed000000-0000-4000-a7e0-000000000001', null, 'manager',  'Manager',  'rv2@review.test', true),
  ('ed100000-0000-4000-a7e0-000000000003', 'ed000000-0000-4000-a7e0-000000000001', null, 'mechanic', 'Mechanic', 'rv3@review.test', true),
  ('ed100000-0000-4000-a7e0-000000000004', 'ed000000-0000-4000-a7e0-000000000002', null, 'owner',    'Stranger', 'rv4@review.test', true),
  ('ed100000-0000-4000-a7e0-000000000005', null, 'ed200000-0000-4000-a7e0-000000000001', 'workshop', 'Partner A', 'rv5@review.test', true),
  ('ed100000-0000-4000-a7e0-000000000006', null, 'ed200000-0000-4000-a7e0-000000000001', 'workshop', 'Partner B', 'rv6@review.test', true);

insert into public.machines (id, farm_id, name, type, make, model, reg_no, public_token)
select ('ed300000-0000-4000-a7e0-00000000000' || n)::uuid, 'ed000000-0000-4000-a7e0-000000000001',
       'Hilux ' || n, 'bakkie', 'Toyota', 'Hilux', 'CA ' || n, ('ed600000-0000-4000-a7e0-00000000000' || n)::uuid
  from generate_series(1, 7) n;
insert into public.partner_clients (id, workshop_id, name, phone)
values ('ed400000-0000-4000-a7e0-000000000001', 'ed200000-0000-4000-a7e0-000000000001', 'Swartland Vervoer', '021 000 0000');

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select pg_catalog.set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;
-- The page drew its screen an hour ago (or says nothing at all).
create or replace function pg_temp.seen(p_ago interval) returns void language sql as $$
  select pg_catalog.set_config('request.headers', case when p_ago is null then '{}' else
    json_build_object('x-fleetwise-seen', to_char((now() - p_ago) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text end, true);
$$;

-- == 1. Different fields: both stand, nobody is asked ====================================
-- The manager corrects the registration; the owner, from a screen drawn before that, renames it.
select pg_temp.seen(null);
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000002');
update public.machines set reg_no = 'CA 999' where id = 'ed300000-0000-4000-a7e0-000000000001';
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000001');
select pg_temp.seen(interval '1 hour');
-- The owner's form carries every field, the old registration included.
update public.machines set name = 'Farm Hilux', reg_no = 'CA 1' where id = 'ed300000-0000-4000-a7e0-000000000001';
do $$ declare m record; begin
  select name, reg_no into m from public.machines where id = 'ed300000-0000-4000-a7e0-000000000001';
  if m.name <> 'Farm Hilux' then raise exception '1: the owner''s rename was lost (%)', m.name; end if;
  if m.reg_no <> 'CA 999' then raise exception '1: the stale registration undid the manager''s correction (%)', m.reg_no; end if;
  if exists (select 1 from public.edit_conflicts where entity_id = 'ed300000-0000-4000-a7e0-000000000001') then
    raise exception '1: different fields were sent for review';
  end if;
end $$;

-- == 2. Same field, different values: held for a decision ================================
select pg_temp.seen(null);
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000002');
update public.machines set reg_no = 'CA 222' where id = 'ed300000-0000-4000-a7e0-000000000002';
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000003');
select pg_temp.seen(interval '1 hour');
update public.machines set reg_no = 'CA 333', model = 'Hilux 2.8' where id = 'ed300000-0000-4000-a7e0-000000000002';
do $$ declare m record; c record; begin
  select reg_no, model into m from public.machines where id = 'ed300000-0000-4000-a7e0-000000000002';
  if m.reg_no <> 'CA 222' then raise exception '2: the first change did not stay while it waits (%)', m.reg_no; end if;
  if m.model <> 'Hilux 2.8' then raise exception '2: the part nobody else touched was held too (%)', m.model; end if;
  select * into c from public.edit_conflicts where entity_id = 'ed300000-0000-4000-a7e0-000000000002';
  if not found then raise exception '2: no clash recorded'; end if;
  if c.kind <> 'edit' or c.status <> 'open' or c.farm_id <> 'ed000000-0000-4000-a7e0-000000000001' or c.workshop_id is not null then
    raise exception '2: wrong clash row %', row_to_json(c);
  end if;
  if c.about_id <> c.entity_id then raise exception '2: a vehicle''s clash belongs to another screen'; end if;
  if c.fields <> jsonb_build_object('reg_no', jsonb_build_object('base', 'CA 2', 'theirs', 'CA 222', 'mine', 'CA 333')) then
    raise exception '2: wrong fields %', c.fields;
  end if;
  if c.mine_by <> 'ed100000-0000-4000-a7e0-000000000003' or c.theirs_by <> 'ed100000-0000-4000-a7e0-000000000002' then
    raise exception '2: wrong people (mine %, theirs %)', c.mine_by, c.theirs_by;
  end if;
  -- The owner and the manager are asked; the mechanic is told it waits.
  if (select count(*) from public.notifications where template = 'edit_conflict_review' and payload ->> 'conflict_id' = c.id::text
        and user_id in ('ed100000-0000-4000-a7e0-000000000001', 'ed100000-0000-4000-a7e0-000000000002')) <> 2 then
    raise exception '2: the owner and manager were not both asked';
  end if;
  if not exists (select 1 from public.notifications where template = 'edit_conflict_held' and user_id = 'ed100000-0000-4000-a7e0-000000000003'
                   and payload ->> 'conflict_id' = c.id::text) then
    raise exception '2: the mechanic was not told the change waits';
  end if;
end $$;

-- == 3. Same value, no header, own earlier change, a change before the screen: all stand ==
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000001');
select pg_temp.seen(interval '1 hour');
update public.machines set reg_no = 'CA 999' where id = 'ed300000-0000-4000-a7e0-000000000001';   -- already so
select pg_temp.seen(null);
update public.machines set reg_no = 'CA 444' where id = 'ed300000-0000-4000-a7e0-000000000002';   -- no header: as before
select pg_temp.seen(interval '1 hour');
update public.machines set model = 'Mine 1' where id = 'ed300000-0000-4000-a7e0-000000000003';
update public.machines set model = 'Mine 2' where id = 'ed300000-0000-4000-a7e0-000000000003';   -- own change only
insert into public.audit_log (farm_id, user_id, entity, entity_id, action, diff, at)
values ('ed000000-0000-4000-a7e0-000000000001', 'ed100000-0000-4000-a7e0-000000000002', 'machines',
        'ed300000-0000-4000-a7e0-000000000004', 'update',
        jsonb_build_object('old', jsonb_build_object('make', 'Isuzu'), 'new', jsonb_build_object('make', 'Toyota')), now() - interval '1 day');
update public.machines set make = 'Nissan' where id = 'ed300000-0000-4000-a7e0-000000000004';    -- seen after that change
do $$ begin
  if (select reg_no from public.machines where id = 'ed300000-0000-4000-a7e0-000000000002') <> 'CA 444' then
    raise exception '3: a save without a screen time was held';
  end if;
  if (select model from public.machines where id = 'ed300000-0000-4000-a7e0-000000000003') <> 'Mine 2' then
    raise exception '3: a person''s own earlier change counted as someone else''s';
  end if;
  if (select make from public.machines where id = 'ed300000-0000-4000-a7e0-000000000004') <> 'Nissan' then
    raise exception '3: a change the screen already showed counted as a clash';
  end if;
  if (select count(*) from public.edit_conflicts where entity_id in ('ed300000-0000-4000-a7e0-000000000001',
        'ed300000-0000-4000-a7e0-000000000003', 'ed300000-0000-4000-a7e0-000000000004')) <> 0 then
    raise exception '3: something here was sent for review';
  end if;
end $$;

-- == 4. A delete over someone else's newer edit is held ==================================
select pg_temp.seen(null);
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000002');
update public.machines set name = 'Renamed meanwhile' where id = 'ed300000-0000-4000-a7e0-000000000005';
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000001');
select pg_temp.seen(interval '1 hour');
update public.machines set deleted_at = now(), deleted_by = 'ed100000-0000-4000-a7e0-000000000001'
 where id = 'ed300000-0000-4000-a7e0-000000000005';
-- A delete nobody else touched goes through.
update public.machines set deleted_at = now(), deleted_by = 'ed100000-0000-4000-a7e0-000000000001'
 where id = 'ed300000-0000-4000-a7e0-000000000006';
do $$ declare c record; begin
  if (select deleted_at from public.machines where id = 'ed300000-0000-4000-a7e0-000000000005') is not null then
    raise exception '4: the delete went through over a newer edit';
  end if;
  if (select deleted_at from public.machines where id = 'ed300000-0000-4000-a7e0-000000000006') is null then
    raise exception '4: a plain delete was held';
  end if;
  select * into c from public.edit_conflicts where entity_id = 'ed300000-0000-4000-a7e0-000000000005';
  if not found or c.kind <> 'delete' or not (c.fields ? 'name') then raise exception '4: no delete clash recorded'; end if;
end $$;

-- == 5. Who sees and who decides ========================================================
create function public._rv_try(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when insufficient_privilege then
  return 'refused';
end $$;
grant execute on function public._rv_try(text) to public;
select pg_temp.seen(null);
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000004');
set local role authenticated;
do $$ begin
  if exists (select 1 from public.edit_conflicts) then raise exception '5: another farm''s owner sees this farm''s clashes'; end if;
end $$;
reset role;

do $$ declare v uuid; v_out text; begin
  select id into v from public.edit_conflicts where entity_id = 'ed300000-0000-4000-a7e0-000000000002';
  -- The mechanic who made the change sees it but may not decide.
  perform pg_temp.as_user('ed100000-0000-4000-a7e0-000000000003');
  set local role authenticated;
  if not exists (select 1 from public.edit_conflicts where id = v) then raise exception '5: the person whose change waits cannot see it'; end if;
  if public._rv_try(format('select public.resolve_edit_conflict(%L, %L)', v, '{"reg_no":"CA 333"}')) <> 'refused' then
    raise exception '5: a mechanic decided a clash';
  end if;
  perform pg_temp.as_user('ed100000-0000-4000-a7e0-000000000004');
  if public._rv_try(format('select public.resolve_edit_conflict(%L, %L)', v, '{"reg_no":"CA 333"}')) <> 'refused' then
    raise exception '5: another farm''s owner decided a clash';
  end if;
  reset role;
end $$;

-- == 6. Deciding ========================================================================
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000001');
select pg_temp.seen(interval '1 hour');
do $$ declare v uuid; v_d uuid; v_out text; begin
  select id into v from public.edit_conflicts where entity_id = 'ed300000-0000-4000-a7e0-000000000002';
  v_out := public.resolve_edit_conflict(v, '{"reg_no":"CA 333"}');
  if v_out <> 'resolved' then raise exception '6: %', v_out; end if;
  if (select reg_no from public.machines where id = 'ed300000-0000-4000-a7e0-000000000002') <> 'CA 333' then
    raise exception '6: the chosen value was not applied';
  end if;
  if (select status from public.edit_conflicts where id = v) <> 'resolved' then raise exception '6: still open'; end if;
  if public.resolve_edit_conflict(v, '{"reg_no":"CA 1"}') <> 'already-decided' then raise exception '6: decided twice'; end if;
  -- The decision itself is never held as a new clash, though the screen is an hour old.
  if (select count(*) from public.edit_conflicts where entity_id = 'ed300000-0000-4000-a7e0-000000000002') <> 1 then
    raise exception '6: the decision made a clash of its own';
  end if;
  if (select count(*) from public.notifications where template = 'edit_conflict_decided' and payload ->> 'conflict_id' = v::text) <> 2 then
    raise exception '6: both people were not told';
  end if;

  select id into v_d from public.edit_conflicts where entity_id = 'ed300000-0000-4000-a7e0-000000000005';
  if public.resolve_edit_conflict(v_d, '{"$delete":true}') <> 'resolved' then raise exception '6: delete'; end if;
  if (select deleted_at from public.machines where id = 'ed300000-0000-4000-a7e0-000000000005') is null then
    raise exception '6: choosing delete did not delete';
  end if;
end $$;

-- == 7. A partner's record belongs to the partner =======================================
select pg_temp.seen(null);
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000005');
update public.partner_clients set phone = '021 111 1111' where id = 'ed400000-0000-4000-a7e0-000000000001';
select pg_temp.as_user('ed100000-0000-4000-a7e0-000000000006');
select pg_temp.seen(interval '1 hour');
update public.partner_clients set phone = '021 222 2222' where id = 'ed400000-0000-4000-a7e0-000000000001';
do $$ declare c record; begin
  select * into c from public.edit_conflicts where entity_id = 'ed400000-0000-4000-a7e0-000000000001';
  if not found then raise exception '7: no clash on a partner record'; end if;
  if c.workshop_id <> 'ed200000-0000-4000-a7e0-000000000001' or c.farm_id is not null then raise exception '7: wrong owner %', row_to_json(c); end if;
  if (select phone from public.partner_clients where id = 'ed400000-0000-4000-a7e0-000000000001') <> '021 111 1111' then
    raise exception '7: the first change did not stay';
  end if;
  perform pg_temp.as_user('ed100000-0000-4000-a7e0-000000000005');
  if public.resolve_edit_conflict(c.id, '{"phone":"021 333 3333"}') <> 'resolved' then raise exception '7: decide'; end if;
  if (select phone from public.partner_clients where id = 'ed400000-0000-4000-a7e0-000000000001') <> '021 333 3333' then
    raise exception '7: a typed value was not applied';
  end if;
end $$;

rollback;
\echo 'edit_review: PASS'
