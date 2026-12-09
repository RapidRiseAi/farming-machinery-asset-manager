-- A job card made from a work request starts with the accepted quote's lines (20261209140000).
-- Prefix c7. Every check is scoped to this suite's own ids (CI runs all suites in one database).
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

create function public._c7_login(p_user uuid) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated')::text,false);
$$;
grant execute on function public._c7_login(uuid) to authenticated;

insert into public.farms(id,name,plan,status) values
 ('c7000000-0000-4000-8000-000000000001','Quote lines farm','professional','active');
insert into public.workshops(id,name) values
 ('c7200000-0000-4000-8000-000000000001','Quote lines contractor');
insert into public.workshop_links(farm_id,workshop_id,status,see_all_vehicles) values
 ('c7000000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','active',true);
insert into auth.users(id,email) values
 ('c7100000-0000-4000-8000-000000000001','c7.owner@example.test'),
 ('c7100000-0000-4000-8000-000000000002','c7.contractor@example.test');
insert into public.users(id,farm_id,role,name,workshop_id) values
 ('c7100000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001','owner','Quote lines owner',null),
 ('c7100000-0000-4000-8000-000000000002',null,'workshop','Quote lines mechanic','c7200000-0000-4000-8000-000000000001');
insert into public.machines(id,farm_id,name,type,meter_type,status) values
 ('c7300000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001','Quote lines tractor','tractor','hours','active');

-- Three requests, sent by the owner to the contractor.
set role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000001');
insert into public.work_requests(id,farm_id,machine_id,workshop_id,title) values
 ('c7700000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','Brakes and service'),
 ('c7700000-0000-4000-8000-000000000002','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','Quote declined'),
 ('c7700000-0000-4000-8000-000000000003','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','Owner converts');
reset role;
-- The sign-in above outlives `reset role`; without clearing it the guard would see the owner.
select set_config('request.jwt.claims', '', false);

