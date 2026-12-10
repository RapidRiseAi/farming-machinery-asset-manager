-- Customer nudges (10 December 2026). The founder said yes to the reminders explained on 9 and 10
-- December: short notes FLEETWISE sends a business's OWNERS by itself when something suggests the
-- business is drifting away. App rules only: no AI, nothing that costs usage. Four kinds:
--
--   trial_ending    the free trial ends within three days                 once per trial
--   setup           the first open step of the set-up list (/onboarding)   once per step,
--                   from the business's third day to its sixtieth
--   quiet           nobody has recorded anything for fourteen days         once per quiet stretch,
--                   from the business's fourteenth day
--   unused_feature  something the plan includes, switched on and never     once per feature in 90
--                   used: diesel, checklists, trips (in that order), to a  days, from day 21
--                   business that recorded something in fourteen days
--
-- At most one a week per business, whatever the kind, and the most useful first (trial, set-up,
-- quiet, feature). In the app and by email, never by push. Never to a suspended or closed
-- business: billing already writes to those. Customers see them as "Tips from FLEETWISE".
--
-- Switches:
--   * Rapid Rise: each kind is a feature flag, nudge_<kind>, on /admin/features, so a kind can be
--     tried on chosen businesses and then released to everyone. A test business gets one only
--     when that kind is turned on for it by name. They are created in testing.
--   * The person: users.notify_nudges, on by default; "Tips from FLEETWISE" in Your account, and
--     a signed link in every tip email that turns them off (lib/email/unsubscribe.ts).
--
-- farm_nudges records what went to which business. The weekly limit and the once-only rules read
-- it, and so does /admin/nudges.

-- == The person's switch =======================================================
alter table public.users add column if not exists notify_nudges boolean not null default true;
comment on column public.users.notify_nudges is
  'Tips from FLEETWISE (customer nudges) to this person, in the app and by email. Owners only receive them (20261210120000).';

-- == What went out ===============================================================
create table if not exists public.farm_nudges (
  id       uuid primary key default gen_random_uuid(),
  farm_id  uuid not null references public.farms(id),
  kind     text not null check (kind in ('trial_ending', 'setup', 'quiet', 'unused_feature')),
  -- What it was about, so it is never repeated: the trial's end date, the set-up step, the date
  -- the business went quiet (or 'never'), the feature.
  subject  text not null check (length(subject) between 1 and 40),
  sent_at  timestamptz not null default now(),
  -- How many owners it reached.
  owners   integer not null check (owners > 0)
);
create index if not exists farm_nudges_farm_sent_idx on public.farm_nudges (farm_id, sent_at desc);
comment on table public.farm_nudges is
  'One row per customer nudge sent to a business: kind, what it was about, when, how many owners (20261210120000).';

alter table public.farm_nudges enable row level security;
alter table public.farm_nudges force row level security;
revoke all on public.farm_nudges from public, anon, authenticated;
grant select on public.farm_nudges to authenticated;
grant all on public.farm_nudges to service_role;
-- Rapid Rise reads it; nobody writes it but the nightly function.
create policy farm_nudges_sel on public.farm_nudges for select to authenticated using (app.is_rr_admin());
-- Rapid Rise's own record, never a customer's, so a business's payment state has no say in it.
insert into app.pay_gate_rules (table_name, rule, reason) values
  ('farm_nudges', 'open', 'Rapid Rise''s record of the tips it sent; no customer reads it, stopped or not')
on conflict (table_name) do update set rule = excluded.rule, reason = excluded.reason;
select app.pay_gate_apply('farm_nudges');

-- == The four switches, in testing ===============================================
insert into public.feature_flags (key, note) values
  ('nudge_trial_ending', 'Customer nudge: the free trial ends within 3 days; how to carry on. Owners, app and email, at most one nudge a week.'),
  ('nudge_setup', 'Customer nudge: the next open step of setting up (vehicles, service plans, QR stickers, team), from day 3 to day 60.'),
  ('nudge_quiet', 'Customer nudge: nothing recorded for 14 days; can we help? Once per quiet stretch.'),
  ('nudge_unused_feature', 'Customer nudge: diesel, checklists or trips are part of the plan, switched on and never used. From day 21, once per feature in 90 days.')
on conflict (key) do nothing;

-- == Is this kind on for this business? ===========================================
-- Released kinds reach every real business; a test business only when turned on for it by name.
create or replace function app.nudge_on(p_farm uuid, p_kind text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.feature_flags fl join public.farms f on f.id = p_farm
     where fl.key = 'nudge_' || p_kind
       and ((fl.released and not f.is_test)
            or exists (select 1 from public.farm_feature_access a where a.farm_id = p_farm and a.key = fl.key)));
