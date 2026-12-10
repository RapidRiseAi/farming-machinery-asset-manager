-- Ideas and problems (20261209200000). Prefix cd. Every check is scoped to this suite's own ids.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

create function public._cd_login(p_user uuid, p_aal text default 'aal1') returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','aal',p_aal)::text,false);
$$;
grant execute on function public._cd_login(uuid, text) to authenticated;

insert into public.farms(id,name,plan,status) values
 ('cd000000-0000-4000-8000-000000000001','Ideas farm A','professional','active'),
 ('cd000000-0000-4000-8000-000000000002','Ideas farm B','professional','active');
insert into public.workshops(id,name) values ('cd200000-0000-4000-8000-000000000001','Ideas partner');
insert into auth.users(id,email) values
 ('cd100000-0000-4000-8000-000000000001','cd.owner.a@example.test'),
 ('cd100000-0000-4000-8000-000000000002','cd.manager.a@example.test'),
 ('cd100000-0000-4000-8000-000000000003','cd.owner.b@example.test'),
 ('cd100000-0000-4000-8000-000000000004','cd.partner@example.test'),
 ('cd100000-0000-4000-8000-000000000005','cd.admin@example.test');
insert into public.users(id,farm_id,role,name,workshop_id) values
 ('cd100000-0000-4000-8000-000000000001','cd000000-0000-4000-8000-000000000001','owner','Owner A',null),
 ('cd100000-0000-4000-8000-000000000002','cd000000-0000-4000-8000-000000000001','manager','Manager A',null),
 ('cd100000-0000-4000-8000-000000000003','cd000000-0000-4000-8000-000000000002','owner','Owner B',null),
 ('cd100000-0000-4000-8000-000000000004',null,'workshop','Partner','cd200000-0000-4000-8000-000000000001'),
 ('cd100000-0000-4000-8000-000000000005',null,'rr_admin','Admin',null);

set role authenticated;

-- (a) People send them; the business is decided by the database, not by what was posted.
select public._cd_login('cd100000-0000-4000-8000-000000000001');
select public.send_feedback('problem', 'CD fuel page is slow', 'It takes ten seconds', '/fuel', '2026-12-09');
-- Owner A names farm B, which is not theirs: filed under their own farm instead.
select public.send_feedback('feature', 'CD tyre pressure log', '', null, null, 'cd000000-0000-4000-8000-000000000002');
select public._cd_login('cd100000-0000-4000-8000-000000000004');
select public.send_feedback('improvement', 'CD partner idea', 'Bulk invoices');
do $$ begin
  if (select count(*) from public.feedback_items) <> 1 then
    raise exception 'CD FAIL: the partner sees % items (only its own: 1)', (select count(*) from public.feedback_items);
  end if;
  if (select workshop_id from public.feedback_items) is distinct from 'cd200000-0000-4000-8000-000000000001'::uuid
     or (select farm_id from public.feedback_items) is not null then
    raise exception 'CD FAIL: a partner''s idea is not filed under its business';
  end if;
end $$;

-- (b) Nobody reads another person's: not a colleague on the same farm, not another farm.
select public._cd_login('cd100000-0000-4000-8000-000000000002');
do $$ begin
  if exists (select 1 from public.feedback_items) then raise exception 'CD FAIL: a colleague read another person''s idea'; end if;
end $$;
select public._cd_login('cd100000-0000-4000-8000-000000000003');
do $$ begin
  if exists (select 1 from public.feedback_items) then raise exception 'CD FAIL: another farm read an idea'; end if;
end $$;
select public._cd_login('cd100000-0000-4000-8000-000000000001');
do $$ begin
  if (select count(*) from public.feedback_items) <> 2 then raise exception 'CD FAIL: the sender does not see their own two'; end if;
  if exists (select 1 from public.feedback_items where farm_id is distinct from 'cd000000-0000-4000-8000-000000000001'::uuid) then
    raise exception 'CD FAIL: an idea was filed under a farm the sender cannot reach';
  end if;
end $$;

-- (c) No one writes the table directly, and only Rapid Rise answers.
do $$ declare ok boolean := false; begin
  begin
    insert into public.feedback_items(user_id, kind, title) values ('cd100000-0000-4000-8000-000000000001', 'feature', 'CD direct');
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'CD FAIL: the table took a direct insert'; end if;
  ok := false;
  begin
    update public.feedback_items set status = 'built';
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'CD FAIL: the sender changed a status'; end if;
  ok := false;
  begin
    perform public.decide_feedback((select id from public.feedback_items limit 1), 'built', 'done');
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'CD FAIL: a farm owner answered an idea'; end if;
end $$;

-- (d) Rapid Rise (two-step) reads all three, answers one, and the sender is told.
select public._cd_login('cd100000-0000-4000-8000-000000000005', 'aal2');
do $$ declare v uuid; begin
  if (select count(*) from public.feedback_items where title like 'CD %') <> 3 then
    raise exception 'CD FAIL: Rapid Rise reads % items (3 sent)', (select count(*) from public.feedback_items where title like 'CD %');
  end if;
  select id into v from public.feedback_items where title = 'CD fuel page is slow';
  perform public.decide_feedback(v, 'planned', 'We are making it faster next week.');
  insert into public.feedback_assessments(feedback_id, assessment) values (v, 'CD worth it: small change, no new cost.');
  -- Saying the same thing twice tells them once.
  perform public.decide_feedback(v, 'planned', 'We are making it faster next week.');
