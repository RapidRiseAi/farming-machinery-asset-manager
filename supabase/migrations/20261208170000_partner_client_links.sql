-- Client view links (8 Dec 2026, founder request).
--
-- A partner sends a customer, on FLEETWISE or not, a link to one page of their own: the
-- vehicles the partner looks after for them and where each one stands, their open quotes
-- and invoices, and a short form to send the partner a message, a question, details for
-- their file, word that they have paid an invoice, or a file. What they send lands in the
-- partner's record of that client (and word of a payment on the invoice, exactly as from the
-- document link), never in the books by itself: the partner decides what it means.
--
-- The page has ZERO anon database access, like /d and /m: the server resolves the token
-- with the service role. The token is stored only as its SHA-256.

-- == 1. Where a vehicle stands, set by the partner ==================================
alter table public.partner_client_vehicles
  add column if not exists status text,
  add column if not exists status_note text,
  add column if not exists status_updated_at timestamptz;
alter table public.partner_client_vehicles drop constraint if exists partner_client_vehicles_status_check;
alter table public.partner_client_vehicles add constraint partner_client_vehicles_status_check
  check (status is null or status in ('booked', 'in_service', 'waiting_parts', 'ready', 'collected'));
alter table public.partner_client_vehicles drop constraint if exists partner_client_vehicles_status_note_check;
alter table public.partner_client_vehicles add constraint partner_client_vehicles_status_note_check
  check (status_note is null or char_length(status_note) <= 500);

