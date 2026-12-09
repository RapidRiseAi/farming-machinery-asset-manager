-- Ideas and problems: anyone using FLEETWISE can tell Rapid Rise what is not working, what could
-- be better, or what they wish it did, and see what became of it (9 December 2026).
--
-- The founder's ask: "every user to be able to submit problems, upgrade ideas or features ...
-- so people can feel like they play a role in improving and growing the software". So:
--   * a person sends one from the app (kind, a title, the details; the page they were on and the
--     app version come along) through public.send_feedback, which decides who they are and which
--     business it is about: never a column the browser chose;
--   * they read their own, with its status and Rapid Rise's answer, and nobody else's: one farm's
--     ideas are never shown to another farm, nor to a colleague (a person's idea is theirs);
--   * Rapid Rise reads every one and answers with public.decide_feedback (status plus a note to
--     them); the person is told in the app, and told again when it is built;
--   * Rapid Rise's own assessment (the founder's on-demand Claude report, docs/ops/WORKERS.md)
--     lives in feedback_assessments, which only Rapid Rise can read, so a candid "not worth it"
--     never reaches the person who asked.
-- A test account's items are marked is_test (left out of the admin's counts by default), and the
-- table is fenced like every person-and-farm table (app.fence_user_farm).

create type public.feedback_kind as enum ('problem', 'improvement', 'feature');
create type public.feedback_status as enum ('received', 'looking', 'planned', 'built', 'not_now');

create table public.feedback_items (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.users(id),
  farm_id      uuid references public.farms(id),
  workshop_id  uuid references public.workshops(id),
  kind         public.feedback_kind not null,
  title        text not null check (char_length(btrim(title)) between 1 and 160),
  body         text not null default '' check (char_length(body) <= 4000),
  page_path    text check (page_path is null or char_length(page_path) <= 300),
  app_version  text check (app_version is null or char_length(app_version) <= 80),
  status       public.feedback_status not null default 'received',
  reply        text check (reply is null or char_length(reply) <= 2000),
  decided_by   uuid references public.users(id),
  decided_at   timestamptz,
  is_test      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  deleted_by   uuid
);
create index feedback_items_user_idx on public.feedback_items(user_id, created_at desc);
create index feedback_items_open_idx on public.feedback_items(status, created_at desc) where deleted_at is null;
comment on table public.feedback_items is
  'What a person told Rapid Rise: a problem, an improvement or a feature, and what became of it (20261209200000).';

create table public.feedback_assessments (
  feedback_id  uuid primary key references public.feedback_items(id) on delete cascade,
  assessment   text not null check (char_length(assessment) <= 12000),
  assessed_at  timestamptz not null default now(),
  assessed_by  uuid references public.users(id)
);
comment on table public.feedback_assessments is
  'Rapid Rise''s own assessment of an idea (worth, cost, size, risk); never shown to the sender (20261209200000).';

alter table public.feedback_items enable row level security;
alter table public.feedback_assessments enable row level security;
-- Default privileges hand new tables to authenticated too: take it all back, then give only reads
-- (every write goes through send_feedback and decide_feedback, or the assessment policies).
revoke all on public.feedback_items, public.feedback_assessments from public, anon, authenticated;
grant select on public.feedback_items to authenticated;
grant select, insert, update on public.feedback_assessments to authenticated;
grant all on public.feedback_items, public.feedback_assessments to service_role;

create policy feedback_items_sel on public.feedback_items for select to authenticated
  using (deleted_at is null and (user_id = (select auth.uid()) or app.is_rr_admin()));
create policy feedback_assessments_sel on public.feedback_assessments for select to authenticated
  using (app.is_rr_admin());
create policy feedback_assessments_ins on public.feedback_assessments for insert to authenticated
  with check (app.is_rr_admin());
create policy feedback_assessments_upd on public.feedback_assessments for update to authenticated
  using (app.is_rr_admin()) with check (app.is_rr_admin());

drop trigger if exists feedback_items_test_fence on public.feedback_items;
create trigger feedback_items_test_fence before insert or update on public.feedback_items
  for each row execute function app.fence_user_farm();
