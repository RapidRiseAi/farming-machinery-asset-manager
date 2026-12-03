-- 20261203090000_drive_routes.sql
-- How far each drive went by its recorded route, for the list of drives (3 Dec 2026).
--
-- The founder's drive of 30 November recorded 5 035 positions and was shown nowhere: the drive
-- list printed only typed odometer readings, and the route was drawn on a trip's page alone.
-- Summing a route on the page would mean reading every position of every drive in the list.
-- This sums it in the database, with the same rules as the map (src/lib/map-data.ts
-- routeSegments, src/lib/limits.ts): a step longer in time than 10 minutes is a gap in the
-- recording and is not distance; a step over 2 km that would need more than 250 km/h is a bad fix.
--
-- SECURITY INVOKER: the caller's own row rules on asset_positions apply, so an owner or manager
-- sums the whole business's drives and a driver only their own; a stranger gets nothing back.
-- Additive: one new function.

create or replace function public.driving_session_routes(p_sessions uuid[])
returns table (session_id uuid, points integer, km numeric, first_at timestamptz, last_at timestamptz)
language sql stable security invoker set search_path = public, pg_temp as $$
  with ordered as (
    select p.session_id, p.recorded_at, p.lat, p.lng,
           lag(p.recorded_at) over w as prev_at, lag(p.lat) over w as prev_lat, lag(p.lng) over w as prev_lng
      from public.asset_positions p
     where p.session_id = any(p_sessions)
    window w as (partition by p.session_id order by p.recorded_at, p.id)
  ), steps as (
    select o.*,
           extract(epoch from (o.recorded_at - o.prev_at)) as secs,
           case when o.prev_lat is null then 0
                else 6371 * 2 * asin(least(1, sqrt(
                       power(sin(radians(o.lat - o.prev_lat) / 2), 2)
                       + cos(radians(o.prev_lat)) * cos(radians(o.lat)) * power(sin(radians(o.lng - o.prev_lng) / 2), 2))))
           end as step_km
      from ordered o
  )
  select s.session_id,
         count(*)::integer,
         round(coalesce(sum(s.step_km) filter (
           where s.prev_at is not null
             and s.secs <= 600
             and not (s.step_km > 2 and s.step_km / greatest(s.secs / 3600.0, 1 / 3600.0) > 250)), 0)::numeric, 2),
         min(s.recorded_at),
         max(s.recorded_at)
    from steps s
   group by s.session_id;
$$;

revoke all on function public.driving_session_routes(uuid[]) from public, anon;
grant execute on function public.driving_session_routes(uuid[]) to authenticated;
comment on function public.driving_session_routes(uuid[]) is
  'Recorded distance per drive, the map''s gap and bad-fix rules, under the caller''s own row rules (20261203090000).';
