-- 20261207090000_api_watchdog_token_clock.sql
-- The watchdog also restarts the project when Supabase's API refuses every new sign-in (7 Dec 2026).
--
-- On 7 December at 09:30 UTC Supabase's API service (PostgREST) logged "Thread killed by timeout
-- manager" and from then on refused every token issued after that moment as "JWT issued at future"
-- (PGRST303): its clock had stopped. Postgres, Auth and the service key all kept working, because
-- the service key was issued long ago, so /api/public/db-ping answered "ok" every minute and the
-- watchdog (20261204090000) saw nothing. Every person who signed in, or whose session renewed on
-- its hourly cycle, got "The app did not start" until the project was restarted by hand at 16:19.
--
-- Now the app reports each PGRST303 it is given (public.report_api_token_fault, service key only),
-- and app.api_watchdog_tick() counts such reports since the last restart: reports in at least two
-- different minutes of the last five count as three "down" answers, so the same cooldown and daily
-- cap decide (app.api_watchdog_decide). A person whose token is refused cannot cause this alone in
-- one burst, and nobody can report without the service key. A PGRST303 is never normal: Auth stamps
-- each token with the time it was issued, and a working PostgREST has already reached that time.
--
-- Additive: one table, one decision helper, one report function, the tick and the status read
-- replaced with the same behaviour plus the new reason.

create table if not exists app.api_token_faults (
  id bigserial primary key,
  at timestamptz not null default now(),
  code text not null check (code = 'PGRST303')
);
create index if not exists api_token_faults_at on app.api_token_faults (at desc);
alter table app.api_token_faults enable row level security;
alter table app.api_token_faults force row level security;
revoke all on app.api_token_faults from public, anon, authenticated, service_role;
revoke all on sequence app.api_token_faults_id_seq from public, anon, authenticated, service_role;

-- Stuck when refusals came in at least p_minutes different minutes and at least p_reports times.
create or replace function app.api_watchdog_token_stuck(
  p_reports integer, p_minutes integer, p_needed_minutes integer default 2, p_needed_reports integer default 3)
returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p_minutes, 0) >= p_needed_minutes and coalesce(p_reports, 0) >= p_needed_reports;
$$;
revoke all on function app.api_watchdog_token_stuck(integer, integer, integer, integer)
  from public, anon, authenticated, service_role;

-- The app's report. At most 30 a minute are kept: during an outage every page load reports.
create or replace function public.report_api_token_fault(p_code text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_code is distinct from 'PGRST303' then return; end if;
  if (select count(*) from app.api_token_faults where at > now() - interval '1 minute') >= 30 then return; end if;
  insert into app.api_token_faults (code) values (p_code);
  delete from app.api_token_faults where at < now() - interval '1 day';
end $$;
revoke all on function public.report_api_token_fault(text) from public, anon, authenticated;
grant execute on function public.report_api_token_fault(text) to service_role;

create or replace function app.api_watchdog_tick() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_worker text;
  v_probe text;
  v_token text;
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
    end if;
  end if;

  v_request := net.http_get(url := v_probe, timeout_milliseconds := 15000);
  insert into app.api_watchdog_probes (request_id) values (v_request) on conflict do nothing;
  delete from app.api_watchdog_probes where sent_at < now() - interval '1 day';
  delete from app.api_watchdog_events where at < now() - interval '90 days';
end $$;
revoke all on function app.api_watchdog_tick() from public, anon, authenticated, service_role;

-- The health read gains the refusals of the last hour, so one is seen even when no restart follows.
create or replace function public.api_watchdog_status() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_armed boolean := false;
begin
  if to_regclass('vault.decrypted_secrets') is not null then
    execute 'select exists (select 1 from vault.decrypted_secrets where name = ''supabase_management_token'')' into v_armed;
  end if;
  return jsonb_build_object(
    'armed', v_armed,
    'restarts_24h', (select count(*) from app.api_watchdog_events where kind = 'restart_requested' and at > now() - interval '1 day'),
    'last_restart_at', (select max(at) from app.api_watchdog_events where kind = 'restart_requested'),
    'would_have_restarted_24h', (select count(*) from app.api_watchdog_events where kind = 'restart_not_armed' and at > now() - interval '1 day'),
    'token_faults_1h', (select count(*) from app.api_token_faults where at > now() - interval '1 hour'));
end $$;
revoke all on function public.api_watchdog_status() from public, anon, authenticated;
grant execute on function public.api_watchdog_status() to service_role;
