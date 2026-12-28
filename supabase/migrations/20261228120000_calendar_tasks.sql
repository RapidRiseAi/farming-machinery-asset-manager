-- Tasks and reminders on the calendar (28 Dec 2026, open request 47: "being able to add tasks or
-- reminders etc on the calendar page").
--
-- The calendar showed what the records say is due (services, licences, documents, job cards, money)
-- and nothing a person decided to do: "collect the new tyres from Agri on Friday", "renew the
-- fire extinguishers before 1 March", "Thabo: grease the baler every Monday". A task is that:
--
--   * a title and a day, a time if it has one, a vehicle if it is about one, and notes;
--   * for whom (the person adding it, or, when an owner or manager adds it, anyone on the team), who
--     is told at once when someone else gives them one;
--   * a reminder (none, at the time, an hour, a day or a week before; a task with no time is
--     reminded at 07:00 that day), sent to the person it is for, or whoever added it;
--   * repeating (every day, week, month or year): ticking one off puts the next one on the calendar,
--     never in the past, so a weekly task done late is not born overdue.
--
-- Everyone on the business sees the business's tasks on its calendar (a task about a vehicle only
-- where they may see the vehicle). Adding, changing and ticking off: owners and managers any task;
-- anyone else their own and the ones given to them.

create table if not exists public.calendar_tasks (
  id              uuid primary key default gen_random_uuid(),
  farm_id         uuid not null,
  title           text not null,
  notes           text,
  due_date        date not null,
  due_time        time,
  machine_id      uuid,
  assigned_to     uuid references public.users(id),
  -- Minutes before the due point (07:00 when there is no time); null for no reminder.
  remind_minutes  integer,
  repeat          text not null default 'none',
  -- The database's: when the reminder is due, and when it went.
  remind_at       timestamptz,
  reminded_at     timestamptz,
  done_at         timestamptz,
  done_by         uuid references public.users(id),
  -- The task this one follows on from, for a repeat.
  repeat_of       uuid,
  created_by      uuid not null default auth.uid() references public.users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  deleted_by      uuid,
  constraint calendar_tasks_title_ck check (length(btrim(title)) between 1 and 200),
  constraint calendar_tasks_notes_ck check (notes is null or length(notes) <= 2000),
  constraint calendar_tasks_remind_ck check (remind_minutes is null or remind_minutes between 0 and 525600),
  constraint calendar_tasks_repeat_ck check (repeat in ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  constraint calendar_tasks_date_ck check (due_date between date '2000-01-01' and date '2200-12-31'),
  constraint calendar_tasks_farm_fk foreign key (farm_id) references public.farms(id),
  constraint calendar_tasks_machine_fk foreign key (machine_id, farm_id) references public.machines(id, farm_id),
  constraint calendar_tasks_repeat_of_fk foreign key (repeat_of, farm_id) references public.calendar_tasks(id, farm_id),
  constraint calendar_tasks_id_farm_uq unique (id, farm_id)
);
create index if not exists calendar_tasks_farm_due_idx on public.calendar_tasks(farm_id, due_date) where deleted_at is null;
create index if not exists calendar_tasks_remind_idx on public.calendar_tasks(remind_at)
  where deleted_at is null and done_at is null and reminded_at is null and remind_at is not null;
create index if not exists calendar_tasks_assigned_idx on public.calendar_tasks(assigned_to) where deleted_at is null;
-- One live follow-on per repeating task, so ticking it off twice (or off, on and off again) puts
-- one next task on the calendar, not three.
create unique index if not exists calendar_tasks_repeat_once_uq on public.calendar_tasks(repeat_of)
  where repeat_of is not null and deleted_at is null;

-- == Who ========================================================================================
create or replace function app.calendar_task_manager(p_farm uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select app.has_farm_access(p_farm)
     and coalesce(app.effective_farm_role((select auth.uid()), p_farm)::text in ('rr_admin', 'owner', 'manager'), false)
$$;
revoke execute on function app.calendar_task_manager(uuid) from public, anon;
grant execute on function app.calendar_task_manager(uuid) to authenticated;

alter table public.calendar_tasks enable row level security;
alter table public.calendar_tasks force row level security;

drop policy if exists calendar_tasks_sel on public.calendar_tasks;
create policy calendar_tasks_sel on public.calendar_tasks for select to authenticated
  using (app.has_farm_access(farm_id) and deleted_at is null
         and (machine_id is null or app.row_visible_to_role(farm_id, machine_id)
              -- Yours or given to you, about a vehicle you may not open or not.
              or assigned_to = (select auth.uid()) or created_by = (select auth.uid())));

drop policy if exists calendar_tasks_ins on public.calendar_tasks;
create policy calendar_tasks_ins on public.calendar_tasks for insert to authenticated
  with check (
    app.has_farm_access(farm_id)
    and created_by = (select auth.uid())
    and app.effective_farm_role((select auth.uid()), farm_id)::text in ('rr_admin', 'owner', 'manager', 'mechanic', 'operator')
    and (assigned_to is null or assigned_to = (select auth.uid()) or app.calendar_task_manager(farm_id))
    and (machine_id is null or app.row_visible_to_role(farm_id, machine_id))
  );

drop policy if exists calendar_tasks_upd on public.calendar_tasks;
create policy calendar_tasks_upd on public.calendar_tasks for update to authenticated
  using (app.has_farm_access(farm_id)
         and (app.calendar_task_manager(farm_id) or created_by = (select auth.uid()) or assigned_to = (select auth.uid())))
  with check (app.has_farm_access(farm_id)
              and (app.calendar_task_manager(farm_id) or created_by = (select auth.uid()) or assigned_to = (select auth.uid()))
              and (assigned_to is null or assigned_to = (select auth.uid()) or created_by = (select auth.uid())
                   or app.calendar_task_manager(farm_id))
              and (machine_id is null or app.row_visible_to_role(farm_id, machine_id)));

revoke all on public.calendar_tasks from public, anon, authenticated;
grant select on public.calendar_tasks to authenticated;
grant insert (id, farm_id, title, notes, due_date, due_time, machine_id, assigned_to, remind_minutes, repeat, created_by)
  on public.calendar_tasks to authenticated;
grant update (title, notes, due_date, due_time, machine_id, assigned_to, remind_minutes, repeat, done_at, deleted_at, deleted_by)
  on public.calendar_tasks to authenticated;
grant all on public.calendar_tasks to service_role;

create trigger calendar_tasks_audit after insert or update or delete on public.calendar_tasks
  for each row execute function public.app_audit();
insert into app.audit_table_rules (table_name, scope, reason) values
  ('calendar_tasks', 'farm', 'farm access')
on conflict (table_name) do nothing;

drop trigger if exists soft_delete_stamp on public.calendar_tasks;
create trigger soft_delete_stamp before update of deleted_at on public.calendar_tasks
  for each row execute function public.app_soft_delete_stamp();
drop policy if exists soft_delete_own on public.calendar_tasks;
create policy soft_delete_own on public.calendar_tasks as permissive for select to authenticated
  using (deleted_at = now() and deleted_by = (select auth.uid()));

-- Gated like every business table: a stopped business pays first (20261112090000).
select app.pay_gate_apply('calendar_tasks');

-- Two people changing the same task: reviewed like every record people type into (20261217090000).
insert into app.edit_review_columns (table_name, columns, scope, parent_table, parent_key, page_key) values
  ('calendar_tasks', array['title', 'notes', 'due_date', 'due_time', 'assigned_to', 'remind_minutes', 'repeat'],
   'farm', null, null, null)
on conflict (table_name) do update set columns = excluded.columns, scope = excluded.scope;
drop trigger if exists a0_review_concurrent_edit on public.calendar_tasks;
create trigger a0_review_concurrent_edit before update on public.calendar_tasks
  for each row execute function app.review_concurrent_edit();

-- == The database's columns =====================================================================
-- When the reminder is due (Africa/Johannesburg, 07:00 for a task with no time), who ticked it off,
-- and that the person it is for is on the team.
create or replace function app.calendar_task_prepare()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_role text;
begin
  new.title := btrim(new.title);
  new.notes := nullif(btrim(coalesce(new.notes, '')), '');
  if new.assigned_to is not null and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to) then
    v_role := app.ai_member_role(new.assigned_to, new.farm_id)::text;
    if coalesce(v_role, '') not in ('owner', 'manager', 'mechanic', 'operator') then
      raise exception 'task-assignee-not-member' using errcode = '22023';
    end if;
  end if;
  new.remind_at := case when new.remind_minutes is null then null
                        else ((new.due_date + coalesce(new.due_time, time '07:00')) at time zone 'Africa/Johannesburg')
                             - make_interval(mins => new.remind_minutes) end;
  if tg_op = 'INSERT' then
    new.reminded_at := null;
    new.done_at := null;
    new.done_by := null;
    -- Your own task for a moment already past: you know, you just wrote it.
    if new.remind_at is not null and new.remind_at <= now()
       and coalesce(new.assigned_to, new.created_by) is not distinct from (select auth.uid()) then
      new.reminded_at := now();
    end if;
  else
    -- A new moment is a new reminder. Otherwise reminded_at is left as written: people may not write
    -- it (no grant), and the reminder job stamps it here when it sends.
    if new.remind_at is distinct from old.remind_at then
      new.reminded_at := case when new.remind_at is not null and new.remind_at <= now()
                                   and coalesce(new.assigned_to, new.created_by) is not distinct from (select auth.uid())
                              then now() end;
    end if;
    if new.done_at is not null and old.done_at is null then
      new.done_at := now();
      new.done_by := (select u.id from public.users u where u.id = (select auth.uid()));
    elsif new.done_at is null then
      new.done_by := null;
    else
      new.done_at := old.done_at;
      new.done_by := old.done_by;
    end if;
    new.created_by := old.created_by;
    new.repeat_of := old.repeat_of;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke execute on function app.calendar_task_prepare() from public, anon, authenticated;
drop trigger if exists calendar_tasks_prepare on public.calendar_tasks;
create trigger calendar_tasks_prepare before insert or update on public.calendar_tasks
  for each row execute function app.calendar_task_prepare();

-- == Ticked off: the next one; given to someone: they hear =====================================
create or replace function app.calendar_task_after()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set "TimeZone" to 'Africa/Johannesburg'
as $$
declare
  v_step interval;
  v_next date;
  n      int := 1;
begin
  -- Someone else gave this to you (not the next of a repeating task you already have).
  if new.deleted_at is null and new.done_at is null and new.assigned_to is not null
     and new.assigned_to is distinct from (select auth.uid())
     and ((tg_op = 'INSERT' and new.repeat_of is null)
          or (tg_op = 'UPDATE' and new.assigned_to is distinct from old.assigned_to)) then
    insert into public.notifications (farm_id, user_id, channel, template, payload, status, deliver_after)
    select new.farm_id, u.id, 'inapp', 'calendar_task_assigned',
           jsonb_build_object('task_id', new.id, 'title', new.title, 'due_date', new.due_date,
                              'due_time', new.due_time, 'machine_id', new.machine_id),
           'queued', app.user_deliver_after(u.quiet_hours_start, u.quiet_hours_end, now())
      from public.users u
     where u.id = new.assigned_to and u.active and u.deleted_at is null;
  end if;

  if tg_op = 'UPDATE' and new.repeat <> 'none' then
    if new.done_at is not null and old.done_at is null and new.deleted_at is null then
      v_step := case new.repeat when 'daily' then interval '1 day' when 'weekly' then interval '7 days'
                                when 'monthly' then interval '1 month' else interval '1 year' end;
      -- Counted from the task's own day each time (the 31st stays the month's last day), and never
      -- in the past.
      loop
        v_next := (new.due_date + v_step * n)::date;
        exit when v_next >= current_date or n >= 4000;
        n := n + 1;
      end loop;
      insert into public.calendar_tasks (farm_id, title, notes, due_date, due_time, machine_id, assigned_to,
                                         remind_minutes, repeat, repeat_of, created_by)
      values (new.farm_id, new.title, new.notes, v_next, new.due_time, new.machine_id, new.assigned_to,
              new.remind_minutes, new.repeat, new.id, new.created_by)
      on conflict (repeat_of) where repeat_of is not null and deleted_at is null do nothing;
    elsif new.done_at is null and old.done_at is not null then
      -- Not done after all: the next one it made goes again, if nobody has touched it.
      update public.calendar_tasks c
         set deleted_at = now(), deleted_by = (select u.id from public.users u where u.id = (select auth.uid()))
       where c.repeat_of = new.id and c.deleted_at is null and c.done_at is null and c.updated_at = c.created_at;
    end if;
  end if;
  return null;
