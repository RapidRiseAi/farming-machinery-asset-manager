-- The admin's security view (20261209240000). Prefix d3.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

-- Supabase keeps second factors here; the local auth shim does not, so stand one in.
create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, factor_type text, status text not null);

insert into auth.users(id,email,last_sign_in_at) values
 ('d3100000-0000-4000-8000-000000000001','d3.admin@example.test', now() - interval '1 hour'),
 ('d3100000-0000-4000-8000-000000000002','d3.admin.nofactor@example.test', null),
 ('d3100000-0000-4000-8000-000000000003','d3.owner@example.test', now());
insert into public.farms(id,name,plan,status) values ('d3000000-0000-4000-8000-000000000001','D3 farm','professional','active');
insert into public.users(id,farm_id,role,name) values
 ('d3100000-0000-4000-8000-000000000001',null,'rr_admin','D3 Admin'),
 ('d3100000-0000-4000-8000-000000000002',null,'rr_admin','D3 Admin without a factor'),
 ('d3100000-0000-4000-8000-000000000003','d3000000-0000-4000-8000-000000000001','owner','D3 Owner');
insert into auth.mfa_factors(user_id, factor_type, status) values
 ('d3100000-0000-4000-8000-000000000001','totp','verified'),
 ('d3100000-0000-4000-8000-000000000002','totp','unverified');

select set_config('request.jwt.claims','{"sub":"d3100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $$ declare r record; begin
  select * into r from public.admin_security_people() where user_id = 'd3100000-0000-4000-8000-000000000001';
  if not found or not r.two_step or r.last_sign_in is null or r.email <> 'd3.admin@example.test' then
    raise exception 'D3 FAIL: the admin with a factor reads wrong: %', row_to_json(r);
  end if;
  select * into r from public.admin_security_people() where user_id = 'd3100000-0000-4000-8000-000000000002';
  if not found or r.two_step then raise exception 'D3 FAIL: an unverified factor counted as two-step'; end if;
  if exists (select 1 from public.admin_security_people() where user_id = 'd3100000-0000-4000-8000-000000000003') then
    raise exception 'D3 FAIL: a farm owner was listed as a Rapid Rise account';
  end if;
end $$;
reset role;

select set_config('request.jwt.claims','{"sub":"d3100000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin perform * from public.admin_security_people(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'D3 FAIL: a farm owner read who holds Rapid Rise''s keys'; end if;
end $$;
reset role;

rollback;
\echo 'admin_security_view: PASS'
