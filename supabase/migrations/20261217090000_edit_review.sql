-- Two people change the same record: a person decides which is right (17 Dec 2026, the founder:
-- "if 2 people change the same record it has to be decided and reviewed which one is true").
--
-- Every edit form posts ALL of its fields, so until now a save also wrote back the values its screen
-- showed for the fields nobody touched: Johannes, offline since 07:00, changes the service interval
-- on the Hilux, and his save puts back the registration the owner corrected at 09:00. Silently, and
-- online too when two people have the same screen open.
--
-- The page now says when the screen it saves from was drawn (`x-fleetwise-seen`, forwarded by the
-- server client to PostgREST's `request.headers`). Before an edit of a reviewed column lands, the
-- record's own history (audit_log, which keeps every update's old and new row) answers, per column,
-- "did someone ELSE change this after that moment?":
--
--   nobody else did ........................................ the save stands (as before)
--   someone else did, and this save carries the value the
--   screen showed (the person never touched it) ............ the other person's value stays
--   someone else did, and this save changes it too ......... HELD: the record keeps the value that
--                                                            arrived first, and the clash waits in
--                                                            edit_conflicts for an owner or manager
--   both landed on the same value .......................... nothing to decide
--
-- A soft delete over someone else's newer edit is held the same way. Changes nested inside another
-- trigger (totals, counters) are never reviewed (pg_trigger_depth), nor are the server's own writes
-- (no auth.uid()) or a request that says nothing about when its screen was drawn (old pages, the
-- WhatsApp assistant, the sync route): those behave exactly as before.
--
-- The header is client-supplied. It can only make the check stricter (an old time holds more for
-- review) or switch it off (a future time is cut to now, which is the old behaviour); it never
-- touches who is acting or what they may see.