end $$;
revoke execute on function app.calendar_task_after() from public, anon, authenticated;
drop trigger if exists calendar_tasks_after on public.calendar_tasks;
create trigger calendar_tasks_after after insert or update on public.calendar_tasks
  for each row execute function app.calendar_task_after();

-- == Reminders, every five minutes ==============================================================
-- To the person it is for, or whoever added it. A reminder more than three days late is not sent
-- (a task added for last month is not news). A task with a time is reminded at its moment; one
-- without waits for the end of the person's quiet hours.
create or replace function app.enqueue_calendar_task_reminders()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare r record; n int := 0;
begin
  for r in
    select t.*
      from public.calendar_tasks t
      join public.farms f on f.id = t.farm_id and f.deleted_at is null
     where t.remind_at is not null and t.remind_at <= now() and t.remind_at > now() - interval '3 days'
       and t.reminded_at is null and t.done_at is null and t.deleted_at is null
     order by t.remind_at
     limit 500
     for update of t skip locked
  loop
    insert into public.notifications (farm_id, user_id, channel, template, payload, status, deliver_after)
    select r.farm_id, u.id, 'inapp', 'calendar_task',
           jsonb_build_object('task_id', r.id, 'title', r.title, 'due_date', r.due_date, 'due_time', r.due_time,
                              'machine_id', r.machine_id),
           'queued',
           case when r.due_time is not null then now()
                else app.user_deliver_after(u.quiet_hours_start, u.quiet_hours_end, now()) end
      from public.users u
     where u.id = coalesce(r.assigned_to, r.created_by) and u.active and u.deleted_at is null;
    update public.calendar_tasks set reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function app.enqueue_calendar_task_reminders() from public, anon, authenticated, service_role;

