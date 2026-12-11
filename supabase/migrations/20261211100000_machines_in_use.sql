-- "In use" or "Available" on every vehicle (marketing post 8, founder 11 December 2026).
--
-- A drive a driver started (driving_sessions with no end, 20261003142805) is the truth about
-- which vehicle is out right now. The vehicle list and a vehicle's page could not say it: the
-- sessions table answers a driver only about their OWN drives (app.driving_access), so a list
-- built from it would show a driver every other vehicle as free while someone is driving it.
--
-- `public.machines_in_use(farm)` answers, for the vehicles the caller may see (the same three
-- conditions as the machines_sel policy: the business, an operator only their assigned
-- vehicles, a partner only what its scope shows), which are out now and since when. Who is
-- driving is named to the owner, managers and mechanics, and to a driver about their own drive;
-- everyone else gets the fact without the name. No place, no route.

create or replace function public.machines_in_use(p_farm uuid)
returns table (machine_id uuid, driver_name text, started_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role public.user_role;
begin
  if v_uid is null or p_farm is null or not app.has_farm_access(p_farm) then
    return;
  end if;
  perform app.require_open_farm(p_farm, false);
  v_role := app.effective_farm_role(v_uid, p_farm);
  return query
    select s.machine_id,
           case when app.is_rr_admin() or v_role in ('owner', 'manager', 'mechanic') or s.driver_id = v_uid
                then u.name end,
           s.started_at
      from public.driving_sessions s
      join public.machines m on m.id = s.machine_id and m.farm_id = s.farm_id
      left join public.users u on u.id = s.driver_id
     where s.farm_id = p_farm
       and s.ended_at is null
       and m.deleted_at is null
       and (v_role is distinct from 'operator' or m.assigned_operator_id = v_uid)
       and app.partner_machine_visible(m.farm_id, m.id);
end $$;
revoke all on function public.machines_in_use(uuid) from public, anon;
grant execute on function public.machines_in_use(uuid) to authenticated, service_role;
