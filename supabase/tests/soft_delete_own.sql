-- A person can soft-delete what they may change, and the row stays hidden afterwards
-- (20261206140000).
\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claims','',true);
insert into public.farms(id,name,status,plan) values
 ('cf000000-0000-4000-9000-0000000006a1','Deletes','active','complete'),
 ('cf000000-0000-4000-9000-0000000006b1','Another farm','active','complete');
insert into auth.users(id,email) values
 ('cf100000-0000-4000-9000-0000000006a1','del-owner@example.test'),
 ('cf100000-0000-4000-9000-0000000006b1','del-other@example.test');
insert into public.users(id,farm_id,role,name,email) values
 ('cf100000-0000-4000-9000-0000000006a1','cf000000-0000-4000-9000-0000000006a1','owner','Owner','del-owner@example.test'),
 ('cf100000-0000-4000-9000-0000000006b1','cf000000-0000-4000-9000-0000000006b1','owner','Other owner','del-other@example.test');
insert into public.machines(id,farm_id,name,type,meter_type) values
 ('cf200000-0000-4000-9000-0000000006a1','cf000000-0000-4000-9000-0000000006a1','Tractor','tractor','hours');
insert into public.service_plan_lines(id,farm_id,machine_id,task,interval_hours) values
 ('cf300000-0000-4000-9000-0000000006a1','cf000000-0000-4000-9000-0000000006a1','cf200000-0000-4000-9000-0000000006a1','Engine oil',250);
insert into public.licences(id,farm_id,machine_id,type,expiry_date) values
 ('cf300000-0000-4000-9000-0000000006a2','cf000000-0000-4000-9000-0000000006a1','cf200000-0000-4000-9000-0000000006a1','insurance',current_date + 90);
insert into public.budgets(id,farm_id,machine_id,period_type,period_start,period_end,amount_cents) values
 ('cf300000-0000-4000-9000-0000000006a3','cf000000-0000-4000-9000-0000000006a1','cf200000-0000-4000-9000-0000000006a1','month',date_trunc('month',current_date)::date,(date_trunc('month',current_date) + interval '1 month - 1 day')::date,600000);
create function pg_temp.assert(ok boolean, why text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'SOFT DELETE: %', why; end if; end
$$;
create function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true); end
$$;

-- Another business cannot delete them: nothing it can see, nothing changes.
select pg_temp.as_user('cf100000-0000-4000-9000-0000000006b1');
set local role authenticated;
update public.service_plan_lines set deleted_at = now(), deleted_by = 'cf100000-0000-4000-9000-0000000006b1' where id = 'cf300000-0000-4000-9000-0000000006a1';
reset role;
select pg_temp.assert((select deleted_at is null from public.service_plan_lines where id = 'cf300000-0000-4000-9000-0000000006a1'), 'another business cannot delete a line');

-- The owner deletes all three the way the app does (a plain update, deleted_by sent).
select pg_temp.as_user('cf100000-0000-4000-9000-0000000006a1');
set local role authenticated;
update public.service_plan_lines set deleted_at = now(), deleted_by = 'cf100000-0000-4000-9000-0000000006a1' where id = 'cf300000-0000-4000-9000-0000000006a1';
update public.licences set deleted_at = now() where id = 'cf300000-0000-4000-9000-0000000006a2';
update public.budgets set deleted_at = '2001-01-01', deleted_by = 'cf100000-0000-4000-9000-0000000006a1' where id = 'cf300000-0000-4000-9000-0000000006a3';
reset role;
select pg_temp.assert((select deleted_at is not null and deleted_by = 'cf100000-0000-4000-9000-0000000006a1' from public.service_plan_lines where id = 'cf300000-0000-4000-9000-0000000006a1'), 'the owner can delete a service line');
select pg_temp.assert((select deleted_by = 'cf100000-0000-4000-9000-0000000006a1' from public.licences where id = 'cf300000-0000-4000-9000-0000000006a2'), 'a delete without deleted_by records who did it');
select pg_temp.assert((select deleted_at = now() from public.budgets where id = 'cf300000-0000-4000-9000-0000000006a3'), 'the moment of deleting is the database''s, not the caller''s');

-- Later (simulated: the stamp moved a second back) the owner no longer sees them.
update public.service_plan_lines set deleted_at = deleted_at - interval '1 second' where id = 'cf300000-0000-4000-9000-0000000006a1';
update public.licences set deleted_at = deleted_at - interval '1 second' where id = 'cf300000-0000-4000-9000-0000000006a2';
select pg_temp.as_user('cf100000-0000-4000-9000-0000000006a1');
set local role authenticated;
select pg_temp.assert(not exists (select 1 from public.service_plan_lines where id = 'cf300000-0000-4000-9000-0000000006a1'), 'a deleted line stays hidden');
select pg_temp.assert(not exists (select 1 from public.licences where id = 'cf300000-0000-4000-9000-0000000006a2'), 'a deleted licence stays hidden');
reset role;
rollback;
