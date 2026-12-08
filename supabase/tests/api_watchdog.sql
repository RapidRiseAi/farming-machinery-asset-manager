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

-- New sign-ins refused (20261207090000): reports in two different minutes, three in all, are stuck.
do $t$
begin
  if not app.api_watchdog_token_stuck(3, 2) then raise exception 'three reports over two minutes should count as stuck'; end if;
  if app.api_watchdog_token_stuck(30, 1) then raise exception 'one burst in one minute counted as stuck'; end if;
  if app.api_watchdog_token_stuck(2, 2) then raise exception 'two reports counted as stuck'; end if;
  if app.api_watchdog_token_stuck(0, 0) or app.api_watchdog_token_stuck(null, null) then raise exception 'no reports counted as stuck'; end if;
  if has_function_privilege('anon', 'public.report_api_token_fault(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.report_api_token_fault(text)', 'EXECUTE') then
    raise exception 'a person can report token faults';
  end if;
  if not has_function_privilege('service_role', 'public.report_api_token_fault(text)', 'EXECUTE') then
    raise exception 'the app cannot report token faults';
  end if;
  if has_function_privilege('authenticated', 'app.api_watchdog_token_stuck(integer, integer, integer, integer)', 'EXECUTE')
     or has_table_privilege('service_role', 'app.api_token_faults', 'SELECT') then
    raise exception 'the token fault log is reachable from outside the database';
  end if;
  -- Only PGRST303 is kept, and at most 30 a minute.
  perform public.report_api_token_fault('PGRST301');
  perform public.report_api_token_fault(null);
  if (select count(*) from app.api_token_faults) <> 0 then raise exception 'a code other than PGRST303 was kept'; end if;
  for i in 1..35 loop perform public.report_api_token_fault('PGRST303'); end loop;
  if (select count(*) from app.api_token_faults) <> 30 then raise exception 'reports past 30 a minute were kept: %', (select count(*) from app.api_token_faults); end if;
  if (public.api_watchdog_status()->>'token_faults_1h')::int <> 30 then raise exception 'status does not count the reports'; end if;
end $t$;

-- The live probe and the alerts (20261208090000): off without their secrets, out of reach of every
-- key, and an alert that cannot be sent never stops the watchdog.
do $t$
declare s jsonb;
begin
  s := public.api_watchdog_status();
  if not (s ? 'live_probe_armed' and s ? 'alerts_armed') then raise exception 'status lacks the probe and alert flags: %', s; end if;
  if (s->>'live_probe_armed')::boolean or (s->>'alerts_armed')::boolean then
    raise exception 'live probe or alerts armed without their secrets in a test database';
  end if;
  -- No Vault, no pg_net here: the alert must return quietly, not raise into the tick.
  perform app.api_watchdog_alert('restart_requested', 'token_clock');
  if app.uptime_monitor_tidy() <> 0 then raise exception 'the tidy removed sessions in a test database'; end if;
  if has_function_privilege('service_role', 'app.api_watchdog_alert(text, text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.api_watchdog_alert(text, text)', 'EXECUTE')
     or has_function_privilege('anon', 'app.api_watchdog_alert(text, text)', 'EXECUTE') then
    raise exception 'anyone but the database can send a watchdog alert';
  end if;
  if has_function_privilege('service_role', 'app.uptime_monitor_tidy()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app.uptime_monitor_tidy()', 'EXECUTE') then
    raise exception 'the monitor tidy is reachable from outside the database';
  end if;
end $t$;

rollback;
