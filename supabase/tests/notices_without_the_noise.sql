\set ON_ERROR_STOP on
-- One event, one notice, and never one about your own tap (20261209110000).
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status) values
  ('f9000000-0000-4000-9000-000000000001', 'Quiet Farm', 'professional', 'active');
insert into public.workshops (id, name) values
  ('f9200000-0000-4000-9000-000000000001', 'Quiet Diesel');
insert into public.workshop_links (farm_id, workshop_id, status, see_all_vehicles) values
  ('f9000000-0000-4000-9000-000000000001', 'f9200000-0000-4000-9000-000000000001', 'active', true);
insert into auth.users (id, email) values
  ('f9100000-0000-4000-9000-000000000001', 'owner@quiet.test'),
  ('f9100000-0000-4000-9000-000000000002', 'manager@quiet.test'),
  ('f9100000-0000-4000-9000-000000000003', 'mech@quietdiesel.test');
insert into public.users (id, farm_id, workshop_id, role, name) values
  ('f9100000-0000-4000-9000-000000000001', 'f9000000-0000-4000-9000-000000000001', null, 'owner', 'Owner'),
  ('f9100000-0000-4000-9000-000000000002', 'f9000000-0000-4000-9000-000000000001', null, 'manager', 'Manager'),
  ('f9100000-0000-4000-9000-000000000003', null, 'f9200000-0000-4000-9000-000000000001', 'workshop', 'Mech');
insert into public.machines (id, farm_id, name, type, meter_type, status) values
  ('f9300000-0000-4000-9000-000000000001', 'f9000000-0000-4000-9000-000000000001', 'Tractor', 'tractor', 'hours', 'active');
insert into public.work_requests (id, farm_id, machine_id, workshop_id, title) values
  ('f9700000-0000-4000-9000-000000000001', 'f9000000-0000-4000-9000-000000000001', 'f9300000-0000-4000-9000-000000000001', 'f9200000-0000-4000-9000-000000000001', 'Clutch'),
  ('f9700000-0000-4000-9000-000000000002', 'f9000000-0000-4000-9000-000000000001', 'f9300000-0000-4000-9000-000000000001', 'f9200000-0000-4000-9000-000000000001', 'Brakes');

-- Notices about this fixture's work, per person and template.
create or replace function pg_temp.n(p_user uuid, p_template text, p_request uuid default null) returns bigint
language sql as $$
  select count(*) from public.notifications
   where user_id = p_user and template = p_template
     and farm_id = 'f9000000-0000-4000-9000-000000000001'
     and (p_request is null or payload->>'work_request_id' = p_request::text)
$$;

-- (a) The helper is not callable from the API.
do $t$
begin
  if has_function_privilege('authenticated', 'app.notify_farm_others(uuid, text, jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'app.notify_farm_others(uuid, text, jsonb)', 'EXECUTE') then
    raise exception 'notify_farm_others is callable from the API';
  end if;
end $t$;

-- (b) The partner sends a quote on the request: the owner and the manager hear ONCE, from the
-- quote itself, with the total the customer pays; not "status: quoted", not the ex-VAT amount.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"f9100000-0000-4000-9000-000000000003","role":"authenticated"}', true);
set local role authenticated;
insert into public.partner_documents (id, farm_id, machine_id, workshop_id, work_request_id,
  kind, source, status, number, upload_path, subtotal_cents, vat_rate_bps, created_by) values
  ('f9800000-0000-4000-9000-000000000001', 'f9000000-0000-4000-9000-000000000001', 'f9300000-0000-4000-9000-000000000001',
   'f9200000-0000-4000-9000-000000000001', 'f9700000-0000-4000-9000-000000000001',
   'quote', 'uploaded', 'sent', 'Q-QUIET-1', 'fixture/quote.pdf', 50000, 1500, auth.uid());
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
declare
  u uuid;
