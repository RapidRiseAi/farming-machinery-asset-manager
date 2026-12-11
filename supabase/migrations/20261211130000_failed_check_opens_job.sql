-- A failed checklist item can open a job card by itself (marketing post 21, founder 11 December
-- 2026).
--
-- Since 20260920110000 a failing answer opens a fault (record_checklist_defects), and a manager
-- turns the fault into a job card by hand. A template item may now say "when this fails, also
-- open a job card": the card is opened at once, linked to the fault (which moves to "in job" by
-- the existing trigger), with the status "reported" so the manager still decides who does it and
-- when. Nothing else changes: no mechanic is assigned, no money, no approval.
--
-- record_checklist_defects runs as the person who filled the checklist (often a driver, who may
-- not create job cards), so the card is opened by app.open_job_for_failed_check, which runs as
-- its owner and checks for itself that the fault came from a checklist, is the caller's
-- business's, and has no card yet. It answers nothing to anyone else (not in the public schema).

alter table public.checklist_template_fields
  add column if not exists fail_opens_job boolean not null default false;

create or replace function app.open_job_for_failed_check(p_fault uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_fault public.faults%rowtype;
  v_id uuid;
begin
  select * into v_fault from public.faults f
   where f.id = p_fault and f.deleted_at is null and f.checklist_instance_id is not null
     and f.job_card_id is null and f.status = 'open'
   for update;
  if not found or not app.has_farm_access(v_fault.farm_id) then
    return null;
  end if;
  insert into public.job_cards (farm_id, machine_id, type, status, work_mode, reported_problem,
                                created_from_fault_id, vat_rate_bps, date_in)
  values (v_fault.farm_id, v_fault.machine_id, 'repair', 'reported', 'internal', v_fault.description,
          v_fault.id, coalesce(app.farm_vat_rate_bps(v_fault.farm_id), 1500),
          (now() at time zone 'Africa/Johannesburg')::date)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function app.open_job_for_failed_check(uuid) from public, anon;
grant execute on function app.open_job_for_failed_check(uuid) to authenticated, service_role;

-- As 20260920120000, with the job card for an item that asks for one.
create or replace function public.record_checklist_defects(
  p_instance uuid,
  p_actor uuid default null
)
returns integer
language plpgsql
security invoker
set search_path = public, app, pg_temp
as $$
declare
  v_actor uuid := coalesce(auth.uid(), p_actor);
  v_farm uuid;
  v_machine uuid;
  v_name text;
  v_raised timestamptz;
  v_count integer := 0;
  v_fault uuid;
  r record;
begin
  if auth.uid() is not null and p_actor is not null and p_actor <> auth.uid() then
    raise exception 'A signed-in caller may not report defects as somebody else.'
      using errcode = '42501';
  end if;
  if v_actor is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select ci.farm_id, ci.machine_id, ci.template_name, ci.defects_raised_at
    into v_farm, v_machine, v_name, v_raised
    from public.checklist_instances ci
   where ci.id = p_instance
     and ci.deleted_at is null
     and ci.status = 'completed'
   for update;
  if not found then
    return 0;
  end if;
  if v_raised is not null then
    return 0;
  end if;

  for r in
    select v.label,
           v.notes,
           coalesce(f.fail_urgency, 'limping'::fault_urgency) as urgency,
           f.fail_opens_job as opens_job
      from public.checklist_instance_values v
      join public.checklist_template_fields f on f.id = v.template_field_id
     where v.instance_id = p_instance
       and v.deleted_at is null
       and f.fail_when is not null
       and (
         (f.fail_when = 'checked'
            and lower(coalesce(v.value_text, '')) in ('true','t','yes','1','on'))
         or (f.fail_when = 'unchecked'
            and lower(coalesce(v.value_text, '')) not in ('true','t','yes','1','on'))
         or (f.fail_when = 'below'
            and f.fail_threshold is not null
            and v.value_text ~ '^-?[0-9]+(\.[0-9]+)?$'
            and v.value_text::numeric < f.fail_threshold)
         or (f.fail_when = 'above'
            and f.fail_threshold is not null
            and v.value_text ~ '^-?[0-9]+(\.[0-9]+)?$'
            and v.value_text::numeric > f.fail_threshold)
       )
     order by v.sort_order, v.label
  loop
    insert into public.faults(
      farm_id, machine_id, reported_by, description, category, urgency, status,
      checklist_instance_id
    ) values (
      v_farm, v_machine, v_actor,
      left(format('%s, %s%s', coalesce(v_name, 'Checklist'), r.label,
             case when coalesce(btrim(r.notes), '') = '' then ''
                  else format(': %s', r.notes) end), 1000),
      'checklist', r.urgency, 'open', p_instance
    )
    returning id into v_fault;
    if r.opens_job then
      perform app.open_job_for_failed_check(v_fault);
    end if;
    v_count := v_count + 1;
  end loop;

  update public.checklist_instances
     set defects_raised_at = now()
   where id = p_instance
     and farm_id = v_farm;

  return v_count;
end $$;

revoke execute on function public.record_checklist_defects(uuid, uuid) from public, anon;
grant execute on function public.record_checklist_defects(uuid, uuid)
  to authenticated, service_role;
