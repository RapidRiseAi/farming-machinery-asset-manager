-- A photo sent on WhatsApp can be seen (20261212090000). Prefix 40. Scoped to own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);
create function public._40_login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, false);
$$;
grant execute on function public._40_login(uuid) to authenticated;
-- The local test Postgres has no storage schema: the same two-line stand-in as rls_isolation.sql.
create schema if not exists storage;
create or replace function storage.foldername(name text) returns text[]
language sql immutable as $fn$
  select (string_to_array(name, '/'))[1 : greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)];
$fn$;

insert into public.farms (id, name, plan, status, billing_period) values
  ('40000000-0000-4000-8000-000000000001', '40 Farm', 'complete', 'active', 'monthly'),
  ('40000000-0000-4000-8000-000000000002', '40 Other', 'complete', 'active', 'monthly');
insert into auth.users (id, email) values
  ('40100000-0000-4000-8000-000000000001', '40.owner@example.test'),
  ('40100000-0000-4000-8000-000000000002', '40.stranger@example.test');
insert into public.users (id, farm_id, role, name, email, active) values
  ('40100000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'owner', '40 Owner', '40.owner@example.test', true),
  ('40100000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', 'owner', '40 Stranger', '40.stranger@example.test', true);

set role authenticated;
do $$
declare
  v_wa text := '40000000-0000-4000-8000-000000000001/whatsapp/40500000-0000-4000-8000-000000000001/abc123.jpg';
  v_id text := '40000000-0000-4000-8000-000000000001/40600000-0000-4000-8000-000000000001/photo.jpg';
begin
  perform public._40_login('40100000-0000-4000-8000-000000000001');
  if not app.storage_object_visible('fault-photos', v_wa) then
    raise exception '(a) the owner cannot see a photo sent on WhatsApp';
  end if;
  if not app.storage_object_visible('fault-photos', v_id) then
    raise exception '(a) the owner cannot see a photo filed under a fault';
  end if;
  if app.storage_object_visible('fault-photos', 'whatsapp/' || v_wa) then
    raise exception '(a) a path that does not start with a business was readable';
  end if;
  -- storage.objects has a second, RESTRICTIVE read rule; a file is readable only when BOTH pass
  -- (20261216090000: the cost gate refused every WhatsApp photo, the owner's included).
  if not app.storage_cost_visible('fault-photos', v_wa) then
    raise exception '(c) the cost gate refuses the owner a photo sent on WhatsApp';
  end if;
  if not app.storage_cost_visible('fault-voice', replace(v_wa, '.jpg', '.ogg')) then
    raise exception '(c) the cost gate refuses the owner a voice note sent on WhatsApp';
  end if;
  if not app.storage_cost_visible('fault-photos', v_id) then
    raise exception '(c) the cost gate refuses the owner a photo filed under a fault';
  end if;
  if app.storage_cost_visible('fault-photos', 'whatsapp/' || v_wa) then
    raise exception '(c) the cost gate passed a path that does not start with a business';
  end if;
  if app.storage_cost_visible('partner-docs', '40000000-0000-4000-8000-000000000001/whatsapp/x.pdf') then
    raise exception '(c) a partner document without a document id passed the cost gate';
  end if;
  perform public._40_login('40100000-0000-4000-8000-000000000002');
  if app.storage_object_visible('fault-photos', v_wa) then
    raise exception '(b) another business''s owner can see the photo';
  end if;
end $$;
reset role;

\echo 'whatsapp_photo_reads: PASS'
rollback;
