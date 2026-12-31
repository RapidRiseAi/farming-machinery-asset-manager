-- A mechanic can say "this one is mine", and a job card made by mistake can be taken back (30 Dec 2026, open request 48).
--
--   1. Only the owner or a manager could put a name on a job. So the mechanic doing the work had no way to say so, every
--      job stood there with nobody on it, also while it was being worked on, and no list could tell a mechanic which jobs
--      are theirs. A mechanic may now put their OWN name on a job of the farm's own team that nobody has, and take it off
--      again. Giving a job to somebody else, or taking it from somebody, stays with the owner and the managers.
--   2. No screen could remove a job card. One opened by mistake, or for a problem that went away by itself, stayed on the
--      list for good, kept its problem "in a job", its parts off the shelf and their cost on the vehicle, unless somebody
--      wrote up work that was never done. remove_job_card takes it all back, as long as it is not on record yet.

-- == 1. Whose job it is ===========================================================================================
do $$
declare
  definition text := replace(pg_get_functiondef('public.app_guard_jobcard_workflow()'::regprocedure), chr(13), '');
  old_rule text := '    and not (coalesce(v_role in (''owner'',''manager'',''rr_admin''),false) or (app.current_app_role()=''workshop'' and app.user_workshop_id()=new.workshop_id)) then';
  new_rule text := '    and not (coalesce(v_role in (''owner'',''manager'',''rr_admin''),false) or (app.current_app_role()=''workshop'' and app.user_workshop_id()=new.workshop_id)
      -- A mechanic: their own name on a job nobody has, or off one of their own (20261230140000).
      or (coalesce(v_role=''mechanic'',false) and new.work_mode=''internal''
          and coalesce(old.mechanic_user_id,auth.uid())=auth.uid() and coalesce(new.mechanic_user_id,auth.uid())=auth.uid())) then';
begin
  if position('(20261230140000)' in definition) = 0 then
    if (length(definition) - length(replace(definition, old_rule, ''))) / length(old_rule) <> 1 then
      raise exception 'app_guard_jobcard_workflow has changed since this was written: read it again before editing it.';
    end if;
    execute replace(definition, old_rule, new_rule);
  end if;
end $$;

-- == 2. A job card taken back =====================================================================================
create or replace function public.remove_job_card(p_job uuid) returns void
language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  card public.job_cards%rowtype;
begin
  if auth.uid() is null or not app.job_card_worker(auth.uid(), p_job) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into card from public.job_cards where id = p_job and deleted_at is null for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform app.require_open_farm(card.farm_id, true);

  -- What was finished, billed or claimed for is a record; it is corrected, never taken away.
  if card.locked or card.status in ('completed', 'approved') then
    raise exception 'job-remove-finished' using errcode = '23514';
  end if;
  if exists (select 1 from public.work_requests w where w.job_card_id = card.id and w.deleted_at is null) then
    raise exception 'job-remove-request' using errcode = '23514';
  end if;
  if exists (select 1 from public.cost_entries c
              where c.source_type = 'job_card' and c.source_id = card.id and c.type = 'invoice' and c.deleted_at is null)
     or exists (select 1 from public.attachments a
                 where a.parent_type = 'job_card' and a.parent_id = card.id and a.kind = 'invoice' and a.deleted_at is null) then
    raise exception 'job-remove-invoice' using errcode = '23514';
  end if;
  if exists (select 1 from public.warranty_claims w where w.job_card_id = card.id and w.deleted_at is null) then
    raise exception 'job-remove-claim' using errcode = '23514';
  end if;
  -- A mechanic takes back a card nothing was written on yet; after that it is the owner's or a manager's to remove.
  if app.effective_farm_role(auth.uid(), card.farm_id) = 'mechanic'
     and (card.status not in ('reported', 'open')
          or exists (select 1 from public.job_card_lines l where l.job_card_id = card.id and l.deleted_at is null)) then
    raise exception 'job-remove-started' using errcode = '23514';
  end if;

  -- The lines first, while the card still is one: their own triggers take the cost off the vehicle and put a part that
  -- came off the shelf back on it.
  update public.job_card_lines set deleted_at = clock_timestamp(), deleted_by = auth.uid()
   where job_card_id = card.id and deleted_at is null;
  -- A part taken out by hand for this job was still taken out, for the same vehicle.
  update public.stock_movements set job_card_id = null
   where job_card_id = card.id and job_card_line_id is null and deleted_at is null;
  -- The problem it was opened for is open again, and may get another card. So may an incident.
  update public.faults set status = 'open', job_card_id = null
   where job_card_id = card.id and deleted_at is null and status = 'in_job';
  update public.incidents set job_card_id = null where job_card_id = card.id and deleted_at is null;
  update public.job_cards set deleted_at = clock_timestamp(), deleted_by = auth.uid() where id = card.id;
end $$;
revoke execute on function public.remove_job_card(uuid) from public, anon;
grant execute on function public.remove_job_card(uuid) to authenticated;
comment on function public.remove_job_card(uuid) is
  'Takes back a job card that is not done yet: its lines, their cost and the parts from the shelf, and its problem is open again (20261230140000).';