begin
  if (select status from public.work_requests where id = 'f9700000-0000-4000-9000-000000000001') <> 'quoted'
     or (select coalesce(quote_amount_cents, 0) from public.work_requests where id = 'f9700000-0000-4000-9000-000000000001') = 0 then
    raise exception 'setup: the sent quote did not move the request to quoted with an amount';
  end if;
  foreach u in array array['f9100000-0000-4000-9000-000000000001', 'f9100000-0000-4000-9000-000000000002']::uuid[] loop
    if (select count(*) from public.notifications where user_id = u and template = 'partner_quote_received'
          and payload->>'document_id' = 'f9800000-0000-4000-9000-000000000001') <> 1 then
      raise exception 'the quote notice did not reach %', u;
    end if;
    if pg_temp.n(u, 'work_request_quoted', 'f9700000-0000-4000-9000-000000000001') <> 0 then
      raise exception 'a second "quoted" notice, with the ex-VAT amount, went to %', u;
    end if;
    if pg_temp.n(u, 'work_request_status', 'f9700000-0000-4000-9000-000000000001') <> 0 then
      raise exception 'a third "status: quoted" notice went to %', u;
    end if;
  end loop;
end $t$;

-- (c) The owner accepts: the manager is told the work is accepted, the owner is not told
-- about their own tap.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"f9100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
update public.partner_documents set status = 'accepted', accepted_at = now()
 where id = 'f9800000-0000-4000-9000-000000000001';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if (select status from public.work_requests where id = 'f9700000-0000-4000-9000-000000000001') <> 'accepted' then
    raise exception 'setup: accepting the quote did not accept the work';
  end if;
  if pg_temp.n('f9100000-0000-4000-9000-000000000002', 'work_request_status', 'f9700000-0000-4000-9000-000000000001') <> 1 then
    raise exception 'the manager was not told the work was accepted';
  end if;
  if pg_temp.n('f9100000-0000-4000-9000-000000000001', 'work_request_status', 'f9700000-0000-4000-9000-000000000001') <> 0 then
    raise exception 'the owner was told about their own acceptance';
  end if;
end $t$;

-- (d) An amount typed straight onto a request, with no document behind it, is still told
-- (once, with that amount), and its "quoted" status is not told a second time.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"f9100000-0000-4000-9000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select public.update_work_request('f9700000-0000-4000-9000-000000000002', p_quote_cents => 30000);
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if pg_temp.n('f9100000-0000-4000-9000-000000000001', 'work_request_quoted', 'f9700000-0000-4000-9000-000000000002') <> 1 then
    raise exception 'a typed quote with no document behind it was not told';
  end if;
  if pg_temp.n('f9100000-0000-4000-9000-000000000001', 'work_request_status', 'f9700000-0000-4000-9000-000000000002') <> 0 then
    raise exception 'the typed quote was told twice (amount and status)';
  end if;
end $t$;

-- (e) A job you put yourself on tells nobody; one put on somebody else tells them.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"f9100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
insert into public.job_cards (id, farm_id, machine_id, type, mechanic_user_id) values
  ('f9400000-0000-4000-9000-000000000001', 'f9000000-0000-4000-9000-000000000001', 'f9300000-0000-4000-9000-000000000001', 'repair', 'f9100000-0000-4000-9000-000000000001'),
  ('f9400000-0000-4000-9000-000000000002', 'f9000000-0000-4000-9000-000000000001', 'f9300000-0000-4000-9000-000000000001', 'repair', 'f9100000-0000-4000-9000-000000000002');
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if exists (select 1 from public.notifications where template = 'job_assigned'
               and payload->>'job_card_id' = 'f9400000-0000-4000-9000-000000000001') then
    raise exception 'the owner was told about a job they put themselves on';
  end if;
  if (select count(*) from public.notifications where template = 'job_assigned'
        and user_id = 'f9100000-0000-4000-9000-000000000002'
        and payload->>'job_card_id' = 'f9400000-0000-4000-9000-000000000002') <> 1 then
    raise exception 'the manager was not told about a job put on them';
  end if;
