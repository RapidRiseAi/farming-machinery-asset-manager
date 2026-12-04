-- 20261204090000_api_watchdog.sql
-- The database restarts the Supabase project when the app cannot reach it (4 Dec 2026).
--
-- On 3 and 4 December Supabase's API service (PostgREST) jammed for hours: it held no working
-- connections, every page and the WhatsApp worker failed, while Postgres itself and the
-- database's own scheduler kept running. Only a restart of the project ended it, and nobody was
-- there to press the button. This watchdog runs inside the database for that reason: its
-- scheduler and outbound HTTP (pg_cron, pg_net) kept working through the outage.
--
-- Every minute app.api_watchdog_tick():
--   1. reads the answers to its probes of the last 6 minutes: /api/public/db-ping answers
--      200 {"db":"ok"} or 503 {"db":"down"}; anything else (the app itself unreachable, a
--      timeout) is no answer and never counts towards a restart;
--   2. restarts the project through Supabase's Management API (POST /v1/projects/{ref}/restart)
--      when the 3 newest answers all say "down" (app.api_watchdog_decide), no restart was asked
--      for in the last 20 minutes, and fewer than 3 in the last day: it can never loop;
--   3. sends the next probe.
-- The token is a Vault secret, `supabase_management_token`, that the founder creates (Supabase
-- account, Access tokens). Without it the watchdog records that it would have restarted, and
-- /api/health warns `watchdog_not_armed`. The probe address comes from the existing WhatsApp
-- worker secret, so nothing else needs setting.
--
-- Additive. On plain Postgres (CI, PGlite) the tables and functions are created and nothing is
-- scheduled; the decision itself is tested there (supabase/tests/api_watchdog.sql).

create table if not exists app.api_watchdog_probes (
  request_id bigint primary key,
  sent_at timestamptz not null default now()
);
create table if not exists app.api_watchdog_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('restart_requested', 'restart_not_armed')),
  detail jsonb not null default '{}'::jsonb
);
create index if not exists api_watchdog_events_at on app.api_watchdog_events (kind, at desc);
alter table app.api_watchdog_probes enable row level security;
alter table app.api_watchdog_probes force row level security;
alter table app.api_watchdog_events enable row level security;
alter table app.api_watchdog_events force row level security;
revoke all on app.api_watchdog_probes, app.api_watchdog_events from public, anon, authenticated, service_role;
revoke all on sequence app.api_watchdog_events_id_seq from public, anon, authenticated, service_role;

-- The decision, on its own so it can be tested anywhere. `p_answers` are the definite answers,
-- newest first ('up' or 'down').
create or replace function app.api_watchdog_decide(
  p_answers text[], p_last_restart timestamptz, p_restarts_today integer, p_now timestamptz,
  p_needed integer default 3, p_cooldown interval default interval '20 minutes', p_daily_cap integer default 3)
returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(cardinality(p_answers), 0) >= p_needed
     and (select bool_and(a = 'down') from unnest(p_answers[1:p_needed]) a)
     and (p_last_restart is null or p_now - p_last_restart >= p_cooldown)
     and coalesce(p_restarts_today, 0) < p_daily_cap;
$$;
revoke all on function app.api_watchdog_decide(text[], timestamptz, integer, timestamptz, integer, interval, integer)
  from public, anon, authenticated, service_role;

-- The minute's work. Only scheduled where pg_net and Vault exist (below); plpgsql resolves the
-- net and vault objects when it runs, not when it is created.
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

  if app.api_watchdog_decide(v_answers, v_last, v_today, now()) then
    select decrypted_secret into v_token from vault.decrypted_secrets where name = 'supabase_management_token';
    if v_token is null then
      insert into app.api_watchdog_events (kind, detail)
      select 'restart_not_armed', jsonb_build_object('answers', v_answers)
       where not exists (select 1 from app.api_watchdog_events where kind = 'restart_not_armed' and at > now() - interval '20 minutes');
    else
      v_request := net.http_post(
        url := 'https://api.supabase.com/v1/projects/nmqtcvdwtyggxjjgtnzm/restart',
        body := '{}'::jsonb,
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'),
        timeout_milliseconds := 30000);
      insert into app.api_watchdog_events (kind, detail) values ('restart_requested', jsonb_build_object('answers', v_answers, 'request_id', v_request));
    end if;
  end if;

  v_request := net.http_get(url := v_probe, timeout_milliseconds := 15000);
  insert into app.api_watchdog_probes (request_id) values (v_request) on conflict do nothing;
  delete from app.api_watchdog_probes where sent_at < now() - interval '1 day';
  delete from app.api_watchdog_events where at < now() - interval '90 days';
end $$;
revoke all on function app.api_watchdog_tick() from public, anon, authenticated, service_role;

-- What /api/health says about it: armed or not, and any restart in the last day.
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
    'would_have_restarted_24h', (select count(*) from app.api_watchdog_events where kind = 'restart_not_armed' and at > now() - interval '1 day'));
end $$;
revoke all on function public.api_watchdog_status() from public, anon, authenticated;
grant execute on function public.api_watchdog_status() to service_role;

do $install$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_extension where extname = 'supabase_vault') then
    raise notice 'API watchdog needs hosted pg_cron, pg_net and Vault; not scheduled';
    return;
  end if;
  perform cron.schedule('fleetwise-api-watchdog', '* * * * *', 'select app.api_watchdog_tick()');
  -- 1 440 runs a day would otherwise pile up in the scheduler's own history (already its largest table).
  perform cron.schedule('fleetwise-api-watchdog-history', '35 2 * * *', $job$
    delete from cron.job_run_details where end_time < now() - interval '2 days'
      and jobid in (select jobid from cron.job where jobname = 'fleetwise-api-watchdog');
  $job$);
end
$install$;
