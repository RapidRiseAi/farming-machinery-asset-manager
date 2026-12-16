-- A partner writes checklists too (16 December 2026, the founder's ask).
--
-- "i want partners to have the ability to create a checklist aswell but it should be flagged as
-- created by partner and then the owner can accept it as a template to stay in the templates
-- permanently but the partner should be able to add it and use it either way".
--
-- Until now only the business's own people (app.user_farm_id() = farm_id) and Rapid Rise could
-- write checklist templates, so a partner signed in as a contractor saw "Fill in" and no Create.
--
-- A partner's checklist is a business checklist (farm_id = the business it is for) that names the
-- partner who wrote it (workshop_id). Until the business accepts it (accepted_at), it is the
-- partner's: the partner may change and remove it, fill it in, and the business sees it flagged
-- "From a partner" with Accept and Remove. Once accepted it is the business's own for good: the
-- partner can no longer change or remove it (still fill it in), and it stays when the partner goes.
-- Who accepts is decided here, not only in the app: an owner or manager of that business, or Rapid
-- Rise. Which partner wrote it never changes.

alter table public.checklist_templates
  add column if not exists workshop_id uuid references public.workshops(id),
  add column if not exists accepted_at timestamptz,
  add column if not exists accepted_by uuid references public.users(id);

alter table public.checklist_templates drop constraint if exists checklist_templates_partner_ck;
alter table public.checklist_templates add constraint checklist_templates_partner_ck
  check (workshop_id is null or farm_id is not null);
alter table public.checklist_templates drop constraint if exists checklist_templates_accepted_ck;
alter table public.checklist_templates add constraint checklist_templates_accepted_ck
  check (accepted_at is null or workshop_id is not null);

create index if not exists checklist_templates_workshop_idx on public.checklist_templates(workshop_id)
  where workshop_id is not null;

-- A table naming a farm and a workshop is fenced (test_account_fence.sql): a test partner never
-- writes a checklist into a real business, nor a real one into a test business.
drop trigger if exists checklist_templates_test_fence_ws on public.checklist_templates;
create trigger checklist_templates_test_fence_ws before insert or update on public.checklist_templates
  for each row execute function app.fence_farm_workshop();

-- == The partner's own, still unaccepted checklist ====================================================
-- Used by the field policies (a field row has no workshop of its own). Definer, so the lookup is not
-- itself filtered by the policies it serves; it checks the caller (user_workshop_id, has_farm_access).
create or replace function app.partner_checklist_editable(p_template uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.checklist_templates t
     where t.id = p_template
       and t.workshop_id is not null
       and t.workshop_id = app.user_workshop_id()
       and t.accepted_at is null
       and t.deleted_at is null
       and app.has_farm_access(t.farm_id));
$$;
revoke all on function app.partner_checklist_editable(uuid) from public, anon;
grant execute on function app.partner_checklist_editable(uuid) to authenticated, service_role;
comment on function app.partner_checklist_editable(uuid) is
  'True when the caller''s partner business wrote this checklist, the business has not accepted it '
  'yet and the partner still reaches that business (20261216110000).';

-- == Templates ======================================================================================
drop policy if exists checklist_templates_ins on public.checklist_templates;
create policy checklist_templates_ins on public.checklist_templates for insert to authenticated
  with check (
    app.is_rr_admin()
    or (farm_id is not null and app.user_farm_id() = farm_id and workshop_id is null)
    or (farm_id is not null and workshop_id is not null and workshop_id = app.user_workshop_id()
        and accepted_at is null and app.has_farm_access(farm_id)));

drop policy if exists checklist_templates_upd on public.checklist_templates;
create policy checklist_templates_upd on public.checklist_templates for update to authenticated
  using (
    app.is_rr_admin()
    or (farm_id is not null and app.user_farm_id() = farm_id)
    or (workshop_id is not null and workshop_id = app.user_workshop_id() and accepted_at is null
        and app.has_farm_access(farm_id)))
  with check (
    app.is_rr_admin()
    or (farm_id is not null and app.user_farm_id() = farm_id)
    or (workshop_id is not null and workshop_id = app.user_workshop_id() and accepted_at is null
        and app.has_farm_access(farm_id)));

drop policy if exists checklist_templates_del on public.checklist_templates;
create policy checklist_templates_del on public.checklist_templates for delete to authenticated
  using (
    app.is_rr_admin()
    or (farm_id is not null and app.user_farm_id() = farm_id)
    or (workshop_id is not null and workshop_id = app.user_workshop_id() and accepted_at is null
        and app.has_farm_access(farm_id)));

-- Accepting is the business's decision and the partner flag never moves. A trigger, so every
-- write path (the app, the REST API, a future function) meets the same rule.
create or replace function app.checklist_template_partner_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.workshop_id is distinct from old.workshop_id or new.farm_id is distinct from old.farm_id then
    if auth.uid() is not null and not app.is_rr_admin() then
      raise exception 'checklist-partner-fixed' using errcode = '42501',
        detail = 'Which business a checklist is for, and which partner wrote it, never change.';
    end if;
  end if;
  if new.accepted_at is distinct from old.accepted_at then
    if auth.uid() is not null and not app.is_rr_admin()
       and coalesce(app.effective_farm_role(auth.uid(), new.farm_id)::text, '') not in ('owner', 'manager') then
      raise exception 'checklist-accept-owner' using errcode = '42501',
        detail = 'Only an owner or manager of the business accepts a partner''s checklist.';
    end if;
    if new.accepted_at is not null then
      new.accepted_at := now();
      new.accepted_by := coalesce(auth.uid(), new.accepted_by);
    else
      new.accepted_by := null;
    end if;
  end if;
  return new;
end $$;
revoke all on function app.checklist_template_partner_guard() from public, anon, authenticated;

drop trigger if exists checklist_template_partner_guard on public.checklist_templates;
create trigger checklist_template_partner_guard before update on public.checklist_templates
  for each row execute function app.checklist_template_partner_guard();

-- A partner's checklist is never born accepted.
create or replace function app.checklist_template_partner_born() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.workshop_id is null then
    new.accepted_at := null;
    new.accepted_by := null;
  elsif auth.uid() is not null and not app.is_rr_admin() then
    new.accepted_at := null;
    new.accepted_by := null;
  end if;
  return new;
end $$;
revoke all on function app.checklist_template_partner_born() from public, anon, authenticated;

drop trigger if exists checklist_template_partner_born on public.checklist_templates;
create trigger checklist_template_partner_born before insert on public.checklist_templates
  for each row execute function app.checklist_template_partner_born();

-- == Fields ==========================================================================================
drop policy if exists checklist_template_fields_ins on public.checklist_template_fields;
create policy checklist_template_fields_ins on public.checklist_template_fields for insert to authenticated
  with check (
    app.is_rr_admin()
    or (farm_id is not null and app.user_farm_id() = farm_id)
    or (farm_id is not null and app.partner_checklist_editable(template_id)));

drop policy if exists checklist_template_fields_upd on public.checklist_template_fields;
create policy checklist_template_fields_upd on public.checklist_template_fields for update to authenticated
  using (
    app.is_rr_admin()
    or (farm_id is not null and app.user_farm_id() = farm_id)
    or (farm_id is not null and app.partner_checklist_editable(template_id)))
  with check (
    app.is_rr_admin()
    or (farm_id is not null and app.user_farm_id() = farm_id)
    or (farm_id is not null and app.partner_checklist_editable(template_id)));

drop policy if exists checklist_template_fields_del on public.checklist_template_fields;
create policy checklist_template_fields_del on public.checklist_template_fields for delete to authenticated
  using (
    app.is_rr_admin()
    or (farm_id is not null and app.user_farm_id() = farm_id)
    or (farm_id is not null and app.partner_checklist_editable(template_id)));

comment on column public.checklist_templates.workshop_id is
  'The partner business that wrote this checklist for the business in farm_id; null when the '
  'business (or Rapid Rise) wrote it (20261216110000).';
comment on column public.checklist_templates.accepted_at is
  'When an owner or manager accepted a partner''s checklist as the business''s own for good '
  '(20261216110000).';