-- Quotes (written as the superuser; the documents' own rules are not under test here).
insert into public.partner_documents(id,farm_id,machine_id,workshop_id,work_request_id,kind,status,source,number,vat_rate_bps,bill_to_name) values
 ('c7800000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','c7700000-0000-4000-8000-000000000001','quote','draft','built','C7Q-0001',1500,'Quote lines farm'),
 ('c7800000-0000-4000-8000-000000000002','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','c7700000-0000-4000-8000-000000000001','quote','draft','built','C7Q-0002',1500,'Quote lines farm'),
 ('c7800000-0000-4000-8000-000000000003','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','c7700000-0000-4000-8000-000000000001','quote','draft','built','C7Q-0003',1500,'Quote lines farm'),
 ('c7800000-0000-4000-8000-000000000004','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','c7700000-0000-4000-8000-000000000001','quote','draft','built','C7Q-0004',1500,'Quote lines farm'),
 ('c7800000-0000-4000-8000-000000000006','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','c7700000-0000-4000-8000-000000000002','quote','draft','built','C7Q-0005',1500,'Quote lines farm'),
 ('c7800000-0000-4000-8000-000000000007','c7000000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','c7700000-0000-4000-8000-000000000003','quote','draft','built','C7Q-0006',1500,'Quote lines farm');

insert into public.partner_document_lines(document_id,farm_id,sort_order,kind,part_no,description,qty,unit_price_cents,discount_cents) values
 -- 01: the accepted quote, deliberately inserted out of order.
 ('c7800000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001',3,'other',null,'C7 call-out',1,25000,0),
 ('c7800000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001',1,'part','BP-77','C7 brake pads, set',2,95000,0),
 ('c7800000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001',2,'labour',null,'C7 fitting',3,45000,0),
 ('c7800000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001',4,'part',' ','C7 discounted filter',1,50000,10000),
 ('c7800000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001',5,'part',null,'C7 oil by the litre',1.125,10000,0),
 ('c7800000-0000-4000-8000-000000000001','c7000000-0000-4000-8000-000000000001',6,'part',null,'C7 removed line',1,99900,0),
 -- 02 declined, 03 draft, 04 an older accepted quote. (Another contractor cannot quote on this
 -- request at all: app_document_work_request_guard.)
 ('c7800000-0000-4000-8000-000000000002','c7000000-0000-4000-8000-000000000001',1,'part',null,'C7 declined line',1,1000,0),
 ('c7800000-0000-4000-8000-000000000003','c7000000-0000-4000-8000-000000000001',1,'part',null,'C7 draft line',1,1000,0),
 ('c7800000-0000-4000-8000-000000000004','c7000000-0000-4000-8000-000000000001',1,'part',null,'C7 superseded line',1,1000,0),
 ('c7800000-0000-4000-8000-000000000006','c7000000-0000-4000-8000-000000000001',1,'part',null,'C7 only declined',1,1000,0),
 ('c7800000-0000-4000-8000-000000000007','c7000000-0000-4000-8000-000000000001',1,'labour',null,'C7 owner-converted labour',2.5,40000,0);
update public.partner_document_lines set deleted_at = now()
 where document_id = 'c7800000-0000-4000-8000-000000000001' and description = 'C7 removed line';

update public.partner_documents set status='accepted', sent_at = now() - interval '1 hour' where id = 'c7800000-0000-4000-8000-000000000001';
update public.partner_documents set status='declined', sent_at = now() where id in ('c7800000-0000-4000-8000-000000000002','c7800000-0000-4000-8000-000000000006');
update public.partner_documents set status='accepted', sent_at = now() - interval '2 days' where id = 'c7800000-0000-4000-8000-000000000004';
update public.partner_documents set status='accepted', sent_at = now() where id = 'c7800000-0000-4000-8000-000000000007';

set role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000001');
select public.update_work_request('c7700000-0000-4000-8000-000000000001',p_status=>'accepted');
select public.update_work_request('c7700000-0000-4000-8000-000000000002',p_status=>'accepted');
select public.update_work_request('c7700000-0000-4000-8000-000000000003',p_status=>'accepted');

-- (a) The contractor converts: the card starts with the accepted quote's lines, in order.
select public._c7_login('c7100000-0000-4000-8000-000000000002');
select public.convert_work_request_to_job_card('c7700000-0000-4000-8000-000000000001');
reset role;
do $$
declare v_card uuid; v_lines text; v_total bigint;
begin
  select job_card_id into v_card from public.work_requests where id = 'c7700000-0000-4000-8000-000000000001';
  if v_card is null then raise exception 'C7 FAIL: no job card was made'; end if;
  select string_agg(description, ' | ' order by created_at, id) into v_lines
    from public.job_card_lines where job_card_id = v_card and deleted_at is null;
  if v_lines is distinct from 'C7 brake pads, set | C7 fitting | C7 call-out | C7 discounted filter | C7 oil by the litre' then
    raise exception 'C7 FAIL: the card''s lines are not the accepted quote''s, in its order: %', v_lines;
  end if;
  if not exists (select 1 from public.job_card_lines where job_card_id = v_card and description = 'C7 brake pads, set'
      and kind = 'part' and part_no = 'BP-77' and qty = 2 and unit_cost_cents = 95000 and total_cents = 190000) then
    raise exception 'C7 FAIL: a part did not keep its quantity, price and part number';
  end if;
  if not exists (select 1 from public.job_card_lines where job_card_id = v_card and description = 'C7 fitting'
      and kind = 'labour' and hours = 3 and rate_cents = 45000 and qty is null and total_cents = 135000) then
    raise exception 'C7 FAIL: labour did not become hours at a rate';
  end if;
  if not exists (select 1 from public.job_card_lines where job_card_id = v_card and description = 'C7 call-out'
      and kind = 'other' and unit_cost_cents = 25000 and total_cents = 25000) then
    raise exception 'C7 FAIL: an other line did not become its flat amount';
  end if;
  if not exists (select 1 from public.job_card_lines where job_card_id = v_card and description = 'C7 discounted filter'
      and kind = 'part' and qty = 1 and unit_cost_cents = 40000 and total_cents = 40000 and part_no is null) then
    raise exception 'C7 FAIL: a discounted line did not keep its quoted total (or a blank part number was kept)';
  end if;
  if not exists (select 1 from public.job_card_lines where job_card_id = v_card and description = 'C7 oil by the litre'
      and kind = 'part' and qty = 1 and unit_cost_cents = 11250 and total_cents = 11250) then
    raise exception 'C7 FAIL: a quantity finer than the card keeps did not keep its quoted total';
  end if;
  select total_cents into v_total from public.job_cards where id = v_card;
  if v_total <> 401250 then raise exception 'C7 FAIL: the card totals % (the quote''s lines total 401250)', v_total; end if;
end $$;

-- (b) Asking again returns the same card and copies nothing twice.
set role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000002');
do $$
declare v_card uuid; v_again uuid;
begin
  select job_card_id into v_card from public.work_requests_visible where id = 'c7700000-0000-4000-8000-000000000001';
  v_again := public.convert_work_request_to_job_card('c7700000-0000-4000-8000-000000000001');
  if v_again is distinct from v_card then raise exception 'C7 FAIL: a second convert made another card'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.job_card_lines l join public.work_requests w on w.job_card_id = l.job_card_id
      where w.id = 'c7700000-0000-4000-8000-000000000001' and l.deleted_at is null) <> 5 then
    raise exception 'C7 FAIL: a second convert copied the lines again';
  end if;
end $$;

-- (c) Only a declined quote: the card starts empty, as before.
set role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000002');
select public.convert_work_request_to_job_card('c7700000-0000-4000-8000-000000000002');
reset role;
do $$ begin
  if exists (select 1 from public.job_card_lines l join public.work_requests w on w.job_card_id = l.job_card_id
      where w.id = 'c7700000-0000-4000-8000-000000000002') then
    raise exception 'C7 FAIL: a declined quote''s lines reached the card';
  end if;
end $$;

-- (d) The farm's owner converts: the card is made, and starts empty. The work on an outside card
-- is the contractor's to write (app_enforce_jobcard_line_lock), so the copy is the contractor's
-- convert only; the owner's convert must not fail on it.
set role authenticated;
select public._c7_login('c7100000-0000-4000-8000-000000000001');
select public.convert_work_request_to_job_card('c7700000-0000-4000-8000-000000000003');
reset role;
do $$ begin
  if not exists (select 1 from public.work_requests where id = 'c7700000-0000-4000-8000-000000000003' and job_card_id is not null) then
    raise exception 'C7 FAIL: the owner''s convert made no card';
  end if;
  if exists (select 1 from public.job_card_lines l join public.work_requests w on w.job_card_id = l.job_card_id
      where w.id = 'c7700000-0000-4000-8000-000000000003') then
    raise exception 'C7 FAIL: lines were written on the contractor''s card by the owner';
  end if;
end $$;

rollback;
\echo 'job_card_starts_with_quote_lines: PASS'
