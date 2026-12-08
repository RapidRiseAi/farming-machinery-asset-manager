\set ON_ERROR_STOP on
-- Approved FLEETWISE partners are suggested to every business (20261208190000): approval
-- lists the business, losing approval, turning test or being deleted takes it off, its own
-- changes reach the list field by field, and a test workshop is never listed.
begin;
select pg_catalog.set_config('request.jwt.claims', '', false);

insert into public.farms (id, name, plan, status, billing_period) values
  ('d9000000-0000-4000-9000-000000000001', 'Suggest farm', 'complete', 'active', 'monthly');
insert into auth.users (id, email) values ('d9100000-0000-4000-9000-000000000001', 'owner@suggest.test');
insert into public.users (id, farm_id, role, name, email, active) values
  ('d9100000-0000-4000-9000-000000000001', 'd9000000-0000-4000-9000-000000000001', 'owner', 'Owner', 'owner@suggest.test', true);
insert into public.workshops (id, name, trading_name, kind, phone, whatsapp, email, area) values
  ('d9200000-0000-4000-9000-000000000001', 'Karoo Diesel (Pty) Ltd', 'Karoo Diesel', 'mechanic', '0231234567', '0821234567', 'shop@karoo.test', 'Beaufort West'),
  ('d9200000-0000-4000-9000-000000000002', 'Not Approved Yet', null, 'auto_electrician', '0230000000', null, null, 'Laingsburg');
insert into public.workshops (id, name, kind, is_test) values
  ('d9200000-0000-4000-9000-000000000003', 'Test Workshop', 'mechanic', true);

-- (a) The trigger function is not callable from the API, and nothing is listed unapproved.
do $t$
begin
  if has_function_privilege('authenticated', 'app.workshop_partner_suggestion()', 'EXECUTE')
     or has_function_privilege('anon', 'app.workshop_partner_suggestion()', 'EXECUTE') then
    raise exception 'the suggestion trigger function is callable from the API';
  end if;
  if exists (select 1 from public.partners where workshop_id in
               ('d9200000-0000-4000-9000-000000000001', 'd9200000-0000-4000-9000-000000000002')) then
    raise exception 'a business was suggested before it was approved';
  end if;
end $t$;

-- (b) Approval lists the business, under its trading name, with its workshop; a test
-- workshop that is approved is not listed, nor is one that is not approved.
update public.workshops set partner_approved_at = now() where id = 'd9200000-0000-4000-9000-000000000001';
update public.workshops set partner_approved_at = now() where id = 'd9200000-0000-4000-9000-000000000003';
do $t$
declare p record;
begin
  select * into p from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001';
  if not found then raise exception 'an approved partner was not suggested'; end if;
  if p.farm_id is not null or not p.is_suggested or p.name <> 'Karoo Diesel' or p.kind <> 'mechanic'
     or p.phone <> '0231234567' or p.whatsapp <> '0821234567' or p.email <> 'shop@karoo.test'
     or p.area <> 'Beaufort West' or p.deleted_at is not null then
    raise exception 'the suggestion is not the business: %', row_to_json(p);
  end if;
  if exists (select 1 from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000003') then
    raise exception 'a test workshop was suggested to every business';
  end if;
  if exists (select 1 from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000002') then
    raise exception 'a business that is not approved was suggested';
  end if;
end $t$;

-- (c) Every business sees it.
select pg_catalog.set_config('request.jwt.claims',
  '{"sub":"d9100000-0000-4000-9000-000000000001","role":"authenticated"}', true);
set local role authenticated;
do $t$
begin
  if not exists (select 1 from public.partners where farm_id is null and workshop_id = 'd9200000-0000-4000-9000-000000000001') then
    raise exception 'a business cannot see the suggested partner';
  end if;
end $t$;
reset role;
select pg_catalog.set_config('request.jwt.claims', '', true);

-- (d) Withdrawal takes it off; approving again brings the same row back, not a second one,
-- with the business's details as they are now (an address it removed stays removed).
update public.workshops set partner_approved_at = null where id = 'd9200000-0000-4000-9000-000000000001';
do $t$
begin
  if exists (select 1 from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001' and deleted_at is null) then
    raise exception 'a withdrawn partner is still suggested';
  end if;
end $t$;
update public.workshops set phone = '0239999999', email = null where id = 'd9200000-0000-4000-9000-000000000001';
do $t$
begin
  if (select phone from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001') <> '0231234567' then
    raise exception 'a change to a business that is not listed rewrote its old suggestion';
  end if;
end $t$;
update public.workshops set partner_approved_at = now() where id = 'd9200000-0000-4000-9000-000000000001';
do $t$
begin
  if (select count(*) from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001') <> 1 then
    raise exception 'approving again made a second suggestion';
  end if;
  if not exists (select 1 from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001'
                  and deleted_at is null and phone = '0239999999' and email is null) then
    raise exception 'approving again did not bring the suggestion back with the current details';
  end if;
end $t$;

-- (e) While listed, the business's own changes reach the list field by field; what Rapid
-- Rise reworded stays until the business changes that same field.
update public.partners set name = 'Karoo Diesel, Beaufort West', area = 'Central Karoo'
 where workshop_id = 'd9200000-0000-4000-9000-000000000001';
update public.workshops set whatsapp = '0827777777' where id = 'd9200000-0000-4000-9000-000000000001';
do $t$
declare p record;
begin
  select * into p from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001';
  if p.whatsapp <> '0827777777' then raise exception 'a new WhatsApp number did not reach the list'; end if;
  if p.name <> 'Karoo Diesel, Beaufort West' or p.area <> 'Central Karoo' then
    raise exception 'a change to one field rewrote Rapid Rise''s wording of others: %', row_to_json(p);
  end if;
end $t$;
update public.workshops set trading_name = 'Karoo Diesel and Tyres' where id = 'd9200000-0000-4000-9000-000000000001';
do $t$
begin
  if (select name from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001') <> 'Karoo Diesel and Tyres' then
    raise exception 'the business''s new trading name did not reach the list';
  end if;
  if (select area from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001') <> 'Central Karoo' then
    raise exception 'a new name rewrote Rapid Rise''s area';
  end if;
end $t$;

-- (f) Turning into a test account takes it off; turning real again brings it back.
update public.workshops set is_test = true where id = 'd9200000-0000-4000-9000-000000000001';
do $t$
begin
  if exists (select 1 from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001' and deleted_at is null) then
    raise exception 'a business marked test is still suggested to every real business';
  end if;
end $t$;
update public.workshops set is_test = false where id = 'd9200000-0000-4000-9000-000000000001';
do $t$
begin
  if not exists (select 1 from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001' and deleted_at is null) then
    raise exception 'a business marked real again was not suggested again';
  end if;
end $t$;

-- (g) A deleted business is taken off.
update public.workshops set deleted_at = now() where id = 'd9200000-0000-4000-9000-000000000001';
do $t$
begin
  if exists (select 1 from public.partners where workshop_id = 'd9200000-0000-4000-9000-000000000001' and deleted_at is null) then
    raise exception 'a deleted business is still suggested';
  end if;
end $t$;

-- (h) Only one suggestion per business, whoever writes it.
do $t$
begin
  begin
    insert into public.partners (farm_id, is_suggested, workshop_id, name, kind)
    values (null, true, 'd9200000-0000-4000-9000-000000000001', 'Second copy', 'mechanic');
    raise exception 'a second suggestion for the same business was accepted';
  exception when unique_violation then null;
  end;
end $t$;

rollback;
\echo 'suggested_partners: PASS'