$$;
revoke execute on function app.nudge_on(uuid, text) from public, anon, authenticated;
grant execute on function app.nudge_on(uuid, text) to service_role;

-- == Who is due one, and which ====================================================
-- One row per business at most: the first kind in the order above that applies and was not
-- already sent. p_any_switch = true ignores the switches (the admin's preview of "if it were on").
-- The set-up steps are lib/setup-steps.ts's, in its order; the trip companies are lib/modules.ts's
-- TRIP_COMPANIES (a test pins both).
create or replace function app.customer_nudge_candidates(p_any_switch boolean default false)
returns table (farm_id uuid, kind text, subject text, payload jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
  with biz as (
    select f.id, f.created_at, f.settings, f.company_type::text as company, f.plan, seen.last_at
      from public.farms f
      -- The last change a person made: what admin_farm_activity calls last_seen, less what Rapid
      -- Rise did and what the system did by itself (no person).
      cross join lateral (
        select greatest(
          (select al.at from public.audit_log al
            where al.farm_id = f.id and al.user_id is not null
              and not exists (select 1 from public.users x where x.id = al.user_id and x.role = 'rr_admin')
            order by al.at desc limit 1),
          (select al.at from public.audit_log al
            where al.about_farm_id = f.id and al.user_id is not null
              and not exists (select 1 from public.users x where x.id = al.user_id and x.role = 'rr_admin')
            order by al.at desc limit 1)) as last_at) seen
     where f.deleted_at is null and f.status in ('trial', 'active')
       and app.farm_billing_gate(f.id) = 'ok'
       -- At most one a week. A little under seven days, so a nightly run a few seconds early
       -- does not push it to the eighth.
       and not exists (select 1 from public.farm_nudges n
                        where n.farm_id = f.id and n.sent_at > now() - interval '6 days 20 hours')
       and exists (select 1 from public.users u
                    where u.farm_id = f.id and u.role = 'owner' and u.active and u.deleted_at is null
                      and u.notify_nudges)
  ), trial as (
    select b.id, 1 as rank, 'trial_ending'::text as kind, s.trial_ends_on::text as subject,
           jsonb_build_object('ends_on', s.trial_ends_on) as payload
      from biz b
      join public.billing_subscriptions s on s.farm_id = b.id and s.deleted_at is null
     where s.status = 'trialing'
       and s.trial_ends_on between app.billing_today() and app.billing_today() + 3
  ), setup as (
    select b.id, 2, 'setup'::text, st.step, jsonb_build_object('step', st.step)
      from biz b
      cross join lateral (
        select case
          when not exists (select 1 from public.machines m where m.farm_id = b.id and m.deleted_at is null) then 'step1'
          when not exists (select 1 from public.service_plan_lines l where l.farm_id = b.id and l.deleted_at is null) then 'step2'
          when coalesce(b.settings ->> 'qr_labels_printed_at', '') = '' then 'step3'
          when (select count(*) from (
                  select u.id from public.users u
                   where u.farm_id = b.id and u.active and u.deleted_at is null
                  union
                  select ms.user_id from public.user_farm_memberships ms
                    join public.users u on u.id = ms.user_id and u.active and u.deleted_at is null
                   where ms.farm_id = b.id and ms.active and ms.deleted_at is null) people) <= 1 then 'step4'
        end as step) st
     where st.step is not null
       and b.created_at <= now() - interval '3 days'
       and b.created_at > now() - interval '60 days'
  ), quiet as (
    select b.id, 3, 'quiet'::text, coalesce((b.last_at at time zone 'Africa/Johannesburg')::date::text, 'never'),
           jsonb_build_object('days', app.billing_today() - (b.last_at at time zone 'Africa/Johannesburg')::date)
      from biz b
     where b.created_at <= now() - interval '14 days'
       and (b.last_at is null or b.last_at < now() - interval '14 days')
  ), unused as (
    select b.id, 4, 'unused_feature'::text, uf.feature, jsonb_build_object('feature', uf.feature)
      from biz b
      cross join lateral (
        select x.feature
          from (values (1, 'fuel'), (2, 'checklists'), (3, 'trips')) as x(ord, feature)
         where app.plan_rank(b.plan) >= app.feature_min_rank(x.feature)
           and case x.feature
                 when 'fuel' then coalesce(b.settings ->> 'module_fuel', 'true') <> 'false'
                   and not exists (select 1 from public.fuel_issues i where i.farm_id = b.id)
                   and not exists (select 1 from public.fuel_deliveries d where d.farm_id = b.id)
                   and not exists (select 1 from public.fuel_card_transactions c where c.farm_id = b.id)
                 when 'checklists' then coalesce(b.settings ->> 'module_checklists', 'true') <> 'false'
                   and not exists (select 1 from public.checklist_instances ci where ci.farm_id = b.id)
                 when 'trips' then
                   (case when b.settings ? 'module_trips' then b.settings ->> 'module_trips' = 'true'
                         else b.company in ('game_drive', 'goods_transport', 'delivery', 'passenger_transport') end)
                   and not exists (select 1 from public.trips t where t.farm_id = b.id)
                 else false
               end
           and not exists (select 1 from public.farm_nudges n
                            where n.farm_id = b.id and n.kind = 'unused_feature' and n.subject = x.feature
                              and n.sent_at > now() - interval '90 days')
         order by x.ord
         limit 1) uf
     where b.created_at <= now() - interval '21 days'
       -- Only to a business that is using FLEETWISE: one gone quiet hears the quiet note instead.
       and b.last_at >= now() - interval '14 days'
  ), every_kind as (
    select * from trial union all select * from setup union all select * from quiet union all select * from unused
  )
  select distinct on (e.id) e.id, e.kind, e.subject, e.payload
    from every_kind e
   where (e.kind = 'unused_feature'
          or not exists (select 1 from public.farm_nudges n
                          where n.farm_id = e.id and n.kind = e.kind and n.subject = e.subject))
     and (p_any_switch or app.nudge_on(e.id, e.kind))
   order by e.id, e.rank;
$$;
-- It reads billing_subscriptions (the trial), so it sits under billing_subscription.sql's lockdown:
-- executable by nobody, reached only through enqueue_customer_nudges and admin_nudge_preview.
revoke execute on function app.customer_nudge_candidates(boolean) from public, anon, authenticated, service_role;

-- == Sending them (the nightly run) ================================================
-- Returns how many businesses were nudged. One business at a time under a lock, so two runs that
-- overlap cannot send one twice.
create or replace function app.enqueue_customer_nudges() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r          record;
  v_reached  integer;
  v_sent     integer := 0;
begin
  for r in select c.farm_id, c.kind, c.subject, c.payload from app.customer_nudge_candidates(false) c loop
    perform pg_advisory_xact_lock(hashtextextended('customer_nudge:' || r.farm_id::text, 0));
    if exists (select 1 from public.farm_nudges n
                where n.farm_id = r.farm_id
                  and (n.sent_at > now() - interval '6 days 20 hours'
                       or (r.kind <> 'unused_feature' and n.kind = r.kind and n.subject = r.subject))) then
      continue;
    end if;
    insert into public.notifications (farm_id, user_id, channel, template, payload, status, deliver_after)
    select r.farm_id, u.id, 'inapp', 'nudge_' || r.kind, r.payload, 'queued',
           app.user_deliver_after(u.quiet_hours_start, u.quiet_hours_end, app.quiet_deliver_after(f.settings))
      from public.users u
      join public.farms f on f.id = u.farm_id
     where u.farm_id = r.farm_id and u.role = 'owner' and u.active and u.deleted_at is null and u.notify_nudges;
    get diagnostics v_reached = row_count;
    if v_reached > 0 then
      insert into public.farm_nudges (farm_id, kind, subject, owners) values (r.farm_id, r.kind, r.subject, v_reached);
      v_sent := v_sent + 1;
    end if;
  end loop;
  return v_sent;
end $$;
revoke execute on function app.enqueue_customer_nudges() from public, anon, authenticated;
grant execute on function app.enqueue_customer_nudges() to service_role;

create or replace function public.cron_enqueue_customer_nudges() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return app.enqueue_customer_nudges();
end $$;
revoke execute on function public.cron_enqueue_customer_nudges() from public, anon, authenticated;
grant execute on function public.cron_enqueue_customer_nudges() to service_role;

-- == The person turns their tips on or off ==========================================
create or replace function public.set_nudge_pref(p_on boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  update public.users set notify_nudges = coalesce(p_on, true) where id = auth.uid();
end $$;
revoke execute on function public.set_nudge_pref(boolean) from public, anon;
grant execute on function public.set_nudge_pref(boolean) to authenticated, service_role;

-- == Rapid Rise's preview: who would get one tonight =================================
-- Ignores the switches and says whether the kind is on for that business. Changes nothing.
create or replace function public.admin_nudge_preview()
returns table (farm_id uuid, farm_name text, is_test boolean, kind text, subject text, payload jsonb, switched_on boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not app.is_rr_admin() then
    raise exception 'Rapid Rise only' using errcode = '42501';
  end if;
  return query
    select c.farm_id, f.name, f.is_test, c.kind, c.subject, c.payload, app.nudge_on(c.farm_id, c.kind)
      from app.customer_nudge_candidates(true) c
      join public.farms f on f.id = c.farm_id
     order by f.is_test, f.name;
end $$;
revoke execute on function public.admin_nudge_preview() from public, anon;
grant execute on function public.admin_nudge_preview() to authenticated, service_role;
