-- A photo sent on WhatsApp can be seen, second gate (16 December 2026).
--
-- 20261212090000 fixed app.storage_object_visible, the PERMISSIVE read rule on storage.objects,
-- so a WhatsApp photo filed at `{farm}/whatsapp/{link}/{hash}.jpg` was no longer refused there.
-- But storage.objects has a second, RESTRICTIVE read rule, "financial objects disclosure"
-- (20260908112728), and its function app.storage_cost_visible cast the second folder to a uuid in
-- the same block as the farm. "whatsapp" is not a uuid, the cast threw, the handler answered
-- false, and the restrictive rule refused the file to everyone, the owner included. The founder
-- reported a Hilux breakdown with a photo on 16 Dec: the fault and its job card showed no photo
-- although the attachment row and the stored file were both there.
--
-- Now the farm and the second folder are read separately, as in storage_object_visible. The second
-- folder is only used for the partner-docs bucket, where it must be a document id; everywhere else
-- a named folder is fine. Nothing else changes: a person who may see the farm's costs sees every
-- file; anyone else is refused only an invoice, or a doc on a job card or work request.

create or replace function app.storage_cost_visible(p_bucket text, p_name text)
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
    v_farm := nullif(split_part(p_name, '/', 1), '')::uuid;
  exception when invalid_text_representation then
    return false;
  end;
  begin
    v_parent := nullif(split_part(p_name, '/', 2), '')::uuid;
  exception when invalid_text_representation then
    v_parent := null;  -- a named folder (whatsapp/...), not a record id
  end;

  if p_bucket = 'partner-docs' then
    return v_parent is not null and app.partner_doc_visible_by_id(v_parent);
  end if;
  if p_bucket not in ('machine-photos','machine-docs','fault-photos','fault-voice','jobcard-photos','checklist-photos') then
    return true;
  end if;
  if app.can_view_farm_costs(v_farm) then
    return true;
  end if;
  return not exists (
    select 1 from public.attachments a
     where a.farm_id = v_farm and a.storage_path = p_name
       and (a.kind = 'invoice' or (a.parent_type in ('work_request','job_card') and a.kind = 'doc'))
       and not (app.current_app_role() = 'workshop' and a.parent_type = 'work_request'
                and app.work_request_visible(a.parent_id))
  );
end $function$;

revoke execute on function app.storage_cost_visible(text, text) from public, anon;
grant  execute on function app.storage_cost_visible(text, text) to authenticated, service_role;
comment on function app.storage_cost_visible(text, text) is
  'Restrictive read gate on farm files (costs): a named second folder (whatsapp/...) no longer refuses everyone (20261216090000).';
