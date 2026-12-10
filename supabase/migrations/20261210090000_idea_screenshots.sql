-- An idea or problem may carry one screenshot (10 December 2026).
--
-- The founder opened "Share an idea or problem" and found no way to add a picture of the screen,
-- which is usually the quickest way to show what went wrong. So:
--   * the picture lives in a private bucket, 'feedback', that only the server reaches (no storage
--     policy for anyone signed in): the app uploads it with the service role and shows it through
--     a short-lived signed link, to the sender and to Rapid Rise;
--   * its path is ideas/<sender>/<random id>.<jpg|png|webp>, and public.send_feedback takes it in
--     the same call that files the idea, refusing a path under anyone else's folder, so an idea
--     and its picture are saved together or not at all and nobody can claim another's file.
-- send_feedback keeps every earlier argument (the new one is last, with a default), so the build
-- already live calls it unchanged.

alter table public.feedback_items add column if not exists screenshot_path text;
alter table public.feedback_items drop constraint if exists feedback_items_screenshot_path_ck;
alter table public.feedback_items add constraint feedback_items_screenshot_path_ck check (
  screenshot_path is null
  or screenshot_path ~ '^ideas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
);
comment on column public.feedback_items.screenshot_path is
  'A picture the sender added, in the private feedback bucket (20261210090000).';

do $storage$ begin
if to_regclass('storage.buckets') is not null then
  insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('feedback', 'feedback', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
end if;
end $storage$;

-- A second overload beside the old one would leave PostgREST unable to choose between them for
-- a six-argument call, so the old one goes and the new one takes its place in this transaction.
drop function if exists public.send_feedback(text, text, text, text, text, uuid);
create or replace function public.send_feedback(
  p_kind text, p_title text, p_body text, p_path text default null, p_version text default null,
  p_farm uuid default null, p_screenshot text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user public.users%rowtype; v_farm uuid; v_id uuid;
  v_shot text := nullif(btrim(coalesce(p_screenshot, '')), '');
begin
  select * into v_user from public.users where id = auth.uid() and active and deleted_at is null;
  if not found then raise exception 'Sign in to send this.' using errcode = '42501'; end if;
  if p_kind not in ('problem', 'improvement', 'feature') then
    raise exception 'feedback-kind' using errcode = '22023';
  end if;
  if p_title is null or btrim(p_title) = '' then raise exception 'feedback-title' using errcode = '22023'; end if;
  -- Only a file in the sender's own folder: the path is the server's, but the database is the
  -- one that knows who is asking.
  if v_shot is not null and (
       split_part(v_shot, '/', 1) <> 'ideas'
       or split_part(v_shot, '/', 2) <> v_user.id::text
       or v_shot !~ '^ideas/[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
     ) then
    raise exception 'feedback-screenshot' using errcode = '22023';
  end if;
  if (select count(*) from public.feedback_items
       where user_id = v_user.id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'feedback-too-many' using errcode = '54000';
  end if;
  if v_user.role <> 'workshop' then
    v_farm := case when p_farm is not null and app.has_farm_access(p_farm) then p_farm else v_user.farm_id end;
  end if;
  insert into public.feedback_items(user_id, farm_id, workshop_id, kind, title, body, page_path, app_version,
                                    screenshot_path, is_test)
  values (v_user.id, v_farm, case when v_user.role = 'workshop' then v_user.workshop_id end,
          p_kind::public.feedback_kind, left(btrim(p_title), 160), left(coalesce(p_body, ''), 4000),
          nullif(left(coalesce(p_path, ''), 300), ''), nullif(left(coalesce(p_version, ''), 80), ''),
          v_shot, coalesce(v_user.is_test, false))
  returning id into v_id;
  -- Every real Rapid Rise admin hears of it in the app, in this same transaction (as
  -- app.notify_rr_support does for a help request); a test account's idea alerts nobody.
  if not coalesce(v_user.is_test, false) then
    insert into public.notifications (farm_id, user_id, channel, template, payload, status)
    select null, u.id, 'inapp', 'idea_new',
           jsonb_build_object('feedback_id', v_id, 'kind', p_kind, 'title', left(btrim(p_title), 160)), 'queued'
      from public.users u
     where u.role = 'rr_admin' and u.active and u.deleted_at is null and not u.is_test
       and coalesce(u.notify_inapp, true);
  end if;
  return v_id;
end $$;
revoke execute on function public.send_feedback(text, text, text, text, text, uuid, text) from public, anon;
grant execute on function public.send_feedback(text, text, text, text, text, uuid, text) to authenticated;
comment on function public.send_feedback(text, text, text, text, text, uuid, text) is
  'A signed-in person sends a problem, improvement or feature to Rapid Rise, with a screenshot if they like (20261209200000, 20261210090000).';