-- == 2. The links ==================================================================
create table if not exists public.partner_client_links (
  id uuid primary key default gen_random_uuid(),
  workshop_id uuid not null references public.workshops(id) on delete cascade,
  client_id uuid not null references public.partner_clients(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_viewed_at timestamptz,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists partner_client_links_client_idx
  on public.partner_client_links(client_id, created_at desc);

-- The client decides the workshop: a link for another partner's client cannot be made, and
-- a link never moves to another client or token. An ended link stays ended. A new link ends
-- the client's older ones: it is shown once, so making another is how a lost one is
-- replaced, and the lost one should not stay open.
create or replace function app.partner_client_link_bind() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_workshop uuid;
begin
  if tg_op = 'UPDATE' then
    if new.client_id is distinct from old.client_id
       or new.workshop_id is distinct from old.workshop_id
       or new.token_hash is distinct from old.token_hash
       or new.expires_at is distinct from old.expires_at
       or new.created_at is distinct from old.created_at
       or new.created_by is distinct from old.created_by then
      raise exception 'A client link cannot be changed, only ended.' using errcode = '42501';
    end if;
    if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
      raise exception 'An ended client link stays ended.' using errcode = '42501';
    end if;
    return new;
  end if;

  select c.workshop_id into v_workshop
    from public.partner_clients c
   where c.id = new.client_id and c.deleted_at is null;
  if v_workshop is null then
    raise exception 'That client is not in this book.' using errcode = '23503';
  end if;
  if new.expires_at <= now() or new.expires_at > now() + interval '366 days' then
    raise exception 'A client link lasts between a day and a year.' using errcode = '22023';
  end if;
  new.workshop_id := v_workshop;
  new.created_at := now();
  new.revoked_at := null;
  new.last_viewed_at := null;

  update public.partner_client_links
     set revoked_at = now()
   where client_id = new.client_id and revoked_at is null;
  return new;
end $$;
revoke all on function app.partner_client_link_bind() from public, anon, authenticated;
drop trigger if exists partner_client_links_bind on public.partner_client_links;
create trigger partner_client_links_bind
  before insert or update on public.partner_client_links
  for each row execute function app.partner_client_link_bind();

alter table public.partner_client_links enable row level security;
alter table public.partner_client_links force row level security;
drop policy if exists partner_client_links_sel on public.partner_client_links;
create policy partner_client_links_sel on public.partner_client_links for select to authenticated
  using (app.is_rr_admin() or workshop_id = app.user_workshop_id());
drop policy if exists partner_client_links_ins on public.partner_client_links;
create policy partner_client_links_ins on public.partner_client_links for insert to authenticated
  with check (workshop_id = app.user_workshop_id());
drop policy if exists partner_client_links_upd on public.partner_client_links;
create policy partner_client_links_upd on public.partner_client_links for update to authenticated
  using (workshop_id = app.user_workshop_id())
  with check (workshop_id = app.user_workshop_id());
revoke all on public.partner_client_links from public, anon, authenticated;
-- The hash is never read back by a signed-in reader, only matched by the server.
grant select (id, workshop_id, client_id, expires_at, revoked_at, last_viewed_at, created_by, created_at)
  on public.partner_client_links to authenticated;
grant insert (id, workshop_id, client_id, token_hash, expires_at, created_by)
  on public.partner_client_links to authenticated;
grant update (revoked_at) on public.partner_client_links to authenticated;
grant all on public.partner_client_links to service_role;
drop trigger if exists partner_client_links_audit on public.partner_client_links;
create trigger partner_client_links_audit after insert or update or delete on public.partner_client_links
  for each row execute function app_audit();

-- == 3. What the client sends ======================================================
create table if not exists public.partner_client_messages (
  id uuid primary key default gen_random_uuid(),
  workshop_id uuid not null references public.workshops(id) on delete cascade,
  client_id uuid not null references public.partner_clients(id) on delete cascade,
  link_id uuid references public.partner_client_links(id) on delete set null,
  vehicle_id uuid references public.partner_client_vehicles(id) on delete set null,
  document_id uuid references public.partner_documents(id) on delete set null,
  kind text not null check (kind in ('message', 'question', 'details', 'payment', 'file')),
  body text check (body is null or char_length(body) <= 4000),
  sender_name text check (sender_name is null or char_length(sender_name) <= 120),
  file_path text,
  file_name text check (file_name is null or char_length(file_name) <= 200),
  file_type text check (file_type is null or file_type in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf')),
  file_size integer check (file_size is null or file_size between 1 and 10485760),
  read_at timestamptz,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  constraint partner_client_messages_has_content check (body is not null or file_path is not null)
);
create index if not exists partner_client_messages_inbox_idx
  on public.partner_client_messages(workshop_id, handled_at, created_at desc);
create index if not exists partner_client_messages_client_idx
  on public.partner_client_messages(client_id, created_at desc);
create index if not exists partner_client_messages_link_idx
  on public.partner_client_messages(link_id, created_at desc);

alter table public.partner_client_messages enable row level security;
alter table public.partner_client_messages force row level security;
drop policy if exists partner_client_messages_sel on public.partner_client_messages;
create policy partner_client_messages_sel on public.partner_client_messages for select to authenticated
  using (app.is_rr_admin() or workshop_id = app.user_workshop_id());
drop policy if exists partner_client_messages_upd on public.partner_client_messages;
create policy partner_client_messages_upd on public.partner_client_messages for update to authenticated
  using (workshop_id = app.user_workshop_id())
  with check (workshop_id = app.user_workshop_id());
revoke all on public.partner_client_messages from public, anon, authenticated;
grant select on public.partner_client_messages to authenticated;
-- The partner marks what they have read and dealt with; nothing else of a message changes.
grant update (read_at, handled_at) on public.partner_client_messages to authenticated;
grant all on public.partner_client_messages to service_role;
drop trigger if exists partner_client_messages_audit on public.partner_client_messages;
create trigger partner_client_messages_audit after insert or update or delete on public.partner_client_messages
  for each row execute function app_audit();

insert into app.audit_table_rules (table_name, scope, reason) values
  ('partner_client_links', 'rapid_rise', 'the contractor''s own books; the token is never read back'),
  ('partner_client_messages', 'rapid_rise', 'the contractor''s own books: what their client sent them')
on conflict (table_name) do nothing;

-- == 4. Sending, from the page (service role only) ================================
-- One door for everything the page writes, so its rules live here and are tested: the link
-- is open, at most 20 sends an hour per link, a vehicle or document named is this client's,
-- a file sits where the server put it. Word of a payment stamps the invoice the same way the
-- document link does; it is not a payment.
create or replace function public.client_link_submit(
  p_token_hash text,
  p_kind text,
  p_body text,
  p_sender text,
  p_vehicle uuid,
  p_document uuid,
  p_file_path text,
  p_file_name text,
  p_file_type text,
  p_file_size integer
) returns table (outcome text, message_id uuid)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_link public.partner_client_links%rowtype;
  v_recent integer;
  v_doc_id uuid;
  v_doc_kind text;
  v_id uuid;
  v_client text;
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_sender text := nullif(btrim(coalesce(p_sender, '')), '');
begin
  select * into v_link from public.partner_client_links where token_hash = p_token_hash for update;
  if not found then
    return query select 'invalid'::text, null::uuid; return;
  end if;
  if v_link.revoked_at is not null or v_link.expires_at <= now()
     or not exists (select 1 from public.partner_clients c
                     where c.id = v_link.client_id and c.deleted_at is null) then
    return query select 'closed'::text, null::uuid; return;
  end if;
  if p_kind is null or p_kind not in ('message', 'question', 'details', 'payment', 'file') then
    return query select 'bad-kind'::text, null::uuid; return;
  end if;
  if v_body is null and p_file_path is null then
    return query select 'empty'::text, null::uuid; return;
  end if;

  select count(*) into v_recent from public.partner_client_messages
   where link_id = v_link.id and created_at > now() - interval '1 hour';
  if v_recent >= 20 then
    return query select 'too-many'::text, null::uuid; return;
  end if;

  if p_vehicle is not null and not exists (
       select 1 from public.partner_client_vehicles v
        where v.id = p_vehicle and v.client_id = v_link.client_id and v.deleted_at is null) then
    return query select 'bad-vehicle'::text, null::uuid; return;
  end if;

  if p_document is not null then
    select d.id, d.kind::text into v_doc_id, v_doc_kind
      from public.partner_documents d
     where d.id = p_document
       and d.partner_client_id = v_link.client_id
       and d.workshop_id = v_link.workshop_id
       and d.deleted_at is null
       and d.status::text not in ('draft', 'void');
    if v_doc_id is null then
      return query select 'bad-document'::text, null::uuid; return;
    end if;
  end if;

  if p_file_path is not null and (
       p_file_path !~ ('^client-uploads/' || v_link.workshop_id::text || '/' || v_link.client_id::text
                       || '/[0-9a-f-]{36}\.(jpg|png|webp|heic|pdf)$')
       or p_file_type is null
       or p_file_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf')
       or p_file_size is null or p_file_size not between 1 and 10485760) then
    return query select 'bad-file'::text, null::uuid; return;
  end if;

  insert into public.partner_client_messages (
    workshop_id, client_id, link_id, vehicle_id, document_id, kind, body, sender_name,
    file_path, file_name, file_type, file_size)
  values (
    v_link.workshop_id, v_link.client_id, v_link.id, p_vehicle, v_doc_id, p_kind,
    left(v_body, 4000), left(v_sender, 120),
    p_file_path, left(nullif(btrim(coalesce(p_file_name, '')), ''), 200),
    case when p_file_path is null then null else p_file_type end,
    case when p_file_path is null then null else p_file_size end)
  returning id into v_id;

  if p_kind = 'payment' and v_doc_kind = 'invoice' then
    update public.partner_documents set payment_claimed_at = now() where id = v_doc_id;
  end if;

  select c.name into v_client from public.partner_clients c where c.id = v_link.client_id;
  perform app.notify_workshop(v_link.workshop_id, null, 'client_message_partner',
    jsonb_build_object('message_id', v_id, 'client_id', v_link.client_id,
                       'client', coalesce(v_client, ''), 'kind', p_kind),
    now());

  return query select 'ok'::text, v_id;
end $$;
revoke all on function public.client_link_submit(text, text, text, text, uuid, uuid, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.client_link_submit(text, text, text, text, uuid, uuid, text, text, text, integer)
  to service_role;
