-- What each customer cost Rapid Rise in a month, for cost and margin per customer on the admin
-- (10 December 2026).
--
-- The direct cost of a customer is what the providers charged Rapid Rise for that customer's AI
-- help, voice and paid messages: ai_usage.provider_cost_usd at the rate recorded with each call
-- (usd_zar), on Rapid Rise's own account (credential 'platform'). A business's own OpenAI key is
-- paid by that business and costs Rapid Rise nothing; 'internal' is Rapid Rise's own use. Those
-- two columns are withheld from every signed-in read (20261004100000), so the admin reads the
-- totals through this function, as /admin/ai reads its month through ai_admin_month. Hosting,
-- the database and email are shared by every customer and are not split here.

create or replace function public.admin_customer_costs(p_month date)
returns table (farm_id uuid, cost_cents bigint, billed_cents bigint, calls bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not app.is_rr_admin() then
    raise exception 'Platform admins only.' using errcode = '42501';
  end if;
  return query
    select u.farm_id,
           round(sum(u.provider_cost_usd * u.usd_zar) * 100)::bigint,
           round(sum(u.billed_cents))::bigint,
           count(*)::bigint
      from public.ai_usage u
     where u.month = date_trunc('month', p_month)::date
       and u.credential = 'platform'
     group by u.farm_id;
end $$;
revoke execute on function public.admin_customer_costs(date) from public, anon;
grant execute on function public.admin_customer_costs(date) to authenticated;
comment on function public.admin_customer_costs(date) is
  'Each customer''s direct provider cost to Rapid Rise in a month, in rand cents, and what it was billed for that use; Rapid Rise only (20261210110000).';
