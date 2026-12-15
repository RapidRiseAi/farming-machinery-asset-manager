-- Append-only shared defaults. Prior versions and issued quotes remain unchanged.
create function app.valid_dfy_prices(book jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare
  entry jsonb;
  rate jsonb;
  mins numeric;
  amount numeric;
begin
  if jsonb_typeof(book) <> 'object' or octet_length(book::text) > 100000 then return false; end if;
  if (select count(*) from jsonb_object_keys(book)) <> 97 or not (book ?& array[
    'discovery',
    'records',
    'asset_change',
    'multi_site',
    'light_setup',
    'heavy_setup',
    'equipment_setup',
    'trailer_setup',
    'history',
    'qr',
    'user_setup',
    'training',
    'import_prepare',
    'support',
    'access_review',
    'automation_setup',
    'integration_review',
    'import_review',
    'handover',
    'meter_capture',
    'meter_exceptions',
    'document_file',
    'data_correct',
    'service_plan',
    'due_review',
    'booking',
    'reschedule',
    'completion',
    'season_plan',
    'expiry_review',
    'renewal_admin',
    'fine_admin',
    'warranty_claim',
    'insurance_pack',
    'sale_pack',
    'tyre_update',
    'check_template',
    'fault_triage',
    'fault_follow',
    'incident_pack',
    'breakdown',
    'job_open',
    'job_capture',
    'job_follow',
    'approval',
    'job_close',
    'quote_compare',
    'partner_connect',
    'partner_find',
    'quote_request',
    'supplier_follow',
    'partner_review',
    'dispute_admin',
    'check_review',
    'driver_call',
    'driver_allocate',
    'driver_log',
    'driver_brief',
    'driver_docs',
    'foreman',
    'trip_create',
    'route_plan',
    'route_stop',
    'route_change',
    'dispatch',
    'trip_follow',
    'delivery_proof',
    'trip_cost',
    'dispatch_cover',
    'fuel_setup',
    'fuel_capture',
    'fuel_review',
    'fuel_exception',
    'fuel_pack',
    'part_setup',
    'kit_setup',
    'stock_movement',
    'reorder_review',
    'parts_order',
    'delivery_follow',
    'stock_count',
    'stock_reconcile',
    'invoice_check',
    'cost_capture',
    'budget_review',
    'finance_records',
    'accountant_export',
    'replacement_review',
    'weekly_report',
    'monthly_report',
    'owner_meeting',
    'owner_call',
    'site_visit',
    'physical_readings',
    'condition_record',
    'refresher',
    'forward_export'
  ]) then return false; end if;
  for entry in select value from jsonb_each(book) loop
    if jsonb_typeof(entry->'minutes') is distinct from 'number' or
       entry - 'minutes' - 'pricing' <> '{}'::jsonb then return false; end if;
    mins := (entry->>'minutes')::numeric;
    if mins < 0 or mins > 1440 then return false; end if;
    if entry ? 'pricing' then
      rate := entry->'pricing';
      if jsonb_typeof(rate->'cents') is distinct from 'number' or
         coalesce(rate->>'mode','') not in ('hour','unit') or
         rate - 'cents' - 'mode' <> '{}'::jsonb then return false; end if;
      amount := (rate->>'cents')::numeric;
      if amount < 0 or amount <> trunc(amount) or
         amount > (case when rate->>'mode' = 'hour' then 50000 else floor(round(mins*50000/60,7)) end)
        then return false; end if;
    end if;
  end loop;
  return true;
end
$$;
revoke all on function app.valid_dfy_prices(jsonb) from public, anon;
grant execute on function app.valid_dfy_prices(jsonb) to authenticated, service_role;

create table public.admin_dfy_prices (
  id uuid primary key default gen_random_uuid(),
  revision integer not null unique check (revision > 0),
  previous_revision integer generated always as (nullif(revision - 1,0)) stored references public.admin_dfy_prices(revision),
  prices jsonb not null check (app.valid_dfy_prices(prices)),
  created_at timestamptz not null default now(),
  created_by uuid references public.users(id),
  check (revision = 1 or created_by is not null)
);
alter table public.admin_dfy_prices enable row level security;
revoke all on public.admin_dfy_prices from public, anon, authenticated;
grant select on public.admin_dfy_prices to authenticated;
grant insert(revision,prices,created_by) on public.admin_dfy_prices to authenticated;
grant all on public.admin_dfy_prices to service_role;
create policy admin_dfy_prices_sel on public.admin_dfy_prices for select to authenticated
  using ((select app.is_rr_admin()));
create policy admin_dfy_prices_ins on public.admin_dfy_prices for insert to authenticated
  with check ((select app.is_rr_admin()) and created_by=(select auth.uid()) and revision>1);

-- The 96 reviewed services plus manual forwarding. No automated or standby labour.
insert into public.admin_dfy_prices(revision,prices) values(1,
'{
 "discovery": {
  "minutes": 30
 },
 "records": {
  "minutes": 2
 },
 "asset_change": {
  "minutes": 5
 },
 "multi_site": {
  "minutes": 5
 },
 "light_setup": {
  "minutes": 8
 },
 "heavy_setup": {
  "minutes": 8
 },
 "equipment_setup": {
  "minutes": 3
 },
 "trailer_setup": {
  "minutes": 3
 },
 "history": {
  "minutes": 6
 },
 "qr": {
  "minutes": 3
 },
 "user_setup": {
  "minutes": 5
 },
 "training": {
  "minutes": 60
 },
 "import_prepare": {
  "minutes": 25
 },
 "support": {
  "minutes": 10
 },
 "access_review": {
  "minutes": 7
 },
 "automation_setup": {
  "minutes": 10
 },
 "integration_review": {
  "minutes": 30
 },
 "import_review": {
  "minutes": 20
 },
 "handover": {
  "minutes": 60
 },
 "meter_capture": {
  "minutes": 1
 },
 "meter_exceptions": {
  "minutes": 1
 },
 "document_file": {
  "minutes": 2
 },
 "data_correct": {
  "minutes": 8
 },
 "service_plan": {
  "minutes": 10
 },
 "due_review": {
  "minutes": 1
 },
 "booking": {
  "minutes": 6
 },
 "reschedule": {
  "minutes": 5
 },
 "completion": {
  "minutes": 3
 },
 "season_plan": {
  "minutes": 30
 },
 "expiry_review": {
  "minutes": 1
 },
 "renewal_admin": {
  "minutes": 8
 },
 "fine_admin": {
  "minutes": 8
 },
 "warranty_claim": {
  "minutes": 20
 },
 "insurance_pack": {
  "minutes": 20
 },
 "sale_pack": {
  "minutes": 10
 },
 "tyre_update": {
  "minutes": 4
 },
 "check_template": {
  "minutes": 15
 },
 "fault_triage": {
  "minutes": 8
 },
 "fault_follow": {
  "minutes": 5
 },
 "incident_pack": {
  "minutes": 15
 },
 "breakdown": {
  "minutes": 15
 },
 "job_open": {
  "minutes": 3
 },
 "job_capture": {
  "minutes": 4
 },
 "job_follow": {
  "minutes": 2
 },
 "approval": {
  "minutes": 1
 },
 "job_close": {
  "minutes": 2
 },
 "quote_compare": {
  "minutes": 5
 },
 "partner_connect": {
  "minutes": 5
 },
 "partner_find": {
  "minutes": 20
 },
 "quote_request": {
  "minutes": 2
 },
 "supplier_follow": {
  "minutes": 2
 },
 "partner_review": {
  "minutes": 5
 },
 "dispute_admin": {
  "minutes": 8
 },
 "check_review": {
  "minutes": 2
 },
 "driver_call": {
  "minutes": 3
 },
 "driver_allocate": {
  "minutes": 3
 },
 "driver_log": {
  "minutes": 3
 },
 "driver_brief": {
  "minutes": 10
 },
 "driver_docs": {
  "minutes": 2
 },
 "foreman": {
  "minutes": 5
 },
 "trip_create": {
  "minutes": 3
 },
 "route_plan": {
  "minutes": 6
 },
 "route_stop": {
  "minutes": 3
 },
 "route_change": {
  "minutes": 5
 },
 "dispatch": {
  "minutes": 3
 },
 "trip_follow": {
  "minutes": 4
 },
 "delivery_proof": {
  "minutes": 4
 },
 "trip_cost": {
  "minutes": 5
 },
 "dispatch_cover": {
  "minutes": 30
 },
 "fuel_setup": {
  "minutes": 10
 },
 "fuel_capture": {
  "minutes": 1
 },
 "fuel_review": {
  "minutes": 5
 },
 "fuel_exception": {
  "minutes": 8
 },
 "fuel_pack": {
  "minutes": 5
 },
 "part_setup": {
  "minutes": 3
 },
 "kit_setup": {
  "minutes": 10
 },
 "stock_movement": {
  "minutes": 2
 },
 "reorder_review": {
  "minutes": 1
 },
 "parts_order": {
  "minutes": 10
 },
 "delivery_follow": {
  "minutes": 3
 },
 "stock_count": {
  "minutes": 2
 },
 "stock_reconcile": {
  "minutes": 10
 },
 "invoice_check": {
  "minutes": 2
 },
 "cost_capture": {
  "minutes": 2
 },
 "budget_review": {
  "minutes": 10
 },
 "finance_records": {
  "minutes": 5
 },
 "accountant_export": {
  "minutes": 5
 },
 "replacement_review": {
  "minutes": 10
 },
 "weekly_report": {
  "minutes": 6
 },
 "monthly_report": {
  "minutes": 8
 },
 "owner_meeting": {
  "minutes": 15
 },
 "owner_call": {
  "minutes": 7
 },
 "site_visit": {
  "minutes": 60
 },
 "physical_readings": {
  "minutes": 1
 },
 "condition_record": {
  "minutes": 1
 },
 "refresher": {
  "minutes": 30
 },
 "forward_export": {
  "minutes": 1
 }
}'::jsonb);
create trigger admin_dfy_prices_audit after insert or update or delete on public.admin_dfy_prices
  for each row execute function public.app_audit();
comment on table public.admin_dfy_prices is 'Shared managed-service catalogue for Rapid Rise admins. New versions affect new work only.';
