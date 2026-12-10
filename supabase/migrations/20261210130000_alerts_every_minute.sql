-- Alerts every minute (10 December 2026).
--
-- Push and alert email leave only through /api/push/send, and nothing called it except the
-- nightly run: Vercel Hobby refuses a schedule more often than daily, and the external scheduler
-- docs/CRON.md asked for was never set up. Measured on production over the 14 days before this:
-- a fault report took 14.6 hours on average to reach anyone's phone or inbox (18 at worst), a
-- completed job up to 23. The database already calls the WhatsApp worker every minute
-- (20261016083512, answered 200 every time); this schedules the same call to /api/push/send, with
-- the same Vault URL (its path swapped) and the same bearer, which that route now accepts.
--
-- Created switched OFF: the route only accepts that bearer once the matching build is live, so it
-- is switched on after the deploy (docs/CRON.md, "Daytime delivery"). Plain PostgreSQL and PGlite
-- have no pg_cron, pg_net or Vault, so there it does nothing.
do $install$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_extension where extname = 'supabase_vault') then
    raise notice 'Alerts every minute need hosted pg_cron, pg_net and Vault; skipped';
    return;
  end if;

  perform cron.schedule('fleetwise-notify-minute', '* * * * *', $job$
    select net.http_get(
      url := replace((select decrypted_secret from vault.decrypted_secrets where name = 'fleetwise_whatsapp_worker_url'),
                     '/api/cron/whatsapp', '/api/push/send'),
      headers := jsonb_build_object('Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name = 'fleetwise_whatsapp_worker_secret')),
      timeout_milliseconds := 65000
    ) where exists (select 1 from vault.decrypted_secrets where name = 'fleetwise_whatsapp_worker_secret')
      and exists (select 1 from vault.decrypted_secrets where name = 'fleetwise_whatsapp_worker_url'
                   and decrypted_secret like '%/api/cron/whatsapp%');
  $job$);
  perform cron.alter_job((select jobid from cron.job where jobname = 'fleetwise-notify-minute'), active := false);

  -- Its run history, like the WhatsApp job's: two days is plenty to see it working.
  perform cron.schedule('fleetwise-notify-minute-history', '20 2 * * *', $job$
    delete from cron.job_run_details where end_time < now() - interval '2 days'
      and jobid in (select jobid from cron.job where jobname = 'fleetwise-notify-minute');
  $job$);
end
$install$;