do $install$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'calendar reminders need hosted pg_cron; not scheduled';
    return;
  end if;
  perform cron.schedule('fleetwise-calendar-reminders', '*/5 * * * *', 'select app.enqueue_calendar_task_reminders()');
  perform cron.schedule('fleetwise-calendar-reminders-history', '30 2 * * *', $job$
    delete from cron.job_run_details where end_time < now() - interval '2 days'
      and jobid in (select jobid from cron.job where jobname = 'fleetwise-calendar-reminders');
  $job$);
end
$install$;

-- == On the calendar ============================================================================
-- As 20261028110900, with the business's tasks: overdue when the day has passed and it is not done,
-- due soon in the two days before.
create or replace function app.farm_calendar(p_farm uuid, p_from date, p_to date)
returns table (kind calendar_item_kind, item_id uuid, machine_id uuid, machine_name text, title text, detail text,
               on_date date, state text)
language sql
stable
set search_path = public, pg_temp
set "TimeZone" to 'Africa/Johannesburg'
as $$
  select
    'service_due'::calendar_item_kind,
    l.id, l.machine_id, m.name, l.task, null::text, l.next_due_date,
    case l.status::text when 'overdue' then 'overdue'
                        when 'due_soon' then 'due_soon'
                        else 'ok' end
  from service_plan_lines l
  join machines m on m.id = l.machine_id
  where l.farm_id = p_farm
    and l.deleted_at is null and m.deleted_at is null
    and m.status not in ('retired', 'sold')
    and l.next_due_date is not null
    and l.next_due_date between p_from and p_to

  union all

  select
    'job_card'::calendar_item_kind,
    j.id, j.machine_id, m.name,
    j.type::text, w.name, coalesce(j.date_in, j.created_at::date),
    case when j.status::text in ('open', 'in_progress', 'waiting_parts') then 'due_soon'
         else 'ok' end
  from job_cards j
  join machines m on m.id = j.machine_id
  left join workshops w on w.id = j.workshop_id
  where j.farm_id = p_farm
    and j.deleted_at is null and m.deleted_at is null
    and j.status::text <> 'approved'
    and coalesce(j.date_in, j.created_at::date) between p_from and p_to

  union all

  select
    'licence'::calendar_item_kind,
    c.id, c.machine_id, m.name, c.type::text, c.number, c.expiry_date,
    case when c.expiry_date < current_date then 'overdue'
         when c.expiry_date <= current_date + coalesce(c.reminder_lead_days, 30) then 'due_soon'
         else 'ok' end
  from licences c
  join machines m on m.id = c.machine_id
  where c.farm_id = p_farm
    and c.deleted_at is null and m.deleted_at is null
    and m.status not in ('retired', 'sold')
    and c.expiry_date between p_from and p_to

  union all

  select
    'driver_document'::calendar_item_kind,
    d.id, null::uuid, null::text,
    d.type::text,
    coalesce(nullif(btrim(d.person_name), ''), u.name, u.email),
    d.expiry_date,
    case when d.expiry_date < current_date then 'overdue'
         when d.expiry_date <= current_date + coalesce(d.reminder_lead_days, 30) then 'due_soon'
         else 'ok' end
  from driver_credentials d
  left join users u on u.id = d.user_id
  where d.farm_id = p_farm
    and d.deleted_at is null
    and d.expiry_date is not null
    and d.expiry_date between p_from and p_to

  union all

  select
    'work_request'::calendar_item_kind,
    r.id, r.machine_id, m.name, r.kind::text,
    coalesce(nullif(btrim(r.title), ''), r.status::text),
    r.created_at::date,
    case when r.status::text in ('requested', 'viewed', 'quoted', 'accepted',
                                 'in_progress', 'completed', 'invoiced')
         then 'due_soon' else 'ok' end
  from work_requests r
  join machines m on m.id = r.machine_id
  where r.farm_id = p_farm
    and r.deleted_at is null and m.deleted_at is null
    and r.created_at::date between p_from and p_to

  union all

  select * from app.finance_calendar_items(p_farm, p_from, p_to)

  union all

  select
    'task'::calendar_item_kind,
    t.id, t.machine_id, m.name, t.title,
    case when t.done_at is not null then 'done' end,
    t.due_date,
    case when t.done_at is not null then 'ok'
         when t.due_date < current_date then 'overdue'
         when t.due_date <= current_date + 2 then 'due_soon'
         else 'ok' end
  from calendar_tasks t
  left join machines m on m.id = t.machine_id
  where t.farm_id = p_farm
    and t.deleted_at is null
    and (t.machine_id is null or m.deleted_at is null)
    and t.due_date between p_from and p_to

  order by 7, 5;
$$;

-- The release probe reads this comment (scripts/apply_pending.mjs).
comment on table public.calendar_tasks is
  'Tasks and reminders on the calendar (20261228120000).';
