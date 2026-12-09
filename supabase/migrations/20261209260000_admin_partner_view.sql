-- "View as this partner": Rapid Rise opening a partner business's records is recorded
-- (9 December 2026).
--
-- The founder asked for "view as customer". Farms have support mode (20261028100700, look-only
-- since 20261209250000); a partner business has no support mode, so Rapid Rise views one through
-- /admin/partners/[id], a read-only page of its clients, documents, money and links. Opening it
-- is recorded the way entering a farm is (log_admin_farm_access, 0510): an audit row naming the
-- admin, the business, the moment, and where from (place and device when known), filed for Rapid
-- Rise. The privacy notice says so (lib/legal.ts, "When Rapid Rise staff see your records").

create or replace function public.log_admin_partner_view(p_workshop uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ip inet; v_cty text; v_reg text; v_city text; v_ua text;
begin
  if not app.is_rr_admin() then
    raise exception 'only RR admin may record a partner view' using errcode = '42501';
  end if;
  if p_workshop is null or not exists (select 1 from public.workshops w where w.id = p_workshop) then
    raise exception 'partner-view-workshop' using errcode = '22023';
  end if;
  begin
    select c.ip, c.geo_country, c.geo_region, c.geo_city, c.user_agent
      into v_ip, v_cty, v_reg, v_city, v_ua
      from app.audit_context() c;
  exception when others then
    v_ip := null; v_cty := null; v_reg := null; v_city := null; v_ua := null;
  end;
  insert into audit_log (farm_id, user_id, entity, entity_id, action, diff,
                         ip, geo_country, geo_region, geo_city, user_agent)
  values (null, auth.uid(), 'admin_partner_view', p_workshop, 'view',
          jsonb_build_object('admin', auth.uid(), 'workshop', p_workshop, 'at', now()),
          v_ip, v_cty, v_reg, v_city, v_ua);
end $$;
revoke execute on function public.log_admin_partner_view(uuid) from public, anon;
grant execute on function public.log_admin_partner_view(uuid) to authenticated;
comment on function public.log_admin_partner_view(uuid) is
  'Rapid Rise opened a partner business''s records: who, which, when and from where (20261209260000).';
