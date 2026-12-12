-- A photo sent on WhatsApp can be seen (12 December 2026).
--
-- The founder sent a photo of a breakdown on WhatsApp; the fault was reported with it, but the
-- fault and its job card showed no photo, and Sentry reported "faults:media-url: read failed" and
-- "jobcards:fault-media-url: read failed". The WhatsApp worker files a photo at
-- `{farm}/whatsapp/{link}/{hash}.jpg` (20261104210000), and app.storage_object_visible (0403) cast
-- the second folder to a uuid inside the same block as the farm: "whatsapp" is not a uuid, the cast
-- threw, and the function answered false for everyone, so no signed link could be made.
--
-- Now the farm and the second folder are read separately. Farm access is checked first, as before;
-- everyone on the farm side sees the farm's files, as before. A partner sees a WhatsApp photo only
-- when the fault it became belongs to a vehicle its scope shows (found by the attachment's path).

create or replace function app.storage_object_visible(p_bucket text, p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_farm   uuid;
  v_parent uuid;
begin
  begin
    v_farm := nullif((storage.foldername(p_name))[1], '')::uuid;
  exception when others then
    return false;
  end;
  begin
    v_parent := nullif((storage.foldername(p_name))[2], '')::uuid;
  exception when others then
    v_parent := null;  -- a named folder (whatsapp/...), not a record id
  end;

  if v_farm is null or not app.has_farm_access(v_farm) then
    return false;
  end if;

  if app.is_rr_admin() or app.current_app_role() is distinct from 'workshop' then
    return true;
  end if;

  if p_bucket = 'partner-docs' then
    return app.partner_doc_visible_by_id(v_parent);
  elsif p_bucket in ('machine-photos', 'machine-docs') then
    return app.partner_machine_visible(v_farm, v_parent);
  elsif p_bucket in ('fault-photos', 'fault-voice') then
    if v_parent is null then
      return exists (select 1 from public.attachments a join public.faults f on f.id = a.parent_id
                      where a.storage_path = p_name and a.parent_type = 'fault' and a.deleted_at is null
                        and f.farm_id = v_farm and app.partner_machine_visible(f.farm_id, f.machine_id));
    end if;
    return exists (select 1 from public.faults f
                   where f.id = v_parent and app.partner_machine_visible(f.farm_id, f.machine_id));
  elsif p_bucket = 'jobcard-photos' then
    return exists (select 1 from public.job_cards jc
                   where jc.id = v_parent and app.partner_machine_visible(jc.farm_id, jc.machine_id))
        or exists (select 1 from public.work_requests wr
                   where wr.id = v_parent and app.partner_machine_visible(wr.farm_id, wr.machine_id));
  elsif p_bucket = 'checklist-photos' then
    return exists (select 1 from public.checklist_instances ci
                   where ci.id = v_parent and app.partner_machine_visible(ci.farm_id, ci.machine_id));
  end if;

  return false;
end $function$;

revoke execute on function app.storage_object_visible(text, text) from public, anon;
grant  execute on function app.storage_object_visible(text, text) to authenticated, service_role;
comment on function app.storage_object_visible(text, text) is
  'Who may read a farm-bucket object: farm access first; a named second folder (whatsapp/...) no longer refuses everyone (20261212090000).';
