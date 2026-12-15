\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
('71000000-0000-4000-8000-000000000001','qa-admin@example.test'),
('71000000-0000-4000-8000-000000000002','qa-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@fleetwise.test'),
('71000000-0000-4000-8000-000000000003','qa-owner@example.test');
insert into public.farms(id,name,plan,status,is_test) values
('72000000-0000-4000-8000-000000000001','Real','professional','active',false),
('72000000-0000-4000-8000-000000000002','Demo','professional','active',true);
insert into public.users(id,farm_id,role,name) values
('71000000-0000-4000-8000-000000000001',null,'rr_admin','Verified'),
('71000000-0000-4000-8000-000000000003','72000000-0000-4000-8000-000000000001','owner','Real');

create function public._sandbox_signup() returns uuid language sql as $$
  select public.start_paystack_test_signup('71000000-0000-4000-8000-000000000002',
    'qa-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@fleetwise.test','Test owner','Fleet','professional','monthly',5,0);
$$;
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims','{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}',true);
  begin perform public._sandbox_signup(); raise exception 'AAL1 succeeded'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"sub":"71000000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal2"}',true);
  begin perform public._sandbox_signup(); raise exception 'owner succeeded'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',true);
  perform set_config('test.new_farm',public._sandbox_signup()::text,true);
  begin perform public.paystack_farm_mode(current_setting('test.new_farm')::uuid); raise exception 'mode leaked'; exception when insufficient_privilege then null; end;
  begin delete from app.paystack_test_signups; raise exception 'removed enrolment'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
declare f uuid := current_setting('test.new_farm')::uuid;
begin
  if not exists(select 1 from public.billing_invoices where farm_id=f and status='open' and total_incl_cents > 0)
     or not exists(select 1 from public.users where farm_id=f and is_test and role='owner')
     or not exists(select 1 from app.paystack_test_signups where farm_id=f and created_by=auth.uid())
  then raise exception 'test signup incomplete'; end if;
end $$;
do $$
declare
  f uuid := current_setting('test.new_farm')::uuid;
  invoice uuid;
  amount bigint;
  attempt uuid;
begin
  select id,total_incl_cents into strict invoice,amount from public.billing_invoices where farm_id=f;
  begin
    perform app.claim_billing_charge(invoice,'FWB-BLOCKED','initial_checkout',amount);
    raise exception 'ordinary attempt on test farm';
  exception when check_violation then null;
  end;
  attempt := app.claim_billing_charge(invoice,'FWT-ADMIN-TEST','initial_checkout',amount);
  if attempt is null then raise exception 'no checkout'; end if;
  perform app.settle_billing_attempt(attempt,'succeeded',458851,'FWT-ADMIN-TEST','Approved',null,amount,'card',true);
  if not exists(select 1 from public.billing_subscriptions where farm_id=f and status='active')
    or not exists(select 1 from public.farms where id=f and is_test)
    or exists(select 1 from public.billing_payments where farm_id<>f and provider_reference='FWT-ADMIN-TEST') then
    raise exception 'test activation failed';
  end if;
end $$;
set local role service_role;
do $$
begin
  if public.paystack_farm_mode(current_setting('test.new_farm')::uuid) is distinct from 'test'
    or public.paystack_farm_mode('72000000-0000-4000-8000-000000000001') is distinct from 'live'
    or public.paystack_farm_mode('72000000-0000-4000-8000-000000000002') is not null
    or public.paystack_farm_mode(gen_random_uuid()) is not null then raise exception 'routing incorrect'; end if;
end $$;
rollback;
