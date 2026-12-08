-- 20261208090000_api_watchdog_live_probe.sql
-- The watchdog tries a real sign-in every minute, and tells the founder when it acts (8 Dec 2026).
--
-- On 7 December Supabase's API refused every NEW sign-in token for almost seven hours. The
-- watchdog's probe (/api/public/db-ping) uses the service key, issued long ago, so it saw nothing,
-- and the token-clock detector (20261207090000) only hears about refusals when a person signs in.
-- On a quiet night nobody does, so nothing would have restarted the project until morning.
--
-- Now, every minute, when the Vault secret `fleetwise_monitor_key` exists, the tick also calls
-- /api/health/live with it (header x-monitor-key). That route signs in as a fenced test account
-- and reads the account's own row with the fresh token; on a PGRST303 it reports through
-- public.report_api_token_fault like any page does. The tick does not read the answer: the
-- existing detector (refusals in two different minutes) decides, so a misconfigured monitor or a
-- failed sign-in for any other reason can never cause a restart. Three minutes of refusals now
-- restart the project with nobody signed in.
--
-- And when the tick asks for a restart, or would have but has no management token, it posts the
-- reason to /api/ops/watchdog-alert, authenticated by the Vault secret
-- `fleetwise_ops_alert_secret` (the app's OPS_ALERT_SECRET), which emails OPS_ALERT_EMAIL and
-- reports to Sentry. "Would have" is posted at most once every six hours. A failed post never
-- stops the watchdog.
--
-- Both secrets are optional and checked each minute: without them the tick behaves exactly as
-- before, and /api/health warns `watchdog_live_probe_off` / `watchdog_alerts_off`.
--
-- The monitor's sign-ins end with a sign-out; app.uptime_monitor_tidy() removes any session one
-- left behind (a sign-out that failed), once a day, as its own scheduled job so a change in the
-- auth schema can never break the minute's work.
--
-- Additive: two functions, the tick and the status read replaced with the same behaviour plus
-- the above, one scheduled job.

create or replace function app.api_watchdog_alert(p_kind text, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_worker text;
  v_secret text;
begin
  select decrypted_secret into v_worker from vault.decrypted_secrets where name = 'fleetwise_whatsapp_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'fleetwise_ops_alert_secret';
  if v_worker is null or v_secret is null then return; end if;
  perform net.http_post(
    url := regexp_replace(v_worker, '/api/cron/whatsapp.*$', '/api/ops/watchdog-alert'),
    body := jsonb_build_object(
      'kind', p_kind,
      'reason', p_reason,
      'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    timeout_milliseconds := 15000);
exception when others then
  -- An alert must never stop the watchdog: no Vault, no pg_net, a full queue.
  raise warning 'api watchdog alert not sent (%)', sqlstate;
end $$;
revoke all on function app.api_watchdog_alert(text, text) from public, anon, authenticated, service_role;

create or replace function app.api_watchdog_tick() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_worker text;
  v_probe text;
  v_token text;
  v_monitor text;
  v_answers text[];
  v_last timestamptz;
  v_today integer;
  v_request bigint;
  v_reports integer;
  v_minutes integer;
  v_reason text := 'db_down';
begin
  select decrypted_secret into v_worker from vault.decrypted_secrets where name = 'fleetwise_whatsapp_worker_url';
  if v_worker is null then return; end if;
  v_probe := regexp_replace(v_worker, '/api/cron/whatsapp.*$', '/api/public/db-ping');

  select coalesce(array_agg(case when r.status_code = 200 then 'up' else 'down' end order by p.sent_at desc), '{}')
    into v_answers
    from app.api_watchdog_probes p
    join net._http_response r on r.id = p.request_id
   where p.sent_at > now() - interval '6 minutes'
     and (r.status_code = 200 or (r.status_code = 503 and r.content like '%"db":"down"%'));

  select max(at), count(*) filter (where at > now() - interval '1 day')
    into v_last, v_today
    from app.api_watchdog_events where kind = 'restart_requested';

  -- New sign-ins refused (PGRST303) since the last restart: the probe cannot see that.
  select count(*), count(distinct date_trunc('minute', at))
    into v_reports, v_minutes
    from app.api_token_faults
   where at > now() - interval '5 minutes'
     and at > coalesce(v_last, '-infinity'::timestamptz);
  if app.api_watchdog_token_stuck(v_reports, v_minutes) then
    v_answers := array['down', 'down', 'down'];
    v_reason := 'token_clock';
  end if;

  if app.api_watchdog_decide(v_answers, v_last, v_today, now()) then
    select decrypted_secret into v_token from vault.decrypted_secrets where name = 'supabase_management_token';
    if v_token is null then
      -- Told at most once every six hours; recorded at most once every twenty minutes, as before.
      if not exists (select 1 from app.api_watchdog_events where kind = 'restart_not_armed' and at > now() - interval '6 hours') then
        perform app.api_watchdog_alert('restart_not_armed', v_reason);
      end if;
      insert into app.api_watchdog_events (kind, detail)
      select 'restart_not_armed', jsonb_build_object('answers', v_answers, 'reason', v_reason)
       where not exists (select 1 from app.api_watchdog_events where kind = 'restart_not_armed' and at > now() - interval '20 minutes');
    else
      v_request := net.http_post(
        url := 'https://api.supabase.com/v1/projects/nmqtcvdwtyggxjjgtnzm/restart',
        body := '{}'::jsonb,
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'),
        timeout_milliseconds := 30000);
      insert into app.api_watchdog_events (kind, detail)
      values ('restart_requested', jsonb_build_object('answers', v_answers, 'reason', v_reason, 'request_id', v_request));
      perform app.api_watchdog_alert('restart_requested', v_reason);
    end if;
  end if;

  v_request := net.http_get(url := v_probe, timeout_milliseconds := 15000);
  insert into app.api_watchdog_probes (request_id) values (v_request) on conflict do nothing;

  -- A real sign-in, which reports a refused token itself (lib/ops/live-check.ts). Its answer is
  -- not read here: only reported refusals count, through the detector above.
  select decrypted_secret into v_monitor from vault.decrypted_secrets where name = 'fleetwise_monitor_key';
  if v_monitor is not null then
    perform net.http_get(
      url := regexp_replace(v_worker, '/api/cron/whatsapp.*$', '/api/health/live'),
      headers := jsonb_build_object('x-monitor-key', v_monitor),
      timeout_milliseconds := 25000);
  end if;

  delete from app.api_watchdog_probes where sent_at < now() - interval '1 day';
  delete from app.api_watchdog_events where at < now() - interval '90 days';
end $$;
revoke all on function app.api_watchdog_tick() from public, anon, authenticated, service_role;

-- The health read also says whether the live probe and the alerts are armed.
create or replace function public.api_watchdog_status() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_armed boolean := false;
  v_live boolean := false;
  v_alerts boolean := false;
begin
  if to_regclass('vault.decrypted_secrets') is not null then
    execute 'select exists (select 1 from vault.decrypted_secrets where name = ''supabase_management_token'')' into v_armed;
    execute 'select exists (select 1 from vault.decrypted_secrets where name = ''fleetwise_monitor_key'')' into v_live;
    execute 'select exists (select 1 from vault.decrypted_secrets where name = ''fleetwise_ops_alert_secret'')' into v_alerts;
  end if;
  return jsonb_build_object(
    'armed', v_armed,
    'live_probe_armed', v_live,
    'alerts_armed', v_alerts,
    'restarts_24h', (select count(*) from app.api_watchdog_events where kind = 'restart_requested' and at > now() - interval '1 day'),
    'last_restart_at', (select max(at) from app.api_watchdog_events where kind = 'restart_requested'),
    'would_have_restarted_24h', (select count(*) from app.api_watchdog_events where kind = 'restart_not_armed' and at > now() - interval '1 day'),
    'token_faults_1h', (select count(*) from app.api_token_faults where at > now() - interval '1 hour'));
end $$;
revoke all on function public.api_watchdog_status() from public, anon, authenticated;
grant execute on function public.api_watchdog_status() to service_role;

-- Sessions the monitor account left behind (a sign-out that failed), older than an hour.
create or replace function app.uptime_monitor_tidy() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_removed integer := 0;
begin
  if to_regclass('auth.sessions') is null then return 0; end if;
  execute $q$
    delete from auth.sessions s
     using auth.users u
     where s.user_id = u.id
       and lower(u.email) = 'therandomneon+uptime-monitor@gmail.com'
       and s.created_at < now() - interval '1 hour'$q$;
  get diagnostics v_removed = row_count;
  return v_removed;
end $$;
revoke all on function app.uptime_monitor_tidy() from public, anon, authenticated, service_role;

do $install$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'uptime monitor tidy needs hosted pg_cron; not scheduled';
    return;
  end if;
  perform cron.schedule('fleetwise-uptime-monitor-tidy', '50 2 * * *', 'select app.uptime_monitor_tidy()');
end
$install$;
