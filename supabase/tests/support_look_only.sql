-- "View as this customer": a look-only support visit changes nothing (20261209250000). Prefix dd.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into public.farms(id,name,plan,status) values ('dd000000-0000-4000-8000-000000000001','DD farm','professional','active');
insert into auth.users(id,email) values
 ('dd100000-0000-4000-8000-000000000001','dd.owner@example.test'),
 ('dd100000-0000-4000-8000-000000000002','dd.admin@example.test');
insert into public.users(id,farm_id,role,name) values
 ('dd100000-0000-4000-8000-000000000001','dd000000-0000-4000-8000-000000000001','owner','DD Owner'),
 ('dd100000-0000-4000-8000-000000000002',null,'rr_admin','DD Admin');
insert into public.machines(id,farm_id,name,type,meter_type,status) values
 ('dd300000-0000-4000-8000-000000000001','dd000000-0000-4000-8000-000000000001','DD tractor','tractor','hours','active');

-- (a) Rapid Rise enters to look. It reads, and changes nothing.
select set_config('request.jwt.claims','{"sub":"dd100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
select public.support_visit_start('dd000000-0000-4000-8000-000000000001', 'DD checking a report', null, 'look');
do $$ declare ok boolean := false; begin
  if public.support_visit_mode('dd000000-0000-4000-8000-000000000001') is distinct from 'look' then
    raise exception 'DD FAIL: the visit does not read as look-only';
  end if;
  if not exists (select 1 from public.machines where id = 'dd300000-0000-4000-8000-000000000001') then
    raise exception 'DD FAIL: a look-only visit cannot read the farm';
  end if;
  update public.machines set name = 'DD changed while looking' where id = 'dd300000-0000-4000-8000-000000000001';
  begin
    insert into public.machines(farm_id,name,type,meter_type,status)
    values ('dd000000-0000-4000-8000-000000000001','DD added while looking','tractor','hours','active');
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'DD FAIL: a look-only visit added a machine'; end if;
end $$;
reset role;
do $$ begin
  if (select name from public.machines where id = 'dd300000-0000-4000-8000-000000000001') <> 'DD tractor' then
    raise exception 'DD FAIL: a look-only visit changed a machine';
  end if;
end $$;
-- The definer functions refuse too (app.require_open_farm runs as its owner, so call it so).
do $$ declare ok boolean := false; begin
  begin perform app.require_open_farm('dd000000-0000-4000-8000-000000000001', true);
  exception when insufficient_privilege then ok := sqlerrm = 'support-look-only'; end;
  if not ok then raise exception 'DD FAIL: a definer function would let a look-only visit write'; end if;
  -- Reading is still fine.
  perform app.require_open_farm('dd000000-0000-4000-8000-000000000001', false);
end $$;

-- (b) The owner is untouched by Rapid Rise's look.
select set_config('request.jwt.claims','{"sub":"dd100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
update public.machines set name = 'DD tractor (owner)' where id = 'dd300000-0000-4000-8000-000000000001';
reset role;
do $$ begin
  if (select name from public.machines where id = 'dd300000-0000-4000-8000-000000000001') <> 'DD tractor (owner)' then
    raise exception 'DD FAIL: the owner could not change their own machine during a look-only visit';
  end if;
end $$;

-- (c) Entering again to help lets Rapid Rise change things, attributed as before.
select set_config('request.jwt.claims','{"sub":"dd100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
select public.support_visit_start('dd000000-0000-4000-8000-000000000001', 'DD fixing their setup', null, 'help');
update public.machines set name = 'DD tractor (helped)' where id = 'dd300000-0000-4000-8000-000000000001';
reset role;
do $$ begin
  if (select name from public.machines where id = 'dd300000-0000-4000-8000-000000000001') <> 'DD tractor (helped)' then
    raise exception 'DD FAIL: a help visit could not change anything';
  end if;
  if (select count(*) from public.support_visits where farm_id = 'dd000000-0000-4000-8000-000000000001' and ended_at is null) <> 1 then
    raise exception 'DD FAIL: entering again did not end the look-only visit';
  end if;
end $$;

-- (d) A look-only visit left open longer than the support cookie lives stops binding.
update public.support_visits set ended_at = now() where farm_id = 'dd000000-0000-4000-8000-000000000001' and ended_at is null;
insert into public.support_visits(farm_id, admin_id, reason, mode, started_at)
values ('dd000000-0000-4000-8000-000000000001','dd100000-0000-4000-8000-000000000002','DD old look','look', now() - interval '2 hours');
select set_config('request.jwt.claims','{"sub":"dd100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
update public.machines set name = 'DD tractor (later)' where id = 'dd300000-0000-4000-8000-000000000001';
reset role;
do $$ begin
  if (select name from public.machines where id = 'dd300000-0000-4000-8000-000000000001') <> 'DD tractor (later)' then
    raise exception 'DD FAIL: a forgotten look-only visit still blocked the admin hours later';
  end if;
end $$;

-- (e) The owner's list says which visits looked and which helped; an older call still works.
select set_config('request.jwt.claims','{"sub":"dd100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
  -- A look left open two hours ago reads as ended an hour after it began.
  if (select ended_at - started_at from public.my_farm_support_visits('dd000000-0000-4000-8000-000000000001') where reason = 'DD old look')
     is distinct from interval '1 hour' then
    raise exception 'DD FAIL: a visit nobody ended does not read as ended after its hour';
  end if;
  -- Two looks and one help (visits in one transaction share a start time, so count, not order).
  if (select string_agg(mode, ',' order by mode) from public.my_farm_support_visits('dd000000-0000-4000-8000-000000000001'))
     is distinct from 'help,look,look' then
    raise exception 'DD FAIL: the owner''s list does not say look or help: %',
      (select string_agg(mode, ',' order by mode) from public.my_farm_support_visits('dd000000-0000-4000-8000-000000000001'));
  end if;
end $$;
reset role;
select set_config('request.jwt.claims','{"sub":"dd100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
select public.support_visit_start('dd000000-0000-4000-8000-000000000001', 'DD older build');
do $$ begin
  if public.support_visit_mode('dd000000-0000-4000-8000-000000000001') <> 'help' then
    raise exception 'DD FAIL: a call without a mode (an older build) did not keep today''s behaviour';
  end if;
end $$;
reset role;

rollback;
\echo 'support_look_only: PASS'