end $$;
reset role;
do $$ begin
  if (select count(*) from public.notifications where template = 'idea_update'
       and user_id = 'cd100000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'CD FAIL: the sender was told % times (once)', (select count(*) from public.notifications where template = 'idea_update'
       and user_id = 'cd100000-0000-4000-8000-000000000001');
  end if;
  -- Rapid Rise heard of each of the three in the app.
  if (select count(*) from public.notifications where template = 'idea_new'
       and user_id = 'cd100000-0000-4000-8000-000000000005') <> 3 then
    raise exception 'CD FAIL: Rapid Rise was alerted % times for 3 ideas', (select count(*) from public.notifications
       where template = 'idea_new' and user_id = 'cd100000-0000-4000-8000-000000000005');
  end if;
end $$;
set role authenticated;

-- (e) The sender sees the answer, never the assessment.
select public._cd_login('cd100000-0000-4000-8000-000000000001');
do $$ begin
  if not exists (select 1 from public.feedback_items where title = 'CD fuel page is slow' and status = 'planned'
      and reply = 'We are making it faster next week.') then
    raise exception 'CD FAIL: the sender does not see the status and answer';
  end if;
  if exists (select 1 from public.feedback_assessments) then raise exception 'CD FAIL: the sender read Rapid Rise''s assessment'; end if;
end $$;

-- (f) Twenty a day per person.
do $$ declare i int; ok boolean := false; begin
  for i in 1..18 loop perform public.send_feedback('feature', 'CD many ' || i, ''); end loop;
  begin perform public.send_feedback('feature', 'CD one too many', '');
  exception when program_limit_exceeded then ok := true; end;
  if not ok then raise exception 'CD FAIL: a twenty-first idea in a day was taken'; end if;
end $$;
reset role;

-- (g) Anon reaches none of it.
set role anon;
do $$ declare ok boolean := false; begin
  begin perform public.send_feedback('feature', 'CD anon', ''); exception when others then ok := true; end;
  if not ok then raise exception 'CD FAIL: anon sent an idea'; end if;
  ok := false;
  begin perform count(*) from public.feedback_items; exception when others then ok := true; end;
  if not ok then raise exception 'CD FAIL: anon read ideas'; end if;
end $$;
reset role;

-- (h) A screenshot (20261210090000): only a file in the sender's own folder, filed with the idea.
do $$ begin
  -- One send_feedback, so a six-argument call (the build already live) has one candidate.
  if (select count(*) from pg_proc where proname = 'send_feedback' and pronamespace = 'public'::regnamespace) <> 1 then
    raise exception 'CD FAIL: send_feedback has an overload beside it';
  end if;
end $$;
set role authenticated;
select public._cd_login('cd100000-0000-4000-8000-000000000002');
select public.send_feedback('problem', 'CD with a picture', 'see it', '/fuel', null, null,
  'ideas/cd100000-0000-4000-8000-000000000002/0f0e0d0c-0b0a-4908-8706-050403020100.png');
do $$ declare ok boolean; v_path text; begin
  if (select screenshot_path from public.feedback_items where title = 'CD with a picture')
     is distinct from 'ideas/cd100000-0000-4000-8000-000000000002/0f0e0d0c-0b0a-4908-8706-050403020100.png' then
    raise exception 'CD FAIL: the screenshot was not filed with the idea';
  end if;
  -- Someone else's folder, a path that climbs out, a type that is not a picture, a bare name.
  foreach v_path in array array[
    'ideas/cd100000-0000-4000-8000-000000000003/0f0e0d0c-0b0a-4908-8706-050403020100.png',
    'ideas/cd100000-0000-4000-8000-000000000002/../cd100000-0000-4000-8000-000000000003/0f0e0d0c-0b0a-4908-8706-050403020100.png',
    'ideas/cd100000-0000-4000-8000-000000000002/0f0e0d0c-0b0a-4908-8706-050403020100.html',
    'partner-docs/cd100000-0000-4000-8000-000000000002/0f0e0d0c-0b0a-4908-8706-050403020100.png',
    'picture.png'
  ] loop
    ok := false;
    begin perform public.send_feedback('problem', 'CD stolen picture', '', null, null, null, v_path);
    exception when invalid_parameter_value then ok := true; end;
    if not ok then raise exception 'CD FAIL: send_feedback filed the screenshot path %', v_path; end if;
  end loop;
  if exists (select 1 from public.feedback_items where title = 'CD stolen picture') then
    raise exception 'CD FAIL: a refused screenshot left an idea behind';
  end if;
  -- No picture is still fine, and an empty one is no picture.
  perform public.send_feedback('feature', 'CD no picture', '', null, null, null, '');
  if (select screenshot_path from public.feedback_items where title = 'CD no picture') is not null then
    raise exception 'CD FAIL: an empty screenshot was stored as a path';
  end if;
end $$;
-- Another person never reads the path (the row is theirs alone).
select public._cd_login('cd100000-0000-4000-8000-000000000003');
do $$ begin
  if exists (select 1 from public.feedback_items where screenshot_path is not null) then
    raise exception 'CD FAIL: another farm read a screenshot path';
  end if;
end $$;
reset role;
-- The column refuses a bad path even from a writer that skips send_feedback.
do $$ declare ok boolean := false; begin
  begin
    update public.feedback_items set screenshot_path = 'ideas/x/y.png' where title = 'CD no picture';
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'CD FAIL: the column took a path of the wrong shape'; end if;
end $$;
-- The bucket is private, for pictures only (where storage exists).
do $$ declare ok boolean; begin
  -- Dynamic: PL/pgSQL plans a whole condition, so a missing storage schema (PGlite) must not be named in it.
  if to_regclass('storage.buckets') is not null then
    execute $q$select exists (select 1 from storage.buckets where id = 'feedback' and not public
                 and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'])$q$ into ok;
    if not ok then raise exception 'CD FAIL: the feedback bucket is missing, public, or takes more than pictures'; end if;
  end if;
end $$;

rollback;
\echo 'ideas_and_problems: PASS'
