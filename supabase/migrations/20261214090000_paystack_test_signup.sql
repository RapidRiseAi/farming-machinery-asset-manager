-- A test marker alone is never permission to take a simulated payment.
-- The only insertion path also creates the new pending subscription.
create table app.paystack_test_signups (
  farm_id uuid primary key references public.farms(id) on delete cascade,
  owner_id uuid unique not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
alter table app.paystack_test_signups enable row level security;
revoke all on app.paystack_test_signups from public, anon, authenticated, service_role;

-- Mark the business before any user, membership or billing record exists.
-- The existing account fence then derives the owner's test flag from the farm.
create function app.mark_paystack_test_signup() returns trigger
language plpgsql set search_path = '' as $$
begin
  if nullif(current_setting('app.paystack_test_signup',true),'') is not null
     and new.billing_email = current_setting('app.paystack_test_signup',true)
     and app.is_rr_admin() then
    new.is_test := true;
    new.billing_exempt := false;
  end if;
  return new;
end $$;
revoke all on function app.mark_paystack_test_signup() from public, anon, authenticated, service_role;
create trigger mark_paystack_test_signup before insert on public.farms
for each row execute function app.mark_paystack_test_signup();

create function app.start_paystack_test_signup(
  p_user uuid, p_email text, p_name text, p_business text, p_plan public.farm_plan,
  p_period public.billing_period, p_quota integer, p_equipment integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_sub uuid;
  v_farm uuid;
begin
  if app.is_rr_admin() is not true or auth.uid() is null then
    raise insufficient_privilege;
  end if;
  if p_email is null or p_email !~ '^qa-[a-f0-9]{32}@fleetwise[.]test$'
    or not exists (select 1 from auth.users where id=p_user and email=p_email and deleted_at is null)
    or exists (select 1 from public.users where id=p_user)
    or nullif(btrim(p_name),'') is null or nullif(btrim(p_business),'') is null then
    raise exception 'A new test owner is required';
  end if;
  perform set_config('app.paystack_test_signup',p_email,true);
  v_sub := app.create_pending_signup(p_user,p_email,p_name,'[TEST] '||btrim(p_business),
                                    p_plan,p_period,p_quota,null,p_equipment);
  perform set_config('app.paystack_test_signup','',true);
  select f.id into strict v_farm from public.billing_subscriptions s
    join public.farms f on f.id=s.farm_id
    join public.users u on u.farm_id=f.id
    where s.id=v_sub and s.status='pending' and f.is_test and not f.billing_exempt
      and u.id=p_user and u.is_test and u.role='owner';
  insert into app.paystack_test_signups(farm_id,owner_id,created_by)
    values (v_farm,p_user,auth.uid());
  return v_farm;
end $$;
revoke all on function app.start_paystack_test_signup(uuid,text,text,text,public.farm_plan,public.billing_period,integer,integer)
  from public,anon,service_role;
grant execute on function app.start_paystack_test_signup(uuid,text,text,text,public.farm_plan,public.billing_period,integer,integer)
  to authenticated;

create function public.start_paystack_test_signup(
  p_user uuid, p_email text, p_name text, p_business text, p_plan public.farm_plan,
  p_period public.billing_period, p_quota integer, p_equipment integer
) returns uuid language sql security invoker set search_path = '' as $$
  select app.start_paystack_test_signup(p_user,p_email,p_name,p_business,p_plan,p_period,p_quota,p_equipment);
$$;
revoke all on function public.start_paystack_test_signup(uuid,text,text,text,public.farm_plan,public.billing_period,integer,integer)
  from public,anon,service_role;
grant execute on function public.start_paystack_test_signup(uuid,text,text,text,public.farm_plan,public.billing_period,integer,integer)
  to authenticated;

-- Missing, inconsistent and old demo businesses are never routed to either key.
create function app.paystack_farm_mode(p_farm uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when f.is_test and t.farm_id is not null then 'test'
              when not f.is_test and t.farm_id is null then 'live' end
  from public.farms f left join app.paystack_test_signups t on t.farm_id=f.id where f.id=p_farm;
$$;
create function public.paystack_farm_mode(p_farm uuid) returns text
language sql stable security invoker set search_path = '' as $$
  select app.paystack_farm_mode(p_farm);
$$;
revoke all on function app.paystack_farm_mode(uuid),public.paystack_farm_mode(uuid) from public,anon,authenticated;
grant execute on function app.paystack_farm_mode(uuid),public.paystack_farm_mode(uuid) to service_role;

-- Refuse mismatched attempts before any checkout or renewal can be submitted.
-- This also prevents an older worker from charging an enrolled test business.
create function app.guard_paystack_attempt() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (left(new.attempt_ref,4)='FWT-') is distinct from
     (exists (select 1 from app.paystack_test_signups where farm_id=new.farm_id)) then
    raise exception 'Billing test environment mismatch' using errcode='check_violation';
  end if;
  return new;
end $$;
revoke all on function app.guard_paystack_attempt() from public,anon,authenticated,service_role;
create trigger guard_paystack_attempt before insert or update of farm_id,attempt_ref
on public.billing_payment_attempts for each row execute function app.guard_paystack_attempt();
