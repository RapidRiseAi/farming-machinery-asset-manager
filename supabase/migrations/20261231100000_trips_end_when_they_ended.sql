-- A trip's times are when it happened (open request 48, 31 Dec 2026).
--
-- Starting a trip, signing off a load and finishing all wrote `now()`, the moment FLEETWISE heard of it:
--   * a driver who forgot to finish on Friday and remembered on Monday closed a trip of three days, and nobody could say
--     otherwise;
--   * a trip driven where there is no signal started, delivered and ended in the minute the phone found signal again.
-- Each now takes the moment the person pressed the button (app.capture_made_at(): the phone's, for a save it kept), and
-- finishing may be told when the trip was over (`p_ended`), by the driver as well as the office. Never before what is
-- already on record (the trip's start, the last thing recorded on its drive), never ahead of now.
--
-- A drive ended by hand is typed to the minute: 19:22, while its start was recorded at 19:22:28. That was refused as "out of
-- order", so a forgotten drive could not be ended at the time its own page filled in. The recorded moment stands.
--
-- The refusals of the trip functions become codes the app has words for: a trip the office had finished meanwhile told its
-- driver that "the reading at the end cannot be below the reading at the start".

create or replace function public.trip_start(p_trip uuid, p_reading numeric)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.trips%rowtype;
  v_session uuid;
  v_at timestamptz := least(app.capture_made_at(), now());
begin
  select * into v from public.trips where id = p_trip and deleted_at is null for update;
  if not found then raise exception 'no such trip' using errcode = 'P0002'; end if;
  if v.driver_id is distinct from auth.uid() and not app.trips_manager(v.farm_id) then
    raise exception 'this trip is not yours' using errcode = '42501';
  end if;
  perform app.require_open_farm(v.farm_id, true);
  if v.status <> 'planned' then raise exception 'trip-already-started' using errcode = '22023'; end if;
  update public.trips set status = 'underway', started_at = v_at, opening_reading = p_reading where id = p_trip;

  if v.driver_id is not null then
    select id into v_session from public.driving_sessions
     where machine_id = v.machine_id and driver_id = v.driver_id and ended_at is null;
    if v_session is null then
      begin
        -- A start the phone kept may reach back over a drive that has ended since: this one begins where that one ended.
        perform app.write_driving_event(v.farm_id, v.machine_id, v.driver_id, 'start',
                                        greatest(v_at, (select max(s.ended_at) from public.driving_sessions s
                                                         where s.machine_id = v.machine_id or s.driver_id = v.driver_id)),
                                        left(v.origin, 200), null, null, null, auth.uid(), null, null);
        select id into v_session from public.driving_sessions
         where machine_id = v.machine_id and driver_id = v.driver_id and ended_at is null;
      exception when sqlstate '22023' or sqlstate '42501' then
        -- Driving something else, or the vehicle is with somebody else: the trip goes ahead.
        v_session := null;
      end;
    end if;
    update public.trips set driving_session_id = v_session where id = p_trip;
  end if;
end $$;

-- The build before this one calls it with two arguments: the third has a default, so both find this function.
drop function if exists public.trip_finish(uuid, numeric);
create or replace function public.trip_finish(p_trip uuid, p_reading numeric, p_ended timestamptz default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.trips%rowtype;
  v_after timestamptz;
  v_at timestamptz;
begin
  select * into v from public.trips where id = p_trip and deleted_at is null for update;
  if not found then raise exception 'no such trip' using errcode = 'P0002'; end if;
  if v.driver_id is distinct from auth.uid() and not app.trips_manager(v.farm_id) then
    raise exception 'this trip is not yours' using errcode = '42501';
  end if;
  perform app.require_open_farm(v.farm_id, true);
  if v.status <> 'underway' then raise exception 'trip-not-underway' using errcode = '22023'; end if;
  if p_reading is not null and v.opening_reading is not null and p_reading < v.opening_reading then
    raise exception 'trip-reading' using errcode = '22023';
  end if;

  -- What is already on record: it cannot have ended before that.
  select greatest(v.started_at, max(e.occurred_at)) into v_after
    from public.driving_events e
    join public.driving_sessions s on s.id = e.session_id and s.ended_at is null
   where e.session_id = v.driving_session_id;
  -- A typed time knows no seconds, so the minute is what is compared.
  if p_ended < date_trunc('minute', v_after) or p_ended > now() + interval '5 minutes' then
    raise exception 'trip-ended-time' using errcode = '22023';
  end if;
  v_at := greatest(least(coalesce(p_ended, app.capture_made_at()), now()), v_after);

  update public.trips set status = 'completed', ended_at = v_at, closing_reading = p_reading where id = p_trip;

  if v.driving_session_id is not null
     and exists (select 1 from public.driving_sessions where id = v.driving_session_id and ended_at is null) then
    begin
      perform app.write_driving_event(v.farm_id, v.machine_id, v.driver_id, 'end', v_at,
                                      left(v.destination, 200), null, null, null, auth.uid(), null, null);
    exception when sqlstate '22023' or sqlstate '42501' then
      null;
    end;
  end if;
end $$;
revoke all on function public.trip_finish(uuid, numeric, timestamptz) from public, anon;
grant execute on function public.trip_finish(uuid, numeric, timestamptz) to authenticated, service_role;
comment on function public.trip_finish(uuid, numeric, timestamptz) is
  'Finishes a trip and the drive it started, now, when the phone kept the save, or when the person says it was over (20261231100000).';

-- == Two functions that change in one place ==============================================================================
do $do$
declare
  r record;
  v_text text;
begin
  for r in
    select * from (values
      ('public.trip_job_deliver(uuid,text,text,text,text,text,double precision,double precision)'::regprocedure,
       $old$set status = p_status, delivered_at = now(),$old$,
       $new$set status = p_status, delivered_at = least(app.capture_made_at(), now()),$new$),
      ('public.trip_job_deliver(uuid,text,text,text,text,text,double precision,double precision)'::regprocedure,
       $old$raise exception 'this has already been closed' using$old$,
       $new$raise exception 'trip-load-closed' using$new$),
      ('public.trip_job_deliver(uuid,text,text,text,text,text,double precision,double precision)'::regprocedure,
       $old$raise exception 'say who received it' using$old$,
       $new$raise exception 'trip-received-by' using$new$),
      ('public.record_manual_driving_event(uuid,uuid,uuid,uuid,text,uuid,timestamptz,text,text,numeric,text,text[],double precision,double precision,integer)'::regprocedure,
       $old$  result:=public.record_driving_event(p_farm,p_machine,p_driver,p_kind,coalesce(p_at,now()),p_location,p_notes,p_lat,p_lng,p_session);$old$,
       $new$  -- A time typed to the minute, in the same minute as the last thing recorded: that moment (20261231100000).
  result:=public.record_driving_event(p_farm,p_machine,p_driver,p_kind,
    coalesce((select max(e.occurred_at) from public.driving_events e where e.session_id=p_session
               having p_at<max(e.occurred_at) and p_at>=date_trunc('minute',max(e.occurred_at))),p_at,now()),
    p_location,p_notes,p_lat,p_lng,p_session);$new$)
    ) as x(fn, old, new)
  loop
    v_text := replace(pg_get_functiondef(r.fn), chr(13), '');
    if position(replace(r.new, chr(13), '') in v_text) > 0 then continue; end if;
    if position(replace(r.old, chr(13), '') in v_text) = 0 then
      raise exception '% has another shape than this migration knows: look at it before applying', r.fn;
    end if;
    execute replace(v_text, replace(r.old, chr(13), ''), replace(r.new, chr(13), ''));
  end loop;
end $do$;