-- == Which columns of which records are reviewed ========================================
-- The fields people type into on edit screens. Workflow columns (status, approvals, totals) are left
-- out on purpose: they move through their own guarded actions, and holding one would leave a button
-- that said "done" undone.
create table if not exists app.edit_review_columns (
  table_name   text primary key,
  columns      text[] not null,
  -- Who decides: the business that owns the record. 'workshop' records belong to a partner; a
  -- partner_documents row also names the customer's farm, which never sees the partner's clashes.
  scope        text not null check (scope in ('farm', 'workshop')),
  -- For a row that names its business only through its parent (a document's line).
  parent_table text,
  parent_key   text,
  -- The column naming the record whose screen shows this one (a job card for its line); null: itself.
  page_key     text,
  check ((parent_table is null) = (parent_key is null))
);
alter table app.edit_review_columns add column if not exists page_key text;
revoke all on table app.edit_review_columns from public, anon, authenticated;

insert into app.edit_review_columns (table_name, columns, scope, parent_table, parent_key, page_key) values
  ('machines', array['name','type','make','model','year','serial_no','reg_no','meter_type','status',
     'assigned_operator_id','fuel_tank_litres','purchase_date','purchase_price_cents','supplier',
     'warranty_expiry_date','warranty_expiry_hours','location','cost_centre','department','notes'], 'farm', null, null, null),
  ('job_cards', array['date_in','date_out','meter_reading','reported_problem','diagnosis','work_performed',
     'recommendations'], 'farm', null, null, null),
  ('job_card_lines', array['description','part_no','qty','hours','unit_cost_cents','rate_cents'], 'farm', null, null, 'job_card_id'),
  ('licences', array['type','number','expiry_date','reminder_lead_days','notes'], 'farm', null, null, 'machine_id'),
  ('driver_credentials', array['number','issued_on','expiry_date'], 'farm', null, null, null),
  ('budgets', array['category','period_type','period_start','period_end','amount_cents','note'], 'farm', null, null, null),
  ('service_plan_lines', array['task','interval_hours','interval_months','last_done_reading','last_done_date'], 'farm', null, null, 'machine_id'),
  ('service_templates', array['name','machine_type'], 'farm', null, null, null),
  ('parts_catalogue', array['part_no','description','supplier','category','typical_cost_cents'], 'farm', null, null, null),
  ('stock_items', array['unit','reorder_point','bin'], 'farm', null, null, null),
  ('fines', array['driver_user_id','driver_name'], 'farm', null, null, null),
  ('partner_clients', array['name','contact_name','phone','whatsapp','email','address','trading_name',
     'reg_number','vat_number','payment_terms_days','credit_limit_cents','notes'], 'workshop', null, null, null),
  ('partner_client_vehicles', array['name','make','model','reg_no','serial_no','year','notes','status_note'], 'workshop', null, null, 'client_id'),
  ('partner_documents', array['subject','issue_date','due_date','discount_cents','notes','terms'], 'workshop', null, null, null),
  ('partner_document_lines', array['kind','description','part_no','qty','unit_price_cents'], 'workshop',
     'partner_documents', 'document_id', 'document_id'),
  ('recurring_invoices', array['name','subject','notes','cadence','next_issue_date','ends_on','auto_send',
     'partner_client_vehicle_id'], 'workshop', null, null, null),
  ('suppliers', array['name','contact_person','phone','email','address','vat_number','account_number',
     'payment_terms_days','notes'], 'workshop', null, null, null),
  ('purchase_orders', array['supplier_name','reference','order_date','expected_date','notes','vat_rate_bps'], 'workshop', null, null, null),
  ('purchase_order_lines', array['description','part_no','qty_ordered','unit_price_cents'], 'workshop', null, null, 'purchase_order_id'),
  ('recurring_expenses', array['name','supplier_name','supplier_vat_number','reference','description','category',
     'amount_cents','vat_cents','vat_rate_bps','vat_claimable','cadence','next_due_date','ends_on','auto_paid'], 'workshop', null, null, null)
on conflict (table_name) do update
  set columns = excluded.columns, scope = excluded.scope,
      parent_table = excluded.parent_table, parent_key = excluded.parent_key, page_key = excluded.page_key;

-- == The clashes waiting for a person ===================================================
create table if not exists public.edit_conflicts (
  id            uuid primary key default gen_random_uuid(),
  -- Exactly one owner: the farm, or the partner (workshop) that keeps the record.
  farm_id       uuid references public.farms(id),
  workshop_id   uuid references public.workshops(id),
  entity        text not null,
  entity_id     uuid not null,
  -- The record whose screen shows it (the job card of a line), for the note on that screen.
  about_id      uuid not null,
  -- 'edit': fields = {column: {base, theirs, mine}}; 'delete': fields = what others changed meanwhile.
  kind          text not null check (kind in ('edit', 'delete')),
  fields        jsonb not null,
  label         text,
  seen_at       timestamptz not null,
  mine_by       uuid references public.users(id),
  mine_made_at  timestamptz not null default now(),
  mine_at       timestamptz not null default now(),
  theirs_by     uuid references public.users(id),
  theirs_at     timestamptz,
  status        text not null default 'open' check (status in ('open', 'resolved')),
  resolution    jsonb,
  resolved_by   uuid references public.users(id),
  resolved_at   timestamptz,
  created_at    timestamptz not null default now(),
  check ((farm_id is null) <> (workshop_id is null))
);
create index if not exists edit_conflicts_record_idx on public.edit_conflicts (about_id) where status = 'open';
create index if not exists edit_conflicts_farm_idx on public.edit_conflicts (farm_id, status) where farm_id is not null;
create index if not exists edit_conflicts_workshop_idx on public.edit_conflicts (workshop_id, status) where workshop_id is not null;

-- Test and real never mix (20261014120000). A row names one side only, so this never refuses one,
-- but every table with both columns carries the fence on purpose.
drop trigger if exists edit_conflicts_test_fence on public.edit_conflicts;
create trigger edit_conflicts_test_fence before insert or update on public.edit_conflicts
  for each row execute function app.fence_farm_workshop();

-- Who may decide: the farm's owner or a manager; for a partner's record, the partner's own people
-- (a partner business has no manager tier). Answers for the signed-in caller only.
create or replace function app.can_decide_edit_conflict(p_farm uuid, p_workshop uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_farm is not null then coalesce(app.effective_farm_role(auth.uid(), p_farm)::text in ('owner', 'manager'), false)
    when p_workshop is not null then p_workshop = app.user_workshop_id()
    else false
  end
$$;
revoke all on function app.can_decide_edit_conflict(uuid, uuid) from public, anon;
grant execute on function app.can_decide_edit_conflict(uuid, uuid) to authenticated;

alter table public.edit_conflicts enable row level security;
drop policy if exists edit_conflicts_read on public.edit_conflicts;
create policy edit_conflicts_read on public.edit_conflicts for select to authenticated
  using (app.can_decide_edit_conflict(farm_id, workshop_id)
         or mine_by = (select auth.uid()) or theirs_by = (select auth.uid()));
-- Written only by the review trigger and resolve_edit_conflict (both run as the owner).
revoke insert, update, delete on public.edit_conflicts from anon, authenticated;
grant select on public.edit_conflicts to authenticated;
-- A stopped business reads no clashes of its own (the pay gate, 20261112090000); a partner's rows
-- name no farm and follow the partner's own gate.
select app.pay_gate_apply('edit_conflicts');

-- == The request's own words ============================================================
create or replace function app.request_header(p_name text) returns text
language plpgsql stable set search_path = public, pg_temp as $$
declare v text;
begin
  v := nullif(btrim(coalesce(current_setting('request.headers', true), '')), '');
  if v is null then return null; end if;
  return nullif(btrim(coalesce(v::json ->> p_name, '')), '');
exception when others then
  return null;
end $$;
revoke all on function app.request_header(text) from public, anon;

-- When the screen this save came from was drawn, minus two seconds for the two machines' clocks;
-- never later than now (a later time would wave through what it should hold).
create or replace function app.request_seen_at() returns timestamptz
language plpgsql volatile set search_path = public, pg_temp as $$
declare v_raw text := app.request_header('x-fleetwise-seen'); v timestamptz;
begin
  if v_raw is null or v_raw !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$' then return null; end if;
  v := v_raw::timestamptz;
  return least(v, clock_timestamp()) - interval '2 seconds';
exception when others then
  return null;
end $$;
revoke all on function app.request_seen_at() from public, anon;

-- When the person pressed save (a save kept on a phone arrives later than it was made).
create or replace function app.request_made_at() returns timestamptz
language plpgsql volatile set search_path = public, pg_temp as $$
declare v_raw text := app.request_header('x-fleetwise-made'); v timestamptz;
begin
  if v_raw is null or v_raw !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$' then return now(); end if;
  v := v_raw::timestamptz;
  -- A phone keeps a save for at most 14 days; a clock far off says nothing useful.
  if v > clock_timestamp() or v < now() - interval '30 days' then return now(); end if;
  return v;
exception when others then
  return now();
end $$;
revoke all on function app.request_made_at() from public, anon;

-- Who hears about a clash: the people who decide it.
create or replace function app.edit_conflict_deciders(p_farm uuid, p_workshop uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select u.id from public.users u
   where p_farm is not null and u.farm_id = p_farm and u.role in ('owner', 'manager')
     and u.active and u.deleted_at is null
  union
  select m.user_id from public.user_farm_memberships m join public.users u on u.id = m.user_id
   where p_farm is not null and m.farm_id = p_farm and m.role::text in ('owner', 'manager')
     and m.active and m.deleted_at is null and u.active and u.deleted_at is null
  union
  select u.id from public.users u
   where p_workshop is not null and u.workshop_id = p_workshop and u.role = 'workshop'
     and u.active and u.deleted_at is null
$$;
revoke all on function app.edit_conflict_deciders(uuid, uuid) from public, anon, authenticated;

create or replace function app.edit_conflict_notify(p_conflict uuid, p_template text, p_to uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.edit_conflicts;
begin
  select * into c from public.edit_conflicts where id = p_conflict;
  if not found or p_to is null then return; end if;
  insert into public.notifications (farm_id, user_id, channel, template, payload, status, deliver_after)
  select c.farm_id, u.id, 'inapp', p_template,
         jsonb_build_object('conflict_id', c.id, 'entity', c.entity, 'entity_id', c.entity_id,
                            'label', coalesce(c.label, ''), 'kind', c.kind),
         'queued', app.user_deliver_after(u.quiet_hours_start, u.quiet_hours_end, now())
    from public.users u
   where u.id = p_to and u.active and u.deleted_at is null and coalesce(u.notify_inapp, true);
end $$;
revoke all on function app.edit_conflict_notify(uuid, text, uuid) from public, anon, authenticated;

-- == The check, before every reviewed edit ==============================================
create or replace function app.review_concurrent_edit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me       uuid;
  v_seen     timestamptz;
  r          app.edit_review_columns;
  v_old      jsonb;
  v_new      jsonb;
  v_col      text;
  v_base     jsonb;
  v_other    boolean;
  v_by       uuid;
  v_at       timestamptz;
  v_patch    jsonb := '{}'::jsonb;
  v_fields   jsonb := '{}'::jsonb;
  v_theirs   uuid;
  v_theirs_at timestamptz;
  v_farm     uuid;
  v_workshop uuid;
  v_label    text;
  v_id       uuid;
  v_decider  uuid;
  v_deleting boolean;
begin
  if pg_trigger_depth() > 1 or coalesce(current_setting('edit_review.off', true), '') = 'on' then
    return new;
  end if;
  begin v_me := auth.uid(); exception when others then v_me := null; end;
  if v_me is null then return new; end if;
  v_seen := app.request_seen_at();
  if v_seen is null then return new; end if;
  select * into r from app.edit_review_columns where table_name = tg_table_name;
  if not found then return new; end if;

  v_old := to_jsonb(old);
  v_new := to_jsonb(new);
  v_deleting := v_old ? 'deleted_at' and (v_old -> 'deleted_at') = 'null'::jsonb
                and coalesce(v_new -> 'deleted_at', 'null'::jsonb) <> 'null'::jsonb;

  foreach v_col in array r.columns loop
    continue when not (v_new ? v_col);
    -- An edit: only a column this save changes. A delete: every reviewed column someone else moved.
    continue when not v_deleting and (v_new -> v_col) is not distinct from (v_old -> v_col);

    -- The record's history since the screen was drawn: the value it had then (the old side of the
    -- first change after that moment, by anyone), and whether someone other than this person moved it.
    select (array_agg(a.diff -> 'old' -> v_col order by a.at, a.id))[1],
           coalesce(bool_or(a.user_id is distinct from v_me), false),
           (array_agg(a.user_id order by a.at desc, a.id desc) filter (where a.user_id is distinct from v_me))[1],
           max(a.at) filter (where a.user_id is distinct from v_me)
      into v_base, v_other, v_by, v_at
      from public.audit_log a
     where a.entity = tg_table_name and a.entity_id = old.id and a.action = 'update' and a.at > v_seen
       and (a.diff -> 'old') ? v_col
       and (a.diff -> 'old' -> v_col) is distinct from (a.diff -> 'new' -> v_col);

    -- Nobody else moved it, or they moved it back to what this person saw: this save stands.
    continue when not v_other or (v_old -> v_col) is not distinct from v_base;

    if v_deleting then
      v_fields := v_fields || jsonb_build_object(v_col, jsonb_build_object('base', v_base, 'theirs', v_old -> v_col));
    elsif (v_new -> v_col) is not distinct from v_base then
      -- The form carried back the value its screen showed: the other person's change stays.
      v_patch := v_patch || jsonb_build_object(v_col, v_old -> v_col);
      continue;
    else
      v_patch := v_patch || jsonb_build_object(v_col, v_old -> v_col);
      v_fields := v_fields || jsonb_build_object(v_col, jsonb_build_object(
                    'base', v_base, 'theirs', v_old -> v_col, 'mine', v_new -> v_col));
    end if;
    if v_theirs_at is null or v_at > v_theirs_at then v_theirs := v_by; v_theirs_at := v_at; end if;
  end loop;

  if v_fields <> '{}'::jsonb then
    if r.scope = 'farm' then
      v_farm := nullif(v_new ->> 'farm_id', '')::uuid;
    elsif r.parent_table is not null then
      execute format('select workshop_id from public.%I where id = $1', r.parent_table)
        into v_workshop using nullif(v_new ->> r.parent_key, '')::uuid;
    else
      v_workshop := nullif(v_new ->> 'workshop_id', '')::uuid;
    end if;
    -- A clash nobody can be asked about (a record with no business) is let through as before.
    if v_farm is null and v_workshop is null then return new; end if;
    v_label := left(coalesce(v_new ->> 'name', v_new ->> 'reg_no', v_new ->> 'number', v_new ->> 'subject',
                             v_new ->> 'description', v_new ->> 'task', v_new ->> 'part_no',
                             v_new ->> 'reported_problem', v_new ->> 'supplier_name', ''), 80);
    insert into public.edit_conflicts (farm_id, workshop_id, entity, entity_id, about_id, kind, fields, label,
                                       seen_at, mine_by, mine_made_at, theirs_by, theirs_at)
    values (v_farm, v_workshop, tg_table_name, old.id,
            coalesce(case when r.page_key is not null then nullif(v_new ->> r.page_key, '')::uuid end, old.id), case when v_deleting then 'delete' else 'edit' end,
            v_fields, nullif(btrim(v_label), ''), v_seen, v_me, app.request_made_at(), v_theirs, v_theirs_at)
    returning id into v_id;

    for v_decider in select * from app.edit_conflict_deciders(v_farm, v_workshop) loop
      perform app.edit_conflict_notify(v_id, 'edit_conflict_review', v_decider);
    end loop;
    if not exists (select 1 from app.edit_conflict_deciders(v_farm, v_workshop) d where d = v_me) then
      perform app.edit_conflict_notify(v_id, 'edit_conflict_held', v_me);
    end if;

    -- A held delete leaves the record exactly as it is until someone decides.
    if v_deleting then return old; end if;
  elsif v_deleting then
    return new;
  end if;

  if v_patch <> '{}'::jsonb then
    new := jsonb_populate_record(new, v_patch);
  end if;
  return new;
end $$;
revoke all on function app.review_concurrent_edit() from public, anon, authenticated;

-- First among each table's BEFORE triggers ("a0_" sorts first), so the guards after it (job card
-- lock, totals, the fence) judge the row this save will really write.
do $$
declare t text;
begin
  for t in select table_name from app.edit_review_columns loop
    if to_regclass('public.' || quote_ident(t)) is null then continue; end if;
    execute format('drop trigger if exists a0_review_concurrent_edit on public.%I', t);
    execute format('create trigger a0_review_concurrent_edit before update on public.%I '
                   'for each row execute function app.review_concurrent_edit()', t);
  end loop;
end $$;

-- == Deciding ===========================================================================
-- p_values: for an edit, {column: chosen value} for the clashing columns (a value someone typed is
-- accepted for any of them); for a held delete, {"$delete": true} to delete it now, else it stays.
-- Answers 'resolved', 'already-decided' or 'record-gone'; refuses anyone who may not decide.
create or replace function public.resolve_edit_conflict(p_conflict uuid, p_values jsonb)
returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c        public.edit_conflicts;
  v_key    text;
  v_patch  jsonb := '{}'::jsonb;
  v_sets   text;
  v_count  integer;
  v_person uuid;
begin
  select * into c from public.edit_conflicts where id = p_conflict for update;
  if not found or not app.can_decide_edit_conflict(c.farm_id, c.workshop_id) then
    raise exception 'Only an owner or a manager decides this.' using errcode = '42501';
  end if;
  if c.status <> 'open' then return 'already-decided'; end if;
  -- The payment gate (it raises for a stopped business itself).
  if c.farm_id is not null then perform app.require_open_farm(c.farm_id, true); end if;
  if not exists (select 1 from app.edit_review_columns r where r.table_name = c.entity) then
    raise exception 'Unknown record kind.' using errcode = '22023';
  end if;

  -- The decision is the person's own edit, not another clash.
  perform set_config('edit_review.off', 'on', true);

  if c.kind = 'delete' then
    if coalesce((p_values ->> '$delete')::boolean, false) then
      execute format('update public.%I set deleted_at = now(), deleted_by = $1 where id = $2 and deleted_at is null', c.entity)
        using auth.uid(), c.entity_id;
    end if;
  else
    for v_key in select jsonb_object_keys(c.fields) loop
      if p_values ? v_key then v_patch := v_patch || jsonb_build_object(v_key, p_values -> v_key); end if;
    end loop;
    if v_patch <> '{}'::jsonb then
      select string_agg(format('%I = r.%I', k, k), ', ') into v_sets from jsonb_object_keys(v_patch) k;
      execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r '
                     'where t.id = $2 and t.deleted_at is null', c.entity, v_sets, c.entity)
        using v_patch, c.entity_id;
      get diagnostics v_count = row_count;
      if v_count = 0 then
        perform set_config('edit_review.off', '', true);
        return 'record-gone';
      end if;
    end if;
  end if;

  -- Only this decision: anything later in the same transaction is reviewed as usual.
  perform set_config('edit_review.off', '', true);

  update public.edit_conflicts
     set status = 'resolved', resolution = coalesce(p_values, '{}'::jsonb), resolved_by = auth.uid(), resolved_at = now()
   where id = c.id;

  foreach v_person in array array[c.mine_by, c.theirs_by] loop
    if v_person is not null and v_person is distinct from auth.uid() then
      perform app.edit_conflict_notify(c.id, 'edit_conflict_decided', v_person);
    end if;
  end loop;
  return 'resolved';
end $$;
revoke all on function public.resolve_edit_conflict(uuid, jsonb) from public, anon;
grant execute on function public.resolve_edit_conflict(uuid, jsonb) to authenticated;
comment on function public.resolve_edit_conflict(uuid, jsonb) is
  '20261217090000: an owner or manager decides which change to a record is right.';
