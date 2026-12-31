-- A warranty that ended is said once (31 December 2026, open request 48).
--
-- The nightly check told an owner and their managers about an ended warranty again every seven days, for ever: a tractor
-- whose warranty ended in March 2022 still sent a message a week. A licence that ran out must be renewed, so that one
-- keeps coming back until it is; an ended warranty is a fact with nothing left to do (the dashboard has known this since
-- 6 December, src/lib/compliance.ts). The rest of the function is as it was in 0263.
create or replace function app.enqueue_expiry_notifications() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r               record;
  v_status        expiry_status;
  v_template      text;
  v_payload       jsonb;
  v_deliver_after timestamptz;
  v_should        boolean;
begin
  -- == (A) Warranty (machines) =====================================
  for r in
    select m.id, m.farm_id, m.name as machine_name, m.meter_type, m.current_reading,
           m.warranty_expiry_date, m.warranty_expiry_hours,
           m.warranty_notified_status as notified_status, m.warranty_notified_at as last_notified_at,
           f.settings
    from machines m
    join farms f on f.id = m.farm_id
    where m.deleted_at is null
      and m.status not in ('retired','sold')
      and f.deleted_at is null and f.status in ('trial','active')
      and (m.warranty_expiry_date is not null or m.warranty_expiry_hours is not null)
  loop
    -- combined status = worst of the date basis and (hours meters only) the hours basis
    v_status := app.worse_expiry(
      app.expiry_status_of(r.warranty_expiry_date, coalesce((r.settings->>'warranty_lead_days')::int, 30)),
      case
        when r.meter_type = 'hours' and r.warranty_expiry_hours is not null and r.current_reading is not null then
          case
            when r.current_reading >= r.warranty_expiry_hours then 'expired'::expiry_status
            when r.current_reading >= r.warranty_expiry_hours - coalesce((r.settings->>'warranty_hours_lead')::numeric, 50)
              then 'expiring'::expiry_status
            else 'ok'::expiry_status
          end
        else null::expiry_status
      end
    );

    if v_status is null or v_status = 'ok' then
      if r.notified_status is distinct from v_status then
        update machines set warranty_notified_status = v_status, warranty_notified_at = null where id = r.id;
      end if;
      continue;
    end if;

    -- Said once. There is nothing to do about a warranty that ended, so it does not come back every week.
    v_should := v_status is distinct from r.notified_status;
    if not v_should then continue; end if;

    -- It ended long before anybody could be told (an old vehicle just added): remembered, not announced.
    if v_status = 'expired' and r.warranty_expiry_date < current_date - 30 then
      update machines set warranty_notified_status = v_status, warranty_notified_at = now() where id = r.id;
      continue;
    end if;

    v_template := case when v_status = 'expired' then 'warranty_expired' else 'warranty_expiring' end;
    v_payload  := jsonb_build_object(
      'machine_id',        r.id,
      'machine_name',      r.machine_name,
      'status',            v_status,
      'expiry_date',       r.warranty_expiry_date,
      'expiry_hours',      r.warranty_expiry_hours,
      'current_reading',   r.current_reading,
      'unit',              r.meter_type
    );
    v_deliver_after := app.quiet_deliver_after(r.settings);
    perform app.notify_farm(r.farm_id, v_template, v_payload, v_deliver_after);
    update machines set warranty_notified_status = v_status, warranty_notified_at = now() where id = r.id;
  end loop;

  -- == (B) Licences ================================================
  for r in
    select l.id, l.farm_id, l.machine_id, l.type, l.number, l.expiry_date, l.reminder_lead_days,
           l.notified_status, l.last_notified_at, m.name as machine_name, f.settings
    from licences l
    join machines m on m.id = l.machine_id
    join farms f on f.id = l.farm_id
    where l.deleted_at is null
      and m.deleted_at is null and m.status not in ('retired','sold')
      and f.deleted_at is null and f.status in ('trial','active')
  loop
    v_status := app.expiry_status_of(
      r.expiry_date,
      coalesce(r.reminder_lead_days, (r.settings->>'licence_lead_days')::int, 30));

    if v_status is null or v_status = 'ok' then
      if r.notified_status is distinct from v_status then
        update licences set notified_status = v_status, last_notified_at = null where id = r.id;
      end if;
      continue;
    end if;

    v_should := (v_status is distinct from r.notified_status)
             or (v_status = 'expired' and r.notified_status = 'expired'
                 and r.last_notified_at is not null and r.last_notified_at < now() - interval '7 days');
    if not v_should then continue; end if;

    v_template := case when v_status = 'expired' then 'licence_expired' else 'licence_expiring' end;
    v_payload  := jsonb_build_object(
      'licence_id',   r.id,
      'machine_id',   r.machine_id,
      'machine_name', r.machine_name,
      'licence_type', r.type,
      'number',       r.number,
      'status',       v_status,
      'expiry_date',  r.expiry_date
    );
    v_deliver_after := app.quiet_deliver_after(r.settings);
    perform app.notify_farm(r.farm_id, v_template, v_payload, v_deliver_after);
    update licences set notified_status = v_status, last_notified_at = now() where id = r.id;
  end loop;
end $$;
revoke execute on function app.enqueue_expiry_notifications() from public, anon, authenticated;
grant  execute on function app.enqueue_expiry_notifications() to service_role;

-- The release probe reads this comment (scripts/apply_pending.mjs).
comment on function app.enqueue_expiry_notifications() is
  'Tells a farm what runs out: a licence every week until it is renewed, a warranty once (20261231120000).';
