-- The admin home shows when FLEETWISE was down (9 December 2026).
--
-- The founder asked for downtime to show in the admin. The API watchdog (20261204090000,
-- 20261207090000) already records each time it had to restart the database's API
-- (app.api_watchdog_events, 'restart_requested') and each sign-in token the API refused
-- (app.api_token_faults, the 7 Dec PGRST303 outage), but nothing could read them: both tables
-- are closed to every role, by design. This answers Rapid Rise with the counts and the latest
-- of each over 30 days, and nobody else (refused outright). UptimeRobot and Sentry stay in their
-- own dashboards and emails; these are FLEETWISE's own records of trouble.

create or replace function public.admin_system_health()
returns table (
  restarts_30d       integer,
  last_restart       timestamptz,
  not_armed_30d      integer,
  token_faults_30d   integer,
  last_token_fault   timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not app.is_rr_admin() then raise exception 'Rapid Rise only.' using errcode = '42501'; end if;
  return query
  select
    (select count(*)::integer from app.api_watchdog_events e
      where e.kind = 'restart_requested' and e.at > now() - interval '30 days'),
    (select max(e.at) from app.api_watchdog_events e where e.kind = 'restart_requested'),
    (select count(*)::integer from app.api_watchdog_events e
      where e.kind = 'restart_not_armed' and e.at > now() - interval '30 days'),
    (select count(*)::integer from app.api_token_faults f where f.at > now() - interval '30 days'),
    (select max(f.at) from app.api_token_faults f);
end $$;
revoke execute on function public.admin_system_health() from public, anon;
grant execute on function public.admin_system_health() to authenticated;
comment on function public.admin_system_health() is
  'Rapid Rise only: API restarts the watchdog asked for, times it could not, and refused sign-in '
  'tokens, over 30 days, with the latest of each (20261209220000).';
