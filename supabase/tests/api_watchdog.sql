-- The API watchdog (20261204090000): when it restarts the project, and that nobody but the
-- database itself can reach it. The scheduling and the HTTP calls need hosted pg_cron, pg_net and
-- Vault, so here only the decision and the access are tested.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

do $t$
declare n timestamptz := '2026-12-04 20:00:00+00';
begin
  -- Three "down" in a row, no restart before: restart.
  if not app.api_watchdog_decide(array['down','down','down'], null, 0, n) then raise exception 'three downs should restart'; end if;
  -- Newest first: the newest answer is "up", so the database is back.
  if app.api_watchdog_decide(array['up','down','down','down'], null, 0, n) then raise exception 'restarted although the newest answer is up'; end if;
  -- Two downs are not enough; one up among the three newest is not a streak.
  if app.api_watchdog_decide(array['down','down'], null, 0, n) then raise exception 'two downs restarted'; end if;
  if app.api_watchdog_decide(array['down','up','down','down'], null, 0, n) then raise exception 'a broken streak restarted'; end if;
  if app.api_watchdog_decide('{}'::text[], null, 0, n) then raise exception 'no answers restarted'; end if;
  if app.api_watchdog_decide(null, null, 0, n) then raise exception 'null answers restarted'; end if;
  -- The cooldown: not again within 20 minutes of the last restart, again after.
  if app.api_watchdog_decide(array['down','down','down'], n - interval '10 minutes', 1, n) then raise exception 'restarted within the cooldown'; end if;
  if not app.api_watchdog_decide(array['down','down','down'], n - interval '25 minutes', 1, n) then raise exception 'not restarted after the cooldown'; end if;
  -- The daily cap: never a fourth time in a day.
  if app.api_watchdog_decide(array['down','down','down'], n - interval '2 hours', 3, n) then raise exception 'restarted past the daily cap'; end if;
end $t$;

do $t$
declare s jsonb;
begin
  s := public.api_watchdog_status();
  if not (s ? 'armed' and s ? 'restarts_24h' and s ? 'last_restart_at' and s ? 'would_have_restarted_24h') then
    raise exception 'status shape: %', s;
  end if;
  if (s->>'armed')::boolean then raise exception 'armed without a token in a test database'; end if;
  if has_function_privilege('anon', 'public.api_watchdog_status()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.api_watchdog_status()', 'EXECUTE') then
    raise exception 'the watchdog status is for the service key only';
  end if;
  if has_function_privilege('authenticated', 'app.api_watchdog_tick()', 'EXECUTE')
     or has_function_privilege('service_role', 'app.api_watchdog_tick()', 'EXECUTE') then
    raise exception 'only the database scheduler runs the watchdog';
  end if;
  if has_table_privilege('authenticated', 'app.api_watchdog_events', 'SELECT') then
    raise exception 'the watchdog log is readable with a person''s key';
  end if;
end $t$;

rollback;
