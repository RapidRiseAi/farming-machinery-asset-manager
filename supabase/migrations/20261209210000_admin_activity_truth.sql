-- The admin's activity figures say what people really do (9 December 2026).
--
-- Checked for the founder: the admin home called a farm "quiet" from its last job card or fault
-- alone, so a farm logging fuel, readings, trips or checklists every day read as gone quiet;
-- there were no sign-in figures anywhere but one person's row on a farm's page; and "active
-- users" counted only people whose HOME farm it was, missing everyone who works on it through a
-- membership (a manager of two farms counted on one).
--
--   * admin_farm_activity keeps every column it had (last_activity is still the last job card
--     or fault, which read_totals pins) and gains:
--       last_seen         the latest of that and the farm's last audited change (every record
--                         anyone made: fuel, readings, trips, checklists, documents ...);
--       people_active_7d  how many different people changed something on it in seven days;
--     and active_users now counts home-farm people AND active members, each once.
--   * public.admin_people_signins(): per farm and per partner business, how many of its real
--     people signed in within 7 and 30 days, and when last. Sign-in times live in auth.users,
--     which no signed-in role reads, so this is SECURITY DEFINER and answers Rapid Rise only.
--   * public.admin_platform_people(): the whole platform in one row, real accounts only (not
--     test accounts, not Rapid Rise): people, signed in today / 7 / 30 days, people who changed
--     something in 7 days, new people in 30 days. Rapid Rise only.
-- A sign-in is the moment a person typed their password or used a sign-in link; a session kept
-- alive by the app does not sign in again, which is why "made a change" sits beside it.

create index if not exists audit_log_farm_at_idx on public.audit_log (farm_id, at desc);
create index if not exists audit_log_about_farm_at_idx on public.audit_log (about_farm_id, at desc);

