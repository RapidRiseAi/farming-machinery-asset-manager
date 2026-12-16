-- The owner decides how long WhatsApp may answer: any length or no end for themselves (at their own
-- risk), and the longest their team may have (20261216150000). Prefix 5ac. Scoped to this suite's ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;
select set_config('request.jwt.claims','',true);

create function pg_temp.login(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.raises(p_sql text, p_like text) returns boolean language plpgsql as $$
begin execute p_sql; return false; exception when others then return sqlerrm like p_like; end $$;
grant execute on function pg_temp.login(uuid) to authenticated;
grant execute on function pg_temp.raises(text, text) to authenticated;

insert into public.farms(id,name,plan,status) values
 ('5ac00000-0000-4000-8000-000000000001','Limits farm','complete','active');
insert into auth.users(id,email) values
 ('5ac10000-0000-4000-8000-000000000001','5ac.owner@example.test'),
 ('5ac10000-0000-4000-8000-000000000002','5ac.driver@example.test'),
 ('5ac10000-0000-4000-8000-000000000003','5ac.manager@example.test');
insert into public.users(id,farm_id,role,name,email,active) values
 ('5ac10000-0000-4000-8000-000000000001','5ac00000-0000-4000-8000-000000000001','owner','5ac owner','5ac.owner@example.test',true),
 ('5ac10000-0000-4000-8000-000000000002','5ac00000-0000-4000-8000-000000000001','operator','5ac driver','5ac.driver@example.test',true),
 ('5ac10000-0000-4000-8000-000000000003','5ac00000-0000-4000-8000-000000000001','manager','5ac manager','5ac.manager@example.test',true);

create function pg_temp.link(p_user uuid, p_phone text, p_hash text, p_hours integer, p_accept boolean) returns void language plpgsql as $$
declare c uuid;
begin
  perform pg_temp.login(p_user);
  execute 'set local role authenticated';
  c := public.whatsapp_begin_link('5ac00000-0000-4000-8000-000000000001', p_phone, p_hash, true, true);
  execute 'reset role';
  perform public.whatsapp_verify_link(p_hash, p_phone);
  execute 'set local role authenticated';
  perform public.whatsapp_finish_link(c, p_hours, p_accept);
  execute 'reset role';
end $$;
create function pg_temp.hours(p_user uuid) returns integer language sql as $$
  select assistant_hours from public.whatsapp_links where user_id = p_user and revoked_at is null $$;

-- (a) No end is never chosen by accident: without accepting the risk it is refused.
do $$ begin
  if not pg_temp.raises($q$select pg_temp.link('5ac10000-0000-4000-8000-000000000001','27825551001',repeat('1',64),0,false)$q$, '%whatsapp-risk-not-accepted%') then
    raise exception 'OWNER LIMITS FAIL: no end was allowed without accepting the risk';
  end if;
end $$;
reset role;

-- (b) The owner may have no end, accepting the risk; the moment is kept.
select pg_temp.link('5ac10000-0000-4000-8000-000000000001','27825551001',repeat('2',64),0,true);
do $$ begin
  if (select assistant_hours = 0 and assistant_until > now() + interval '100 years' and risk_accepted_at is not null
        from public.whatsapp_links where user_id = '5ac10000-0000-4000-8000-000000000001' and revoked_at is null) is not true then
    raise exception 'OWNER LIMITS FAIL: the owner could not keep WhatsApp answering with no end';
  end if;
end $$;

-- (c) A driver asking for no end or for a year gets the business's limit (a month by default), and
-- a custom 36 hours is kept as asked.
select pg_temp.link('5ac10000-0000-4000-8000-000000000002','27825551002',repeat('3',64),0,true);
do $$ begin
  if pg_temp.hours('5ac10000-0000-4000-8000-000000000002') <> 720 then
    raise exception 'OWNER LIMITS FAIL: a driver got past the default limit of a month';
  end if;
end $$;
select pg_temp.login('5ac10000-0000-4000-8000-000000000002');
set local role authenticated;
select public.whatsapp_manage_link('authorize', 36);
reset role;
do $$ begin
  if pg_temp.hours('5ac10000-0000-4000-8000-000000000002') <> 36 then
    raise exception 'OWNER LIMITS FAIL: a custom length within the limit was not kept';
  end if;
end $$;

-- (d) Only the owner sets the team's limit; a manager and a driver are refused.
select pg_temp.login('5ac10000-0000-4000-8000-000000000003');
set local role authenticated;
do $$ begin
  if not pg_temp.raises($q$select public.set_whatsapp_staff_limit('5ac00000-0000-4000-8000-000000000001', 0, true)$q$, '%forbidden%') then
    raise exception 'OWNER LIMITS FAIL: a manager set the team''s WhatsApp limit';
  end if;
end $$;
reset role;

-- (e) The owner lowers the limit to 12 hours: the driver's current window is cut at once, and the
-- owner's own no-end window is untouched.
select pg_temp.login('5ac10000-0000-4000-8000-000000000001');
set local role authenticated;
select public.set_whatsapp_staff_limit('5ac00000-0000-4000-8000-000000000001', 12);
reset role;
do $$ begin
  if (select assistant_until <= now() + interval '12 hours' and assistant_hours = 12
        from public.whatsapp_links where user_id = '5ac10000-0000-4000-8000-000000000002' and revoked_at is null) is not true then
    raise exception 'OWNER LIMITS FAIL: lowering the limit did not shorten the driver''s window';
  end if;
  if pg_temp.hours('5ac10000-0000-4000-8000-000000000001') <> 0 then
    raise exception 'OWNER LIMITS FAIL: lowering the team''s limit touched the owner''s own window';
  end if;
  if not exists (select 1 from public.audit_log where entity = 'whatsapp_staff_limit' and entity_id = '5ac00000-0000-4000-8000-000000000001') then
    raise exception 'OWNER LIMITS FAIL: the limit change is not in the audit log';
  end if;
end $$;

-- (f) No limit for the team needs the owner to accept the risk for the business, kept with who.
select pg_temp.login('5ac10000-0000-4000-8000-000000000001');
set local role authenticated;
do $$ begin
  if not pg_temp.raises($q$select public.set_whatsapp_staff_limit('5ac00000-0000-4000-8000-000000000001', 0)$q$, '%whatsapp-risk-not-accepted%') then
    raise exception 'OWNER LIMITS FAIL: no limit for the team without accepting the risk';
  end if;
end $$;
select public.set_whatsapp_staff_limit('5ac00000-0000-4000-8000-000000000001', 0, true);
reset role;
do $$ begin
  if (select whatsapp_staff_max_hours = 0 and whatsapp_staff_risk_by = '5ac10000-0000-4000-8000-000000000001'
        from public.farms where id = '5ac00000-0000-4000-8000-000000000001') is not true then
    raise exception 'OWNER LIMITS FAIL: the business''s accepted risk is not kept with who accepted it';
  end if;
end $$;
-- Then the driver may choose no end, accepting it personally.
select pg_temp.login('5ac10000-0000-4000-8000-000000000002');
set local role authenticated;
select public.whatsapp_manage_link('authorize', 0, true);
do $$ begin
  if (public.whatsapp_policy('5ac00000-0000-4000-8000-000000000001')->>'staffMaxHours')::int <> 0
     or (public.whatsapp_policy('5ac00000-0000-4000-8000-000000000001')->>'isOwner')::boolean then
    raise exception 'OWNER LIMITS FAIL: the policy the page reads is wrong for the driver';
  end if;
end $$;
reset role;
do $$ begin
  if pg_temp.hours('5ac10000-0000-4000-8000-000000000002') <> 0 then
    raise exception 'OWNER LIMITS FAIL: with no team limit the driver could not choose no end';
  end if;
end $$;

-- (g) A business cannot hold "no limit" without the accepted risk, even written directly.
do $$ begin
  if not pg_temp.raises($q$update public.farms set whatsapp_staff_risk_at = null where id = '5ac00000-0000-4000-8000-000000000001'$q$, '%farms_whatsapp_staff_risk_ck%') then
    raise exception 'OWNER LIMITS FAIL: no limit stood without an accepted risk';
  end if;
end $$;

\echo 'whatsapp_owner_limits: PASS'
rollback;
