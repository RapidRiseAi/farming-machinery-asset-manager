-- One event, one notice, and never one about your own tap (9 Dec 2026, found driving the
-- live test partner against the test farm).
--
-- Sending one quote gave the farm's owner and manager THREE notices each, in the same second:
-- "quote QTE-0001 received, R10 028,00", "work: quoted" and "quoted R8 720,00". The last
-- carried the amount before VAT and the first the amount after, so one quote read as two
-- prices. The invoice did the same. The owner who accepted the quote was told "work
-- accepted" about their own tap, and a partner who opened a job card for themselves was told
-- "a job was assigned to you".
--
--   work_request_status    not for quoted or invoiced: the quote or invoice notice says it,
--                          with the number and the total. Never to the person who did it.
--   work_request_quoted    only for an amount typed straight onto the request. When a sent
--   work_request_invoiced  quote or invoice is behind it, that document's notice has said
--                          it already, with the amount the customer will actually pay.
--   job_assigned           not when you assigned the job to yourself.
--
-- The document sync runs AFTER the document row is written (partner_documents_zy_work_
-- request_sync), so the document already reads as sent when the request's trigger asks.

-- The farm's owners and managers, as app.notify_farm picks them, less the person acting.
-- Keep the recipient rule in step with app.notify_farm.
create or replace function app.notify_farm_others(p_farm uuid, p_template text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.notifications(farm_id, user_id, channel, template, payload, status, deliver_after)
  select p_farm, u.id, 'inapp', p_template, p_payload, 'queued',
         app.user_deliver_after(u.quiet_hours_start, u.quiet_hours_end, now())
    from public.users u
   where u.farm_id = p_farm and u.role in ('owner', 'manager') and u.active and u.deleted_at is null
     and u.id is distinct from auth.uid()
     and (u.notify_inapp or exists (select 1 from public.whatsapp_links l
            where l.user_id = u.id and l.farm_id = p_farm and l.notifications_enabled
              and l.revoked_at is null and l.expires_at > now()));
end $$;
revoke all on function app.notify_farm_others(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.app_work_request_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.status is distinct from new.status and new.status not in ('quoted', 'invoiced') then
    perform app.notify_farm_others(new.farm_id, 'work_request_status', jsonb_build_object(
      'work_request_id', new.id, 'machine_id', new.machine_id,
      'status', new.status, 'kind', new.kind));
  end if;

  if coalesce(new.quote_amount_cents, -1) is distinct from coalesce(old.quote_amount_cents, -1)
     and coalesce(new.quote_amount_cents, 0) > 0
     and not exists (select 1 from public.partner_documents d
                      where d.work_request_id = new.id and d.kind = 'quote'
                        and d.status in ('sent', 'accepted') and d.deleted_at is null) then
    perform app.notify_farm(new.farm_id, 'work_request_quoted', jsonb_build_object(
      'work_request_id', new.id, 'machine_id', new.machine_id,
      'amount_cents', new.quote_amount_cents));
  end if;

  if coalesce(new.invoice_amount_cents, -1) is distinct from coalesce(old.invoice_amount_cents, -1)
     and coalesce(new.invoice_amount_cents, 0) > 0
     and not exists (select 1 from public.partner_documents d
                      where d.work_request_id = new.id and d.kind = 'invoice'
                        and d.status in ('sent', 'part_paid', 'paid') and d.deleted_at is null) then
    perform app.notify_farm(new.farm_id, 'work_request_invoiced', jsonb_build_object(
      'work_request_id', new.id, 'machine_id', new.machine_id,
      'amount_cents', new.invoice_amount_cents));
  end if;

  return new;
end $$;

create or replace function app.whatsapp_job_assigned() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.mechanic_user_id is null or new.deleted_at is not null then return new; end if;
  if tg_op = 'UPDATE' and new.mechanic_user_id is not distinct from old.mechanic_user_id then return new; end if;
  -- You put yourself on the job: nobody needs telling.
  if new.mechanic_user_id is not distinct from auth.uid() then return new; end if;
  if exists (select 1 from public.users where id = new.mechanic_user_id and active and deleted_at is null) then
    insert into public.notifications(farm_id, user_id, channel, template, payload)
      values (new.farm_id, new.mechanic_user_id, 'inapp', 'job_assigned',
        jsonb_build_object('job_card_id', new.id, 'machine_id', new.machine_id));
  end if;
  return new;
end $$;
revoke all on function app.whatsapp_job_assigned() from public, anon, authenticated;

-- The release probe reads this comment (scripts/apply_pending.mjs).
comment on function app.notify_farm_others(uuid, text, jsonb) is
  'app.notify_farm without the person acting (20261209110000).';
