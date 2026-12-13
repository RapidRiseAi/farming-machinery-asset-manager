-- Customer quotations for Rapid Rise's managed service. Prospects need no farm/account.
-- Every save is a new immutable snapshot. It does not create a subscription or payment.
create table public.admin_dfy_quotes (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (char_length(btrim(customer_name)) between 1 and 160),
  document jsonb not null check (jsonb_typeof(document) = 'object' and octet_length(document::text) <= 300000 and document @> '{"version":1}'::jsonb),
  monthly_cents bigint not null check (monthly_cents between 0 and 1000000000),
  setup_cents bigint not null check (setup_cents between 0 and 1000000000),
  locale text not null check (char_length(locale) between 2 and 40),
  previous_id uuid references public.admin_dfy_quotes(id),
  created_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid
);
create index admin_dfy_quotes_recent_idx on public.admin_dfy_quotes(created_at desc, id) where deleted_at is null;
alter table public.admin_dfy_quotes enable row level security;
revoke all on public.admin_dfy_quotes from public, anon, authenticated;
grant select, insert on public.admin_dfy_quotes to authenticated;
grant all on public.admin_dfy_quotes to service_role;
create policy admin_dfy_quotes_sel on public.admin_dfy_quotes for select to authenticated
  using (deleted_at is null and app.is_rr_admin());
create policy admin_dfy_quotes_ins on public.admin_dfy_quotes for insert to authenticated
  with check (app.is_rr_admin() and created_by = (select auth.uid()) and deleted_at is null and deleted_by is null);
create trigger admin_dfy_quotes_audit after insert or update or delete on public.admin_dfy_quotes
  for each row execute function public.app_audit();
comment on table public.admin_dfy_quotes is 'Rapid Rise-only customer quotation snapshots, including prospects with no farm. R500/staff-hour, model version 1. No billing side effects (20261212190000).';
