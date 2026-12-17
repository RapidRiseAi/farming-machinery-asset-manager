-- Done-For-You (managed fleet support) is quoted from R100 a space a month (17 Dec 2026, the founder: "on the
-- website say quoted from 100 per main asset"). Was R170 (20261120100000). The R2,500 a customer a month
-- minimum is unchanged. The floor still applies to a main asset space and to support equipment alike (both
-- are people's work in a managed agreement), and an annual price is still twelve months of it.
-- Agreements already offered or accepted keep their own explicit prices; only new offers meet the new floor.

create or replace function app.dfy_space_floor_cents(p_period public.billing_period) returns bigint
language sql immutable set search_path = public, pg_temp as $$
  select case when p_period = 'annual' then 12 * 10000 else 10000 end::bigint;
$$;
revoke all on function app.dfy_space_floor_cents(public.billing_period) from public, anon, authenticated, service_role;
comment on function app.dfy_space_floor_cents(public.billing_period) is
  '20261217110000: Done-For-You is quoted from R100 a space a month (twelve times that for a year).';
