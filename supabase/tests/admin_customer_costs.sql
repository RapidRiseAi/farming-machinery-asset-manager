-- Cost per customer (20261210110000). Prefix 3a. Every check is scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

create function public._3a_login(p_user uuid, p_aal text default 'aal1') returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','aal',p_aal)::text,false);
$$;
grant execute on function public._3a_login(uuid, text) to authenticated;

insert into public.farms(id,name,plan,status) values
 ('3a000000-0000-4000-8000-000000000001','Cost farm A','professional','active'),
 ('3a000000-0000-4000-8000-000000000002','Cost farm B','professional','active');
insert into auth.users(id,email) values
 ('3a100000-0000-4000-8000-000000000001','3a.owner.a@example.test'),
 ('3a100000-0000-4000-8000-000000000002','3a.owner.b@example.test'),
 ('3a100000-0000-4000-8000-000000000005','3a.admin@example.test');
insert into public.users(id,farm_id,role,name) values
 ('3a100000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001','owner','Owner A'),
 ('3a100000-0000-4000-8000-000000000002','3a000000-0000-4000-8000-000000000002','owner','Owner B'),
 ('3a100000-0000-4000-8000-000000000005',null,'rr_admin','Admin');

-- One settled call: a reservation, then its ledger row, at noon on the day given.
create function pg_temp.use_(p_farm uuid, p_user uuid, p_day date, p_usd numeric, p_fx numeric,
  p_billed numeric, p_credential text default 'platform') returns void language plpgsql as $$
declare v_res uuid; v_at timestamptz := (p_day + time '12:00')::timestamp at time zone 'Africa/Johannesburg';
begin
  insert into public.ai_reservations (farm_id, user_id, feature, credential, model, estimate_cents, month, settled_at, created_at)
  values (p_farm, p_user, 'ai_answer', p_credential, 'm', p_billed, app.ai_month(v_at), v_at, v_at) returning id into v_res;
  insert into public.ai_usage (farm_id, user_id, occurred_at, month, feature, provider, model, credential,
    measured, provider_cost_usd, usd_zar, margin_bps, outcome, reservation_id, billed_cents, created_at)
  values (p_farm, p_user, v_at, app.ai_month(v_at), 'ai_answer', 'ai_gateway', 'm', p_credential,
    'gateway', p_usd, p_fx, 3000, 'ok', v_res, p_billed, v_at);
end $$;

-- Farm A in November: $0.50 at R18 (R9,00) and $1.00 at R17.50 (R17,50) on our account, billed
-- R11,70 and R22,75; and $5.00 through its own OpenAI key, which costs us nothing.
select pg_temp.use_('3a000000-0000-4000-8000-000000000001', '3a100000-0000-4000-8000-000000000001', date '2026-11-05', 0.50, 18, 1170);
select pg_temp.use_('3a000000-0000-4000-8000-000000000001', '3a100000-0000-4000-8000-000000000001', date '2026-11-20', 1.00, 17.5, 2275);
select pg_temp.use_('3a000000-0000-4000-8000-000000000001', '3a100000-0000-4000-8000-000000000001', date '2026-11-21', 5.00, 18, 0, 'farm_openai');
-- Farm A in December, and farm B in November.
select pg_temp.use_('3a000000-0000-4000-8000-000000000001', '3a100000-0000-4000-8000-000000000001', date '2026-12-02', 2.00, 18, 4680);
select pg_temp.use_('3a000000-0000-4000-8000-000000000002', '3a100000-0000-4000-8000-000000000002', date '2026-11-10', 0.10, 18, 234);

set role authenticated;

-- (a) Rapid Rise (two-step) reads each customer's month at each call's own rate.
select public._3a_login('3a100000-0000-4000-8000-000000000005', 'aal2');
do $$ declare r record; begin
  select * into r from public.admin_customer_costs(date '2026-11-14') where farm_id = '3a000000-0000-4000-8000-000000000001';
  if r.cost_cents is distinct from 2650::bigint or r.billed_cents is distinct from 3445::bigint or r.calls <> 2 then
    raise exception '3A FAIL: farm A November reads cost %, billed %, calls % (2650, 3445, 2)', r.cost_cents, r.billed_cents, r.calls;
  end if;
  select * into r from public.admin_customer_costs(date '2026-11-01') where farm_id = '3a000000-0000-4000-8000-000000000002';
  if r.cost_cents is distinct from 180::bigint then raise exception '3A FAIL: farm B November cost % (180)', r.cost_cents; end if;
  select * into r from public.admin_customer_costs(date '2026-12-31') where farm_id = '3a000000-0000-4000-8000-000000000001';
  if r.cost_cents is distinct from 3600::bigint then raise exception '3A FAIL: farm A December cost % (3600)', r.cost_cents; end if;
end $$;

-- (b) Nobody else: not an owner (even about their own farm), not an admin without two-step.
do $$ declare ok boolean; v_who uuid; v_aal text; begin
  foreach v_who in array array['3a100000-0000-4000-8000-000000000001', '3a100000-0000-4000-8000-000000000005']::uuid[] loop
    v_aal := case when v_who = '3a100000-0000-4000-8000-000000000005' then 'aal1' else 'aal2' end;
    perform public._3a_login(v_who, v_aal);
    ok := false;
    begin perform * from public.admin_customer_costs(date '2026-11-01');
    exception when insufficient_privilege then ok := true; end;
    if not ok then raise exception '3A FAIL: % (%) read customer costs', v_who, v_aal; end if;
  end loop;
end $$;
reset role;

-- (c) Anon cannot call it at all.
set role anon;
do $$ declare ok boolean := false; begin
  begin perform * from public.admin_customer_costs(date '2026-11-01'); exception when others then ok := true; end;
  if not ok then raise exception '3A FAIL: anon read customer costs'; end if;
end $$;
reset role;

rollback;
\echo 'admin_customer_costs: PASS'
