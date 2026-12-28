-- Services, parts and tasks (20261228100000, 20261228110000, 20261228120000; open request 47).
-- Prefix c7. Scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

create function public._c7_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._c7_login(uuid) to authenticated;

-- == Fixtures =====================================================================================
--   farm 01: owner 01, mechanic 02, driver 03; a truck (km, 14 000 km) and a tractor (hours, 470 h);
--   oil filter RE504836 kept in the store, 6 on the shelf. Farm 02: owner 04.
insert into public.farms (id, name, plan, status, billing_period) values
  ('c7000000-0000-4000-8000-000000000001', 'C7 Farm', 'professional', 'active', 'monthly'),
  ('c7000000-0000-4000-8000-000000000002', 'C7 Other', 'professional', 'active', 'monthly');
insert into auth.users (id, email)
  select ('c7100000-0000-4000-8000-00000000000' || n)::uuid, 'c7.p' || n || '@example.test' from generate_series(1, 4) n;
insert into public.users (id, farm_id, role, name, email, active) values
  ('c7100000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'owner',    'C7 Owner',    'c7.p1@example.test', true),
  ('c7100000-0000-4000-8000-000000000002', 'c7000000-0000-4000-8000-000000000001', 'mechanic', 'C7 Mechanic', 'c7.p2@example.test', true),
  ('c7100000-0000-4000-8000-000000000003', 'c7000000-0000-4000-8000-000000000001', 'operator', 'C7 Driver',   'c7.p3@example.test', true),
  ('c7100000-0000-4000-8000-000000000004', 'c7000000-0000-4000-8000-000000000002', 'owner',    'C7 Stranger', 'c7.p4@example.test', true);
insert into public.machines (id, farm_id, name, type, meter_type, status, current_reading, current_reading_date) values
  ('c7300000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'C7 truck',   'truck',   'km',    'active', 14000, current_date - 1),
  ('c7300000-0000-4000-8000-000000000002', 'c7000000-0000-4000-8000-000000000001', 'C7 tractor', 'tractor', 'hours', 'active', 470,   current_date - 1),
  ('c7300000-0000-4000-8000-000000000003', 'c7000000-0000-4000-8000-000000000002', 'C7 other',   'tractor', 'hours', 'active', 10,    current_date - 1);
insert into public.service_plan_lines (id, farm_id, machine_id, task, interval_hours, last_done_reading, next_due_reading) values
  ('c7400000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'c7300000-0000-4000-8000-000000000001', 'C7 truck service', 15000, 0, 15000),
  ('c7400000-0000-4000-8000-000000000002', 'c7000000-0000-4000-8000-000000000001', 'c7300000-0000-4000-8000-000000000002', 'C7 500 h service', 500, 0, 500),
  ('c7400000-0000-4000-8000-000000000003', 'c7000000-0000-4000-8000-000000000002', 'c7300000-0000-4000-8000-000000000003', 'C7 other service', 500, 0, 500);
insert into public.parts_catalogue (id, farm_id, part_no, description) values
  ('c7500000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'RE504836', 'C7 oil filter');
insert into public.stock_items (id, farm_id, part_catalogue_id, unit) values
  ('c7600000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'c7500000-0000-4000-8000-000000000001', 'each');
insert into public.stock_movements (farm_id, stock_item_id, kind, qty, occurred_on) values
  ('c7000000-0000-4000-8000-000000000001', 'c7600000-0000-4000-8000-000000000001', 'receipt', 6, current_date - 3);

create function pg_temp.on_hand() returns numeric language sql as $$
  select on_hand from public.stock_items where id = 'c7600000-0000-4000-8000-000000000001';
$$;

-- == (a) A km vehicle is due soon a thousand km out; hours keep their 25 =========================
select app.recalc_machine_service('c7300000-0000-4000-8000-000000000001');
select app.recalc_machine_service('c7300000-0000-4000-8000-000000000002');
do $$
begin
  if (select status from public.service_plan_lines where id = 'c7400000-0000-4000-8000-000000000001') <> 'due_soon' then
    raise exception '(a) a truck 1 000 km from its service is not due soon';
  end if;
  if (select status from public.service_plan_lines where id = 'c7400000-0000-4000-8000-000000000002') <> 'ok' then
    raise exception '(a) a tractor 30 h from its service is not OK (the 25 h window is for hours)';
  end if;
  update public.machines set current_reading = 476 where id = 'c7300000-0000-4000-8000-000000000002';
  perform app.recalc_machine_service('c7300000-0000-4000-8000-000000000002');
  if (select status from public.service_plan_lines where id = 'c7400000-0000-4000-8000-000000000002') <> 'due_soon' then
    raise exception '(a) a tractor 24 h from its service is not due soon';
  end if;
  update public.machines set current_reading = 470 where id = 'c7300000-0000-4000-8000-000000000002';
  perform app.recalc_machine_service('c7300000-0000-4000-8000-000000000002');
  -- An owner's own window.
  update public.farms set settings = coalesce(settings, '{}'::jsonb) || '{"due_soon_km": 500}'::jsonb
   where id = 'c7000000-0000-4000-8000-000000000001';
  perform app.recalc_machine_service('c7300000-0000-4000-8000-000000000001');
  if (select status from public.service_plan_lines where id = 'c7400000-0000-4000-8000-000000000001') <> 'ok' then
    raise exception '(a) the owner''s 500 km window was not used';
  end if;
  -- An interval of nothing is not an interval.
  begin
    insert into public.service_plan_lines (farm_id, machine_id, task, interval_hours)
      values ('c7000000-0000-4000-8000-000000000001', 'c7300000-0000-4000-8000-000000000002', 'C7 zero', 0);
    raise exception '(a) a 0 h interval was accepted';
  exception when check_violation then null; end;
end $$;

-- == (b) Mark done is a service on record ========================================================
set local role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000003');
do $$
begin
  begin
    perform public.record_service_done('c7300000-0000-4000-8000-000000000001', array['c7400000-0000-4000-8000-000000000001']::uuid[],
      14100, current_date, null, 'c7700000-0000-4000-8000-000000000009');
    raise exception '(b) a driver recorded a service';
  -- Refused either way: a vehicle they may not see is not found, one they may see is not theirs to record.
  exception when insufficient_privilege or invalid_parameter_value then null; end;
end $$;
select public._c7_login('c7100000-0000-4000-8000-000000000001');
do $$
declare v uuid; w uuid;
begin
  begin
    perform public.record_service_done('c7300000-0000-4000-8000-000000000001', array['c7400000-0000-4000-8000-000000000001']::uuid[],
      14100, current_date + 1, null, null);
    raise exception '(b) a service dated tomorrow was accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'service-done-future' then raise; end if;
  end;
  begin
    perform public.record_service_done('c7300000-0000-4000-8000-000000000001', '{}'::uuid[], 14100, current_date, null, null);
    raise exception '(b) a service with no task was accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'service-done-no-task' then raise; end if;
  end;
  begin
    perform public.record_service_done('c7300000-0000-4000-8000-000000000001', array['c7400000-0000-4000-8000-000000000003']::uuid[],
      14100, current_date, null, null);
    raise exception '(b) another business''s task was accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'not-found' then raise; end if;
  end;
  begin
    perform public.record_service_done('c7300000-0000-4000-8000-000000000001', array['c7400000-0000-4000-8000-000000000001']::uuid[],
      null, current_date, null, null);
    raise exception '(b) a km service with no reading was accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'job-meter-required' then raise; end if;
  end;
  v := public.record_service_done('c7300000-0000-4000-8000-000000000001', array['c7400000-0000-4000-8000-000000000001']::uuid[],
      14100, current_date, 'Oil and filters', 'c7700000-0000-4000-8000-000000000001');
  w := public.record_service_done('c7300000-0000-4000-8000-000000000001', array['c7400000-0000-4000-8000-000000000001']::uuid[],
      14100, current_date, 'Oil and filters', 'c7700000-0000-4000-8000-000000000001');
  if v <> 'c7700000-0000-4000-8000-000000000001' or w <> v then raise exception '(b) the same press made two cards'; end if;
end $$;
reset role;
do $$
begin
  if (select count(*) from public.job_cards where machine_id = 'c7300000-0000-4000-8000-000000000001') <> 1 then
    raise exception '(b) % job cards for one service', (select count(*) from public.job_cards where machine_id = 'c7300000-0000-4000-8000-000000000001');
  end if;
  if not exists (select 1 from public.job_cards where id = 'c7700000-0000-4000-8000-000000000001'
                  and status = 'completed' and type = 'scheduled_service' and meter_reading = 14100
                  and date_out = current_date and work_performed = 'Oil and filters') then
    raise exception '(b) the service is not a completed scheduled-service job card';
  end if;
  if not exists (select 1 from public.service_plan_lines where id = 'c7400000-0000-4000-8000-000000000001'
                  and last_done_reading = 14100 and last_done_date = current_date and next_due_reading = 29100 and status = 'ok') then
    raise exception '(b) the task was not reset from the service';
  end if;
  if (select current_reading from public.machines where id = 'c7300000-0000-4000-8000-000000000001') <> 14100 then
    raise exception '(b) the truck''s meter did not move to the service reading';
  end if;
end $$;

-- == (c) A part fitted comes off the shelf ======================================================
insert into public.job_cards (id, farm_id, machine_id, type, status, date_in) values
  ('c7800000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'c7300000-0000-4000-8000-000000000002',
   'repair', 'open', current_date);
-- A dealer does this one (the provider is fixed when the card is made).
insert into public.job_cards (id, farm_id, machine_id, type, status, date_in, work_mode, external_provider_name) values
  ('c7800000-0000-4000-8000-000000000002', 'c7000000-0000-4000-8000-000000000001', 'c7300000-0000-4000-8000-000000000002',
   'repair', 'open', current_date, 'external', 'C7 Dealer');
set local role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000002');
select public.record_job_card_line('c7800000-0000-4000-8000-000000000001', 'c7900000-0000-4000-8000-000000000001',
  '{"kind": "part", "part_no": "re 504836", "description": "Oil filter", "qty": 2, "unit_cost_cents": 15000}'::jsonb);
reset role;
do $$
begin
  if pg_temp.on_hand() <> 4 then raise exception '(c) 2 fitted from 6 left % on the shelf', pg_temp.on_hand(); end if;
  if (select stock_item_id from public.job_card_lines where id = 'c7900000-0000-4000-8000-000000000001')
       is distinct from 'c7600000-0000-4000-8000-000000000001' then
    raise exception '(c) the line does not name the store item';
  end if;
  -- The part's cost is the line's, once: the issue books none.
  if exists (select 1 from public.cost_entries c join public.stock_movements m on m.id = c.source_id
              where c.source_type = 'stock_movement' and m.job_card_line_id = 'c7900000-0000-4000-8000-000000000001' and c.deleted_at is null) then
    raise exception '(c) the issue booked a cost beside the job card line';
  end if;
  -- Three fitted after all.
  update public.job_card_lines set qty = 3 where id = 'c7900000-0000-4000-8000-000000000001';
  if pg_temp.on_hand() <> 3 then raise exception '(c) 3 fitted left % on the shelf', pg_temp.on_hand(); end if;
end $$;

set local role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000002');
-- Bought for this job only: back on the shelf; then from the store after all.
select public.job_line_from_store('c7900000-0000-4000-8000-000000000001', false);
do $$ begin if pg_temp.on_hand() <> 6 then raise exception '(c) put back, % on the shelf', pg_temp.on_hand(); end if; end $$;
select public.job_line_from_store('c7900000-0000-4000-8000-000000000001', true);
do $$ begin if pg_temp.on_hand() <> 3 then raise exception '(c) taken again, % on the shelf', pg_temp.on_hand(); end if; end $$;
-- A dealer's job uses the dealer's parts, never the farm's shelf (the owner adds it: a mechanic
-- does not work on external jobs).
select public._c7_login('c7100000-0000-4000-8000-000000000001');
select public.record_job_card_line('c7800000-0000-4000-8000-000000000002', 'c7900000-0000-4000-8000-000000000002',
  '{"kind": "part", "part_no": "RE504836", "description": "Oil filter", "qty": 1, "unit_cost_cents": 15000}'::jsonb);
reset role;
do $$
begin
  if pg_temp.on_hand() <> 3 then raise exception '(c) the dealer''s part came off the farm''s shelf'; end if;
  if (select stock_item_id from public.job_card_lines where id = 'c7900000-0000-4000-8000-000000000002') is not null then
    raise exception '(c) the dealer''s line names the farm''s store item';
  end if;
end $$;
set local role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000003');
do $$
begin
  begin
    perform public.job_line_from_store('c7900000-0000-4000-8000-000000000001', false);
    raise exception '(c) a driver put a job card''s part back';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- A coming service no longer asks for parts already taken out for that vehicle's open card.
insert into public.service_kits (id, farm_id, machine_id, name) values
  ('c7a00000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'c7300000-0000-4000-8000-000000000002', 'C7 500 h kit');
insert into public.service_kit_items (farm_id, service_kit_id, part_catalogue_id, qty) values
  ('c7000000-0000-4000-8000-000000000001', 'c7a00000-0000-4000-8000-000000000001', 'c7500000-0000-4000-8000-000000000001', 4);
update public.machines set current_reading = 495 where id = 'c7300000-0000-4000-8000-000000000002';
select app.recalc_machine_service('c7300000-0000-4000-8000-000000000002');
do $$
declare v numeric;
begin
  select committed_qty into v from app.stock_commitment('c7000000-0000-4000-8000-000000000001', 30)
   where stock_item_id = 'c7600000-0000-4000-8000-000000000001';
  if v is distinct from 1 then raise exception '(c) the kit needs 4, 3 are out for the open card: still needs %, not 1', v; end if;
end $$;

-- The line removed, the card removed: back on the shelf.
select public._c7_login('c7100000-0000-4000-8000-000000000002');
update public.job_card_lines set deleted_at = now() where id = 'c7900000-0000-4000-8000-000000000001';
do $$ begin if pg_temp.on_hand() <> 6 then raise exception '(c) a removed line left % on the shelf', pg_temp.on_hand(); end if; end $$;
update public.job_card_lines set deleted_at = null where id = 'c7900000-0000-4000-8000-000000000001';
do $$ begin if pg_temp.on_hand() <> 3 then raise exception '(c) the line restored left % on the shelf', pg_temp.on_hand(); end if; end $$;
update public.job_cards set deleted_at = now() where id = 'c7800000-0000-4000-8000-000000000001';
do $$ begin if pg_temp.on_hand() <> 6 then raise exception '(c) a removed card left % on the shelf', pg_temp.on_hand(); end if; end $$;

-- == (d) Tasks and reminders on the calendar ====================================================
set local role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000001');
insert into public.calendar_tasks (id, farm_id, title, due_date, due_time, machine_id, assigned_to, remind_minutes, created_by) values
  ('c7b00000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'Grease the baler', current_date + 1,
   time '09:00', 'c7300000-0000-4000-8000-000000000002', 'c7100000-0000-4000-8000-000000000003', 1440,
   'c7100000-0000-4000-8000-000000000001');
insert into public.calendar_tasks (id, farm_id, title, due_date, repeat, remind_minutes, assigned_to, created_by) values
  ('c7b00000-0000-4000-8000-000000000002', 'c7000000-0000-4000-8000-000000000001', 'Check the fire extinguishers',
   current_date - 15, 'weekly', 0, 'c7100000-0000-4000-8000-000000000003', 'c7100000-0000-4000-8000-000000000001');
do $$
begin
  if (select remind_at from public.calendar_tasks where id = 'c7b00000-0000-4000-8000-000000000001')
       <> ((current_date + time '09:00') at time zone 'Africa/Johannesburg') then
    raise exception '(d) a day-before reminder for 09:00 tomorrow is not 09:00 today';
  end if;
  begin
    insert into public.calendar_tasks (farm_id, title, due_date, assigned_to, created_by) values
      ('c7000000-0000-4000-8000-000000000001', 'C7 for a stranger', current_date, 'c7100000-0000-4000-8000-000000000004',
       'c7100000-0000-4000-8000-000000000001');
    raise exception '(d) a task was given to someone from another business';
  exception when invalid_parameter_value then
    if sqlerrm <> 'task-assignee-not-member' then raise; end if;
  end;
end $$;

-- The driver was told, and may add their own task but not give one to the owner.
select public._c7_login('c7100000-0000-4000-8000-000000000003');
insert into public.calendar_tasks (farm_id, title, due_date, created_by) values
  ('c7000000-0000-4000-8000-000000000001', 'C7 my own', current_date + 3, 'c7100000-0000-4000-8000-000000000003');
do $$
begin
  begin
    insert into public.calendar_tasks (farm_id, title, due_date, assigned_to, created_by) values
      ('c7000000-0000-4000-8000-000000000001', 'C7 for the boss', current_date, 'c7100000-0000-4000-8000-000000000001',
       'c7100000-0000-4000-8000-000000000003');
    raise exception '(d) a driver gave the owner a task';
  exception when insufficient_privilege then null; end;
end $$;
-- The driver ticks off the weekly check, 15 days late: the next one is not in the past.
update public.calendar_tasks set done_at = now() where id = 'c7b00000-0000-4000-8000-000000000002';
reset role;
do $$
declare v date;
begin
  if (select count(*) from public.notifications where user_id = 'c7100000-0000-4000-8000-000000000003'
        and template = 'calendar_task_assigned') <> 2 then
    raise exception '(d) the driver heard of % tasks given, not 2', (select count(*) from public.notifications
      where user_id = 'c7100000-0000-4000-8000-000000000003' and template = 'calendar_task_assigned');
  end if;
  if (select done_by from public.calendar_tasks where id = 'c7b00000-0000-4000-8000-000000000002')
       is distinct from 'c7100000-0000-4000-8000-000000000003' then
    raise exception '(d) who ticked it off was not kept';
  end if;
  select due_date into v from public.calendar_tasks where repeat_of = 'c7b00000-0000-4000-8000-000000000002' and deleted_at is null;
  if v is null or v < current_date or v > current_date + 6 or (v - (current_date - 15)) % 7 <> 0 then
    raise exception '(d) the next weekly check is on %, not the first week day from today', v;
  end if;
end $$;
-- Not done after all, then done again: one next check, not two.
update public.calendar_tasks set done_at = null where id = 'c7b00000-0000-4000-8000-000000000002';
update public.calendar_tasks set done_at = now() where id = 'c7b00000-0000-4000-8000-000000000002';
do $$
begin
  if (select count(*) from public.calendar_tasks where repeat_of = 'c7b00000-0000-4000-8000-000000000002' and deleted_at is null) <> 1 then
    raise exception '(d) % live next checks', (select count(*) from public.calendar_tasks
      where repeat_of = 'c7b00000-0000-4000-8000-000000000002' and deleted_at is null);
  end if;
end $$;

-- Reminders go once, to the person the task is for. The owner moves the reminder (as the owner: the
-- person a task is for already knows of a moment they set themselves).
select public._c7_login('c7100000-0000-4000-8000-000000000001');
update public.calendar_tasks set remind_minutes = 2880 where id = 'c7b00000-0000-4000-8000-000000000001';
do $$
declare n int;
begin
  n := app.enqueue_calendar_task_reminders();
  if not exists (select 1 from public.notifications where user_id = 'c7100000-0000-4000-8000-000000000003'
                  and template = 'calendar_task' and payload->>'task_id' = 'c7b00000-0000-4000-8000-000000000001') then
    raise exception '(d) the baler reminder did not go to the driver';
  end if;
  perform app.enqueue_calendar_task_reminders();
  if (select count(*) from public.notifications where template = 'calendar_task'
        and payload->>'task_id' = 'c7b00000-0000-4000-8000-000000000001') <> 1 then
    raise exception '(d) the reminder went more than once';
  end if;
end $$;

-- On the calendar for the business, and for nobody else.
set local role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000003');
do $$
begin
  if not exists (select 1 from public.farm_calendar('c7000000-0000-4000-8000-000000000001', current_date - 30, current_date + 30)
                  where kind = 'task' and item_id = 'c7b00000-0000-4000-8000-000000000001') then
    raise exception '(d) the task is not on the calendar';
  end if;
  if (select state || '/' || coalesce(detail, '') from public.farm_calendar('c7000000-0000-4000-8000-000000000001', current_date - 30, current_date + 30)
       where kind = 'task' and item_id = 'c7b00000-0000-4000-8000-000000000002') <> 'ok/done' then
    raise exception '(d) a task ticked off does not read done';
  end if;
end $$;
select public._c7_login('c7100000-0000-4000-8000-000000000004');
do $$
begin
  if exists (select 1 from public.calendar_tasks where farm_id = 'c7000000-0000-4000-8000-000000000001') then
    raise exception '(d) another business saw the tasks';
  end if;
end $$;
reset role;
do $$
begin
  if has_table_privilege('anon', 'public.calendar_tasks', 'select') then raise exception '(d) anon may read tasks'; end if;
end $$;

\echo 'service_parts_tasks: PASS'
rollback;
