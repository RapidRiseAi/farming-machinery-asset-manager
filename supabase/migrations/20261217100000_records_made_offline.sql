-- A record made with no signal keeps the address the phone gave it (17 Dec 2026, the founder: "if i
-- make a record offline i should be able to view it and use it etc as normally").
--
-- A job card or work request made offline is opened, and worked on (lines added to the job card),
-- on the phone before FLEETWISE has seen it. Everything added to it names it by id, so the id has to
-- be the one it will have on FLEETWISE: the form's own one-time intake id (p_capture), which the
-- phone already holds. Unchanged otherwise: the same checks, the same answer for a retried save.
-- When that id is somehow taken (it never was: a random id per form), a new one is made as before.

create or replace function public.create_job_card_intake(p_capture uuid, p_job jsonb)
returns uuid
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
declare v_actor uuid:=auth.uid(); v_role user_role; v_farm uuid; v_payload jsonb; v_id uuid; v_existing record;
begin
 if v_actor is null or p_capture is null or p_job is null or jsonb_typeof(p_job)<>'object' then
   raise exception 'Invalid job intake.' using errcode='22023'; end if;
 v_payload:=app.intake_payload('job',p_job);
 v_farm:=(v_payload->>'farm_id')::uuid;
 v_role:=app.effective_farm_role(v_actor,v_farm);
 if not coalesce(v_role in ('owner','manager','mechanic','rr_admin'),false) and app.current_app_role() is distinct from 'workshop' then
   raise exception 'Not permitted to create work.' using errcode='42501'; end if;
 if nullif(v_payload->>'reported_problem','') is null then raise exception 'Describe the required work.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('work-intake:'||p_capture::text,0));
 if exists(select 1 from public.work_requests where intake_capture=p_capture) then
   raise exception 'This capture was already saved with different intake details.' using errcode='23514'; end if;
 select id,intake_actor,intake_payload into v_existing from public.job_cards where intake_capture=p_capture and deleted_at is null;
 if found then
   if v_existing.intake_actor<>v_actor or v_existing.intake_payload is distinct from v_payload then
     raise exception 'This capture was already saved with different intake details.' using errcode='23514'; end if;
   return v_existing.id;
 end if;
 -- The phone's own id for the card (see the note at the top), unless it is somehow taken.
 v_id := case when exists(select 1 from public.job_cards where id=p_capture) then gen_random_uuid() else p_capture end;
 insert into public.job_cards(id,farm_id,machine_id,type,status,work_mode,workshop_id,external_provider_name,
   reported_problem,created_from_fault_id,mechanic_user_id,vat_rate_bps,date_in,intake_capture)
 values(v_id,v_farm,(v_payload->>'machine_id')::uuid,(v_payload->>'type')::job_card_type,'open',v_payload->>'work_mode',
   (v_payload->>'workshop_id')::uuid,v_payload->>'external_provider_name',v_payload->>'reported_problem',
   (v_payload->>'created_from_fault_id')::uuid,
   case when v_role='mechanic' or app.current_app_role()='workshop' then v_actor end,
   coalesce((p_job->>'vat_rate_bps')::int,1500),coalesce((p_job->>'date_in')::date,(now() at time zone 'Africa/Johannesburg')::date),p_capture)
 returning id into v_id;
 return v_id;
end $function$;
revoke execute on function public.create_job_card_intake(uuid,jsonb) from public,anon;
grant execute on function public.create_job_card_intake(uuid,jsonb) to authenticated;
comment on function public.create_job_card_intake(uuid,jsonb) is
  '20261217100000: a job card made offline keeps the id the phone gave it (its intake id).';

create or replace function public.create_work_request_intake(p_capture uuid, p_request jsonb)
returns uuid
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
declare v_actor uuid:=auth.uid(); v_farm uuid; v_payload jsonb; v_id uuid; v_existing record;
begin
 if v_actor is null or p_capture is null or p_request is null or jsonb_typeof(p_request)<>'object' then
   raise exception 'Invalid work intake.' using errcode='22023'; end if;
 v_payload:=app.intake_payload('request',p_request);
 v_farm:=(v_payload->>'farm_id')::uuid;
 if not coalesce(app.effective_farm_role(v_actor,v_farm) in ('owner','manager','rr_admin'),false) then
   raise exception 'Only the receiving farm can request work.' using errcode='42501'; end if;
 if v_payload->>'workshop_id' is null then raise exception 'Choose the contractor.' using errcode='22023'; end if;
 if coalesce(v_payload->>'description',v_payload->>'title') is null then raise exception 'Describe the required work.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('work-intake:'||p_capture::text,0));
 if exists(select 1 from public.job_cards where intake_capture=p_capture) then
   raise exception 'This capture was already saved with different intake details.' using errcode='23514'; end if;
 select id,intake_actor,intake_payload into v_existing from public.work_requests where intake_capture=p_capture and deleted_at is null;
 if found then
   if v_existing.intake_actor<>v_actor or v_existing.intake_payload is distinct from v_payload then
     raise exception 'This capture was already saved with different intake details.' using errcode='23514'; end if;
   return v_existing.id;
 end if;
 v_id := case when exists(select 1 from public.work_requests where id=p_capture) then gen_random_uuid() else p_capture end;
 insert into public.work_requests(id,farm_id,machine_id,workshop_id,kind,job_card_type,priority,status,title,description,
   created_from_fault_id,vat_rate_bps,created_by,intake_capture)
 values(v_id,v_farm,(v_payload->>'machine_id')::uuid,(v_payload->>'workshop_id')::uuid,
   (v_payload->>'kind')::work_request_kind,(v_payload->>'job_card_type')::job_card_type,
   (v_payload->>'priority')::work_request_priority,'requested',v_payload->>'title',v_payload->>'description',
   (v_payload->>'created_from_fault_id')::uuid,coalesce((p_request->>'vat_rate_bps')::int,1500),v_actor,p_capture)
 returning id into v_id;
 insert into public.work_request_events(farm_id,work_request_id,from_status,to_status,note,by_user)
   values(v_farm,v_id,null,'requested',v_payload->>'description',v_actor);
 return v_id;
end $function$;
revoke execute on function public.create_work_request_intake(uuid,jsonb) from public,anon;
grant execute on function public.create_work_request_intake(uuid,jsonb) to authenticated;
comment on function public.create_work_request_intake(uuid,jsonb) is
  '20261217100000: a work request made offline keeps the id the phone gave it (its intake id).';
