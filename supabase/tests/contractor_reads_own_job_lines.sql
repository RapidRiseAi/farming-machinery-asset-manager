-- A contractor reads the lines of its own job cards, and nothing more (20261209160000).
-- Prefix c9. Every check is scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

create function public._c9_login(p_user uuid) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated')::text,false);
$$;
grant execute on function public._c9_login(uuid) to authenticated;

insert into public.farms(id,name,plan,status) values
 ('c9000000-0000-4000-8000-000000000001','Own lines farm','professional','active');
insert into public.workshops(id,name) values
 ('c9200000-0000-4000-8000-000000000001','Own lines contractor'),
 ('c9200000-0000-4000-8000-000000000002','Other contractor');
-- Both links are the default: the whole fleet may be seen, costs may not.
insert into public.workshop_links(farm_id,workshop_id,status,see_all_vehicles,see_costs) values
 ('c9000000-0000-4000-8000-000000000001','c9200000-0000-4000-8000-000000000001','active',true,false),
 ('c9000000-0000-4000-8000-000000000001','c9200000-0000-4000-8000-000000000002','active',true,false);
insert into auth.users(id,email) values
 ('c9100000-0000-4000-8000-000000000001','c9.owner@example.test'),
 ('c9100000-0000-4000-8000-000000000002','c9.contractor@example.test'),
 ('c9100000-0000-4000-8000-000000000003','c9.other@example.test');
insert into public.users(id,farm_id,role,name,workshop_id) values
 ('c9100000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000001','owner','Own lines owner',null),
 ('c9100000-0000-4000-8000-000000000002',null,'workshop','Own lines mechanic','c9200000-0000-4000-8000-000000000001'),
 ('c9100000-0000-4000-8000-000000000003',null,'workshop','Other mechanic','c9200000-0000-4000-8000-000000000002');
insert into public.machines(id,farm_id,name,type,meter_type,status) values
 ('c9300000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000001','Own lines tractor','tractor','hours','active');

-- The owner sends the contractor a request and accepts it; the contractor makes the card and
-- writes a line. The owner also keeps a job of the farm's own on the same tractor.
set role authenticated;
select public._c9_login('c9100000-0000-4000-8000-000000000001');
insert into public.work_requests(id,farm_id,machine_id,workshop_id,title) values
 ('c9700000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000001','c9300000-0000-4000-8000-000000000001','c9200000-0000-4000-8000-000000000001','Own lines job');
select public.update_work_request('c9700000-0000-4000-8000-000000000001',p_status=>'accepted');
insert into public.job_cards(id,farm_id,machine_id,type,status,date_in,reported_problem,work_mode) values
 ('c9400000-0000-4000-8000-000000000002','c9000000-0000-4000-8000-000000000001','c9300000-0000-4000-8000-000000000001','repair','open',current_date,'Farm''s own job','internal');
insert into public.job_card_lines(farm_id,job_card_id,kind,description,qty,unit_cost_cents) values
 ('c9000000-0000-4000-8000-000000000001','c9400000-0000-4000-8000-000000000002','part','C9 farm''s own part',1,77700);

select public._c9_login('c9100000-0000-4000-8000-000000000002');
select public.convert_work_request_to_job_card('c9700000-0000-4000-8000-000000000001');
do $$ declare v_card uuid; begin
  select job_card_id into v_card from public.work_requests_visible where id = 'c9700000-0000-4000-8000-000000000001';
  insert into public.job_card_lines(farm_id,job_card_id,kind,description,hours,rate_cents)
  values ('c9000000-0000-4000-8000-000000000001', v_card, 'labour', 'C9 contractor labour', 2, 50000);
end $$;

