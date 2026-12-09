-- Announcements: Rapid Rise tells everyone, or one group, something new (9 December 2026).
--
-- From the founder's list for running the business from the admin: a new feature, a change, a
-- maintenance window, "your ideas are live". Written once in /admin/announcements; each person
-- in the chosen group gets it in the app (and by push or email where they asked for that, as
-- every in-app notice does); every announcement stays readable on /whats-new, so someone who
-- missed the notice can still find it.
--
-- Groups, by what a person does here (their home role, or a membership's role):
--   everyone    every active person, Rapid Rise excepted;
--   farm_admins owners and managers of a farm or company;
--   partners    partner and contractor businesses (workshop accounts);
--   drivers     drivers and operators.
-- Test accounts receive them too: an announcement carries no farm's data, and the founder's
-- test logins are where he sees what a customer sees. Sending is Rapid Rise's alone
-- (public.send_announcement); anyone signed in may read the list.

create type public.announcement_audience as enum ('everyone', 'farm_admins', 'partners', 'drivers');

create table public.announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(btrim(title)) between 1 and 120),
  body        text not null default '' check (char_length(body) <= 2000),
  audience    public.announcement_audience not null default 'everyone',
  -- A page on this site: "/" then not another "/" ("//host" is another site to a browser).
  link_path   text check (link_path is null or (link_path ~ '^/([A-Za-z0-9_?=&#-][A-Za-z0-9/_?=&#-]*)?$' and char_length(link_path) <= 200)),
  sent_count  integer not null default 0,
  created_by  uuid references public.users(id),
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  deleted_by  uuid
);
create index announcements_recent_idx on public.announcements(created_at desc) where deleted_at is null;
comment on table public.announcements is
  'What Rapid Rise told its users, to whom, and how many it reached (20261209230000).';

alter table public.announcements enable row level security;
revoke all on public.announcements from public, anon, authenticated;
grant select on public.announcements to authenticated;
grant all on public.announcements to service_role;
create policy announcements_sel on public.announcements for select to authenticated
  using (deleted_at is null);

create or replace function public.send_announcement(
  p_title text, p_body text, p_audience text default 'everyone', p_link text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_sent integer;
begin
  if not app.is_rr_admin() then raise exception 'Rapid Rise only.' using errcode = '42501'; end if;
  if p_audience not in ('everyone', 'farm_admins', 'partners', 'drivers') then
    raise exception 'announcement-audience' using errcode = '22023';
  end if;
  if p_title is null or btrim(p_title) = '' then raise exception 'announcement-title' using errcode = '22023'; end if;
  insert into public.announcements(title, body, audience, link_path, created_by)
  values (left(btrim(p_title), 120), left(coalesce(p_body, ''), 2000), p_audience::public.announcement_audience,
          nullif(btrim(coalesce(p_link, '')), ''), auth.uid())
  returning id into v_id;

  insert into public.notifications(farm_id, user_id, channel, template, payload, status)
  select null, u.id, 'inapp', 'announcement',
         jsonb_build_object('announcement_id', v_id, 'title', left(btrim(p_title), 120),
                            'body', left(coalesce(p_body, ''), 300), 'link', nullif(btrim(coalesce(p_link, '')), '')),
         'queued'
    from public.users u
   where u.active and u.deleted_at is null and u.role <> 'rr_admin'
     and coalesce(u.notify_inapp, true)
     and case p_audience
           when 'everyone' then true
           when 'partners' then u.role = 'workshop'
           when 'drivers' then u.role = 'operator'
             or exists (select 1 from public.user_farm_memberships m
                         where m.user_id = u.id and m.active and m.deleted_at is null and m.role = 'operator')
           when 'farm_admins' then u.role in ('owner', 'manager')
             or exists (select 1 from public.user_farm_memberships m
                         where m.user_id = u.id and m.active and m.deleted_at is null and m.role in ('owner', 'manager'))
         end;
  get diagnostics v_sent = row_count;
  update public.announcements set sent_count = v_sent where id = v_id;
  return v_id;
end $$;
revoke execute on function public.send_announcement(text, text, text, text) from public, anon;
grant execute on function public.send_announcement(text, text, text, text) to authenticated;
comment on function public.send_announcement(text, text, text, text) is
  'Rapid Rise tells everyone, or one group, something new; each gets it in the app (20261209230000).';
