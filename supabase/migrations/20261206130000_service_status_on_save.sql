-- A service line's status is right the moment it is saved (6 December 2026).
--
-- Adding a line, editing its "last done" or applying a template wrote status 'ok' and left the
-- truth to the next meter reading or the nightly pass (app.recalc_all_due). So a plan entered
-- for a tractor already past its oil change said "OK" on the machine, on the dashboard and in
-- the service list until the next night: on a populated test farm, JD 6155M was 127 hours past
-- its oil change and a bakkie a fortnight past its six-month service, and both read OK.
--
-- The app now asks the engine itself to run for that machine straight after such a save. The
-- engine (app.recalc_machine_service) is unchanged and stays the only rule; this is a checked
-- door to it for the people who may change a machine's service plan. (A trigger was tried
-- first and dropped: test fixtures across the suites set a line's status directly, and a
-- trigger would have silently overridden every one of them.)

create or replace function public.service_plan_refresh(p_machine uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_farm uuid;
begin
  select farm_id into v_farm from public.machines where id = p_machine and deleted_at is null;
  if v_farm is null or not app.has_farm_access(v_farm)
     or coalesce(app.effective_farm_role((select auth.uid()), v_farm)::text, '') not in ('rr_admin', 'owner', 'manager') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Like every change a person makes: not on a farm that is suspended or closed.
  perform app.require_open_farm(v_farm, true);
  perform app.recalc_machine_service(p_machine);
end $$;

revoke all on function public.service_plan_refresh(uuid) from public, anon;
grant execute on function public.service_plan_refresh(uuid) to authenticated;

comment on function public.service_plan_refresh(uuid) is
  'Recompute one machine''s service-line due dates and statuses after its plan was edited (owners and managers of its farm).';

-- The lines saved before this, with whatever status they were given, set right now.
select app.recalc_all_due();
