-- == More of what has a date on the calendar (28 Dec 2026, open request 48) =====================
-- A manager planning a week saw the services and the workshop, not that the same truck is due to leave on a
-- trip that Tuesday, that Friday is the last day to name the driver on a fine, that a warranty ends (the day
-- to book its last free repair before), or that a contractor's invoice falls due. All four are rows the
-- person can already open, read under each table's own row security (the function runs as the caller), and
-- none carries an amount.
--
-- "Today" is the South African day: the function's own TimeZone (set below, as since 20261208120000) decides
-- current_date and the day a trip's planned start falls on.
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

  union all

  -- A trip planned for a day. One that should have left and has not is late; one on the road is under way.
  select
    'trip'::calendar_item_kind,
    t.id, t.machine_id, m.name,
    nullif(concat_ws(' - ', nullif(btrim(t.origin), ''), nullif(btrim(t.destination), '')), ''),
    coalesce(nullif(btrim(u.name), ''), u.email),
    t.planned_start::date,
    case when t.status = 'underway' then 'due_soon'
         when t.planned_start::date < current_date then 'overdue'
         when t.planned_start::date <= current_date + 1 then 'due_soon'
         else 'ok' end
  from trips t
  left join machines m on m.id = t.machine_id
  left join users u on u.id = t.driver_id
  where t.farm_id = p_farm
    and t.deleted_at is null
    and t.status in ('planned', 'underway')
    and t.planned_start is not null
    and t.planned_start::date between p_from and p_to

  union all

  -- The last day to name the driver on a fine, while nobody has been named (lib/fines.ts, 14 days ahead).
  select
    'fine_deadline'::calendar_item_kind,
    f.id, f.machine_id, m.name,
    coalesce(nullif(btrim(f.offence), ''), nullif(btrim(f.notice_number), '')),
    nullif(btrim(f.notice_number), ''),
    f.nomination_deadline,
    case when f.nomination_deadline < current_date then 'overdue'
         when f.nomination_deadline <= current_date + 14 then 'due_soon'
         else 'ok' end
  from fines f
  left join machines m on m.id = f.machine_id
  where f.farm_id = p_farm
    and f.deleted_at is null
    and f.status::text in ('received', 'driver_identified')
    and f.nomination_deadline is not null
    and f.nomination_deadline between p_from and p_to

  union all

  -- A warranty's last day. Nothing is late once it has passed: it has only ended.
  select
    'warranty_end'::calendar_item_kind,
    m.id, m.id, m.name, null::text, null::text, m.warranty_expiry_date,
    case when m.warranty_expiry_date between current_date and current_date + 30 then 'due_soon' else 'ok' end
  from machines m
  where m.farm_id = p_farm
    and m.deleted_at is null
    and m.status not in ('retired', 'sold')
    and m.warranty_expiry_date is not null
    and m.warranty_expiry_date between p_from and p_to

  union all

  -- An invoice a contractor sent, on the day it is due. Its number and who it is from, never the amount.
  select
    'invoice_due'::calendar_item_kind,
    d.id, d.machine_id, m.name, w.name, d.number, d.due_date,
    case when d.due_date < current_date then 'overdue'
         when d.due_date <= current_date + 7 then 'due_soon'
         else 'ok' end
  from partner_documents d
  left join workshops w on w.id = d.workshop_id
  left join machines m on m.id = d.machine_id and m.deleted_at is null
  where d.farm_id = p_farm
    and d.deleted_at is null
    and d.kind::text = 'invoice'
    and d.status::text in ('sent', 'accepted', 'part_paid')
    and d.due_date is not null
    and d.due_date between p_from and p_to

  order by 7, 5;
$$;

revoke execute on function app.farm_calendar(uuid, date, date) from public, anon;
grant execute on function app.farm_calendar(uuid, date, date) to authenticated, service_role;

comment on function app.farm_calendar(uuid, date, date) is
  'Everything dated in a business between two days, as the caller may see it: services, job cards, documents, '
  'requests, finance dates, tasks, trips, fine deadlines, warranties and invoices due (20261228140000). No money.';