drop function if exists public.admin_farm_activity(timestamptz);
create function public.admin_farm_activity(p_month_start timestamptz)
returns table (
  farm_id          uuid,
  machines         integer,
  active_users     integer,
  jobs_this_month  integer,
  last_activity    timestamptz,
  last_seen        timestamptz,
  people_active_7d integer
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with m as (
    select mc.farm_id, count(*)::integer as n
      from public.machines mc
     where mc.deleted_at is null
     group by mc.farm_id
  ), members as (
    select us.farm_id, us.id as user_id
      from public.users us
     where us.active and us.deleted_at is null and us.farm_id is not null
    union
    select ms.farm_id, ms.user_id
      from public.user_farm_memberships ms
      join public.users us on us.id = ms.user_id and us.active and us.deleted_at is null
     where ms.active and ms.deleted_at is null
  ), u as (
    select farm_id, count(*)::integer as n from members group by farm_id
  ), j as (
    select jc.farm_id,
           (count(*) filter (where jc.created_at >= p_month_start))::integer as n,
           max(jc.created_at) as last
      from public.job_cards jc
     where jc.deleted_at is null
     group by jc.farm_id
  ), f as (
    select ft.farm_id, max(ft.created_at) as last
      from public.faults ft
     where ft.deleted_at is null
     group by ft.farm_id
  ), a as (
    select coalesce(al.farm_id, al.about_farm_id) as farm_id,
           max(al.at) as last,
           -- Rapid Rise correcting a farm's records is not the farm using FLEETWISE.
           (count(distinct al.user_id) filter (
              where al.at > now() - interval '7 days'
                and not exists (select 1 from public.users x where x.id = al.user_id and x.role = 'rr_admin')
           ))::integer as people_7d
      from public.audit_log al
     where coalesce(al.farm_id, al.about_farm_id) is not null
     group by 1
  )
  select fa.id, coalesce(m.n, 0), coalesce(u.n, 0), coalesce(j.n, 0),
         greatest(j.last, f.last),
         greatest(j.last, f.last, a.last),
         coalesce(a.people_7d, 0)
    from public.farms fa
    left join m on m.farm_id = fa.id
    left join u on u.farm_id = fa.id
    left join j on j.farm_id = fa.id
    left join f on f.farm_id = fa.id
    left join a on a.farm_id = fa.id
$$;
comment on function public.admin_farm_activity(timestamptz) is
  'Per farm: live machines, active people (home farm or membership), job cards opened since p_month_start, '
  'the last job card or fault (last_activity), the last change of any kind (last_seen) and the people who '
  'changed something in 7 days, under the caller''s own policies (every farm for Rapid Rise). 20261209210000.';
revoke execute on function public.admin_farm_activity(timestamptz) from public, anon;
grant execute on function public.admin_farm_activity(timestamptz) to authenticated, service_role;

create or replace function public.admin_people_signins()
returns table (
  farm_id        uuid,
  workshop_id    uuid,
  people         integer,
  signed_in_7d   integer,
  signed_in_30d  integer,
  last_sign_in   timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with real_people as (
    select us.id, us.farm_id, us.workshop_id
      from public.users us
     where us.active and us.deleted_at is null and not us.is_test and us.role <> 'rr_admin'
  ), seats as (
    select rp.farm_id, null::uuid as workshop_id, rp.id from real_people rp where rp.farm_id is not null
    union
    select ms.farm_id, null::uuid, ms.user_id
      from public.user_farm_memberships ms join real_people rp on rp.id = ms.user_id
     where ms.active and ms.deleted_at is null
    union
    select null::uuid, rp.workshop_id, rp.id from real_people rp where rp.workshop_id is not null
  )
  select s.farm_id, s.workshop_id, count(*)::integer,
         (count(*) filter (where au.last_sign_in_at > now() - interval '7 days'))::integer,
         (count(*) filter (where au.last_sign_in_at > now() - interval '30 days'))::integer,
         max(au.last_sign_in_at)
    from seats s
    join auth.users au on au.id = s.id
   where app.is_rr_admin()
   group by s.farm_id, s.workshop_id
$$;
comment on function public.admin_people_signins() is
  'Rapid Rise only: per farm and per partner business, its real people and how many signed in within '
  '7 and 30 days, and when last (auth.users, read for the admin alone). 20261209210000.';
revoke execute on function public.admin_people_signins() from public, anon;
grant execute on function public.admin_people_signins() to authenticated, service_role;

create or replace function public.admin_platform_people()
returns table (
  people          integer,
  signed_in_1d    integer,
  signed_in_7d    integer,
  signed_in_30d   integer,
  active_7d       integer,
  new_30d         integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- Refused outright, not answered with zeros: nobody else may read the platform's figures.
  if not app.is_rr_admin() then raise exception 'Rapid Rise only.' using errcode = '42501'; end if;
  return query
  with real_people as (
    select us.id, us.created_at
      from public.users us
     where us.active and us.deleted_at is null and not us.is_test and us.role <> 'rr_admin'
  )
  select count(*)::integer,
         (count(*) filter (where au.last_sign_in_at > now() - interval '1 day'))::integer,
         (count(*) filter (where au.last_sign_in_at > now() - interval '7 days'))::integer,
         (count(*) filter (where au.last_sign_in_at > now() - interval '30 days'))::integer,
         (select count(distinct al.user_id)::integer from public.audit_log al
           where al.at > now() - interval '7 days' and al.user_id in (select rp2.id from real_people rp2)),
         (count(*) filter (where rp.created_at > now() - interval '30 days'))::integer
    from real_people rp
    left join auth.users au on au.id = rp.id;
end $$;
comment on function public.admin_platform_people() is
  'Rapid Rise only: real people on the platform, sign-ins today / 7 / 30 days, people who changed '
  'something in 7 days, and new people in 30 days. 20261209210000.';
revoke execute on function public.admin_platform_people() from public, anon;
grant execute on function public.admin_platform_people() to authenticated, service_role;