end $t$;

-- (f) The same for a problem: taking it yourself is quiet, giving it to somebody else is not (20261231110000).
insert into public.faults (id, farm_id, machine_id, description, urgency, status) values
  ('f9600000-0000-4000-9000-000000000001', 'f9000000-0000-4000-9000-000000000001', 'f9300000-0000-4000-9000-000000000001', 'Leaks oil', 'limping', 'open'),
  ('f9600000-0000-4000-9000-000000000002', 'f9000000-0000-4000-9000-000000000001', 'f9300000-0000-4000-9000-000000000001', 'Will not start', 'stopped', 'open');
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"f9100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
update public.faults set status = 'in_progress', assigned_to = 'f9100000-0000-4000-9000-000000000001' where id = 'f9600000-0000-4000-9000-000000000001';
update public.faults set assigned_to = 'f9100000-0000-4000-9000-000000000002' where id = 'f9600000-0000-4000-9000-000000000002';
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);
do $t$
begin
  if (select assigned_to from public.faults where id = 'f9600000-0000-4000-9000-000000000001') is distinct from 'f9100000-0000-4000-9000-000000000001'::uuid then
    raise exception 'setup: the owner did not get the problem they took';
  end if;
  if exists (select 1 from public.notifications where template = 'fault_assigned' and payload->>'fault_id' = 'f9600000-0000-4000-9000-000000000001') then
    raise exception 'the owner was told about a problem they took themselves';
  end if;
  if (select count(*) from public.notifications where template = 'fault_assigned'
        and user_id = 'f9100000-0000-4000-9000-000000000002'
        and payload->>'fault_id' = 'f9600000-0000-4000-9000-000000000002') <> 1 then
    raise exception 'the manager was not told about a problem given to them';
  end if;
end $t$;

-- A warranty that ended is said once; one that ended long before the vehicle was added, never. A licence keeps asking.
insert into public.machines (id, farm_id, name, type, meter_type, status, warranty_expiry_date) values
  ('f9300000-0000-4000-9000-0000000000b1', 'f9000000-0000-4000-9000-000000000001', 'Ended lately', 'tractor', 'hours', 'active', current_date - 5),
  ('f9300000-0000-4000-9000-0000000000b2', 'f9000000-0000-4000-9000-000000000001', 'Ended years ago', 'tractor', 'hours', 'active', current_date - 1200);
insert into public.licences (farm_id, machine_id, type, expiry_date) values
  ('f9000000-0000-4000-9000-000000000001', 'f9300000-0000-4000-9000-0000000000b1', 'vehicle_licence', current_date - 5);
select app.enqueue_expiry_notifications();
update public.machines set warranty_notified_at = now() - interval '8 days' where id::text like 'f9300000-0000-4000-9000-0000000000b_';
update public.licences set last_notified_at = now() - interval '8 days' where machine_id = 'f9300000-0000-4000-9000-0000000000b1';
select app.enqueue_expiry_notifications();
do $t$
declare
  said bigint;
begin
  select count(*) into said from public.notifications where template = 'warranty_expired'
    and user_id = 'f9100000-0000-4000-9000-000000000001' and payload->>'machine_name' = 'Ended lately';
  if said <> 1 then raise exception 'an ended warranty was said % times, not once', said; end if;
  if exists (select 1 from public.notifications where template = 'warranty_expired' and payload->>'machine_name' = 'Ended years ago') then
    raise exception 'a warranty that ended years ago was announced';
  end if;
  select count(*) into said from public.notifications where template = 'licence_expired'
    and user_id = 'f9100000-0000-4000-9000-000000000001' and payload->>'machine_name' = 'Ended lately';
  if said <> 2 then raise exception 'an expired licence was said % times, not each week', said; end if;
end $t$;

rollback;
\echo 'notices_without_the_noise: PASS'