-- (a) The contractor reads its own card's line, and its amounts, with see_costs off.
do $$ declare v_card uuid; v_total bigint; v_rate bigint; v_card_total bigint; begin
  select job_card_id into v_card from public.work_requests_visible where id = 'c9700000-0000-4000-8000-000000000001';
  if not exists (select 1 from public.job_card_lines where job_card_id = v_card and description = 'C9 contractor labour') then
    raise exception 'C9 FAIL: the contractor cannot read the line it wrote on its own card';
  end if;
  select total_cents, rate_cents into v_total, v_rate from public.job_card_lines_visible
   where job_card_id = v_card and description = 'C9 contractor labour';
  if v_total is distinct from 100000 or v_rate is distinct from 50000 then
    raise exception 'C9 FAIL: the contractor''s own line shows % at % (expected 100000 at 50000)', v_total, v_rate;
  end if;
  select total_cents into v_card_total from public.job_cards_visible where id = v_card;
  if v_card_total is distinct from 100000 then
    raise exception 'C9 FAIL: the contractor''s own card total reads % (expected 100000)', v_card_total;
  end if;
end $$;

-- (b) It still reads nothing of the farm's own job, nor its total.
do $$ declare v_n int; v_total bigint; begin
  select count(*) into v_n from public.job_card_lines where job_card_id = 'c9400000-0000-4000-8000-000000000002';
  if v_n <> 0 then raise exception 'C9 FAIL: a contractor without see_costs read % line(s) of the farm''s own job', v_n; end if;
  select count(*) into v_n from public.job_card_lines_visible where job_card_id = 'c9400000-0000-4000-8000-000000000002';
  if v_n <> 0 then raise exception 'C9 FAIL: the lines view showed the farm''s own job to the contractor'; end if;
  select total_cents into v_total from public.job_cards_visible where id = 'c9400000-0000-4000-8000-000000000002';
  if v_total is not null then raise exception 'C9 FAIL: the contractor read the farm''s own job total (%)', v_total; end if;
end $$;

-- (c) Another contractor on the same farm and tractor reads nothing of the first one's card.
select public._c9_login('c9100000-0000-4000-8000-000000000003');
do $$ declare v_card uuid; v_n int; v_total bigint; begin
  select job_card_id into v_card from public.work_requests where id = 'c9700000-0000-4000-8000-000000000001';
  select count(*) into v_n from public.job_card_lines where job_card_id = v_card;
  if v_n <> 0 then raise exception 'C9 FAIL: another contractor read % line(s) of a card that is not theirs', v_n; end if;
  select count(*) into v_n from public.job_card_lines_visible where job_card_id = v_card;
  if v_n <> 0 then raise exception 'C9 FAIL: the lines view showed another contractor''s card'; end if;
  select total_cents into v_total from public.job_cards_visible where id = v_card;
  if v_total is not null then raise exception 'C9 FAIL: another contractor read the card total (%)', v_total; end if;
end $$;
reset role;

-- (d) Once the farm grants that other contractor see_costs, it reads lines as before (0400).
update public.workshop_links set see_costs = true
 where farm_id = 'c9000000-0000-4000-8000-000000000001' and workshop_id = 'c9200000-0000-4000-8000-000000000002';
set role authenticated;
select public._c9_login('c9100000-0000-4000-8000-000000000003');
do $$ begin
  if not exists (select 1 from public.job_card_lines where job_card_id = 'c9400000-0000-4000-8000-000000000002') then
    raise exception 'C9 FAIL: see_costs no longer opens the farm''s job lines to a contractor';
  end if;
end $$;

-- (e) The owner reads every line, as before.
select public._c9_login('c9100000-0000-4000-8000-000000000001');
do $$ begin
  if (select count(*) from public.job_card_lines l
       where l.farm_id = 'c9000000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'C9 FAIL: the owner no longer reads every line of the farm';
  end if;
end $$;
reset role;

-- (f) Anon cannot call the new check.
set role anon;
do $$ declare ok boolean := false; begin
  begin perform app.own_job_card('c9400000-0000-4000-8000-000000000002'); exception when others then ok := true; end;
  if not ok then raise exception 'C9 FAIL: anon executed app.own_job_card'; end if;
end $$;
reset role;

rollback;
\echo 'contractor_reads_own_job_lines: PASS'