-- It names a farm and a workshop too (never both set, but fenced like every such table).
drop trigger if exists feedback_items_test_fence_ws on public.feedback_items;
create trigger feedback_items_test_fence_ws before insert or update on public.feedback_items
  for each row execute function app.fence_farm_workshop();

-- A stopped business can still tell Rapid Rise what is not working, as it can ask for help
-- (support_tickets is open the same way, 20261112090000).
insert into app.pay_gate_rules (table_name, rule, reason) values
  ('feedback_items', 'open', 'a stopped business can still tell Rapid Rise what is not working, as it can ask for help')
on conflict (table_name) do update set rule = excluded.rule, reason = excluded.reason;
select app.pay_gate_apply('feedback_items');

-- Send one. The business is the farm they named if they can reach it, else their own farm, else
-- none; a partner's is their workshop. Twenty a day per person is plenty and stops a loop.
create or replace function public.send_feedback(
  p_kind text, p_title text, p_body text, p_path text default null, p_version text default null,
  p_farm uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user public.users%rowtype; v_farm uuid; v_id uuid;
begin
  select * into v_user from public.users where id = auth.uid() and active and deleted_at is null;
  if not found then raise exception 'Sign in to send this.' using errcode = '42501'; end if;
  if p_kind not in ('problem', 'improvement', 'feature') then
    raise exception 'feedback-kind' using errcode = '22023';
  end if;
  if p_title is null or btrim(p_title) = '' then raise exception 'feedback-title' using errcode = '22023'; end if;
  if (select count(*) from public.feedback_items
       where user_id = v_user.id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'feedback-too-many' using errcode = '54000';
  end if;
  if v_user.role <> 'workshop' then
    v_farm := case when p_farm is not null and app.has_farm_access(p_farm) then p_farm else v_user.farm_id end;
  end if;
  insert into public.feedback_items(user_id, farm_id, workshop_id, kind, title, body, page_path, app_version, is_test)
  values (v_user.id, v_farm, case when v_user.role = 'workshop' then v_user.workshop_id end,
          p_kind::public.feedback_kind, left(btrim(p_title), 160), left(coalesce(p_body, ''), 4000),
          nullif(left(coalesce(p_path, ''), 300), ''), nullif(left(coalesce(p_version, ''), 80), ''),
          coalesce(v_user.is_test, false))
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
revoke execute on function public.send_feedback(text, text, text, text, text, uuid) from public, anon;
grant execute on function public.send_feedback(text, text, text, text, text, uuid) to authenticated;
comment on function public.send_feedback(text, text, text, text, text, uuid) is
  'A signed-in person sends a problem, improvement or feature to Rapid Rise (20261209200000).';

-- Rapid Rise answers: a status and, if it likes, a note to the person, who is told in the app.
create or replace function public.decide_feedback(p_id uuid, p_status text, p_reply text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.feedback_items%rowtype; v_reply text := nullif(btrim(coalesce(p_reply, '')), '');
begin
  if not app.is_rr_admin() then raise exception 'Rapid Rise only.' using errcode = '42501'; end if;
  if p_status not in ('received', 'looking', 'planned', 'built', 'not_now') then
    raise exception 'feedback-status' using errcode = '22023';
  end if;
  select * into v from public.feedback_items where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if v.status::text = p_status and v.reply is not distinct from v_reply then return; end if;
  update public.feedback_items
     set status = p_status::public.feedback_status, reply = left(v_reply, 2000),
         decided_by = auth.uid(), decided_at = now(), updated_at = now()
   where id = p_id;
  -- Tell them, in the app (and by push or email where they asked for that).
  insert into public.notifications(farm_id, user_id, channel, template, payload, status)
  select v.farm_id, u.id, 'inapp', 'idea_update',
         jsonb_build_object('feedback_id', v.id, 'title', v.title, 'kind', v.kind,
                            'status', p_status, 'reply', left(v_reply, 300)),
         'queued'
    from public.users u
   where u.id = v.user_id and u.active and u.deleted_at is null and coalesce(u.notify_inapp, true);
end $$;
revoke execute on function public.decide_feedback(uuid, text, text) from public, anon;
grant execute on function public.decide_feedback(uuid, text, text) to authenticated;
comment on function public.decide_feedback(uuid, text, text) is
  'Rapid Rise sets an idea''s status and answer; the sender is told (20261209200000).';
