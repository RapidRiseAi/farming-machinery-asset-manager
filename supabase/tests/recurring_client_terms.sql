-- A repeat invoice is due on the client's own terms (20261229110000). Prefix 4c.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

insert into public.workshops(id,name,invoice_terms_days) values ('4c200000-0000-4000-8000-000000000001','4C partner',14);
insert into auth.users(id,email) values ('4c100000-0000-4000-8000-000000000002','4c.partner@example.test');
insert into public.users(id,farm_id,role,name,workshop_id) values
 ('4c100000-0000-4000-8000-000000000002',null,'workshop','4C partner','4c200000-0000-4000-8000-000000000001');
insert into public.farms(id,name,status) values ('4c500000-0000-4000-8000-000000000001','4C farm','active');
insert into public.partner_clients(id,workshop_id,name,farm_id,payment_terms_days) values
 ('4c300000-0000-4000-8000-000000000001','4c200000-0000-4000-8000-000000000001','4C sixty days',null,60),
 ('4c300000-0000-4000-8000-000000000002','4c200000-0000-4000-8000-000000000001','4C usual terms',null,null),
 ('4c300000-0000-4000-8000-000000000003','4c200000-0000-4000-8000-000000000001','4C farm client','4c500000-0000-4000-8000-000000000001',45);
insert into public.recurring_invoices(id,workshop_id,partner_client_id,farm_id,bill_to_name,name,cadence,next_issue_date,vat_rate_bps,created_by) values
 ('4c900000-0000-4000-8000-000000000001','4c200000-0000-4000-8000-000000000001','4c300000-0000-4000-8000-000000000001',null,null,'4C sixty','monthly',current_date - 1,0,'4c100000-0000-4000-8000-000000000002'),
 ('4c900000-0000-4000-8000-000000000002','4c200000-0000-4000-8000-000000000001','4c300000-0000-4000-8000-000000000002',null,null,'4C usual','monthly',current_date - 1,0,'4c100000-0000-4000-8000-000000000002'),
 ('4c900000-0000-4000-8000-000000000003','4c200000-0000-4000-8000-000000000001',null,'4c500000-0000-4000-8000-000000000001',null,'4C farm','monthly',current_date - 1,0,'4c100000-0000-4000-8000-000000000002'),
 ('4c900000-0000-4000-8000-000000000004','4c200000-0000-4000-8000-000000000001',null,null,'4C walk-in','4C walk-in','monthly',current_date - 1,0,'4c100000-0000-4000-8000-000000000002');
insert into public.recurring_invoice_lines(recurring_id,workshop_id,sort_order,kind,description,qty,unit_price_cents)
 select id, workshop_id, 0, 'other', '4C service', 1, 50000 from public.recurring_invoices where workshop_id = '4c200000-0000-4000-8000-000000000001';

do $$ declare v_got text; begin
  perform app.generate_recurring_invoices(id) from public.recurring_invoices where workshop_id = '4c200000-0000-4000-8000-000000000001';
  select string_agg(r.name || '=' || (d.due_date - d.issue_date), ', ' order by r.name) into v_got
    from public.recurring_invoices r join public.partner_documents d on d.id = r.last_document_id
   where r.workshop_id = '4c200000-0000-4000-8000-000000000001';
  if v_got is distinct from '4C farm=45, 4C sixty=60, 4C usual=14, 4C walk-in=14' then
    raise exception '4C FAIL: days to pay were %', v_got;
  end if;
  -- Still on the South African clock: the definition was replaced whole.
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'generate_recurring_invoices'
        and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where lower(c) = 'timezone=africa/johannesburg')) then
    raise exception '4C FAIL: the recurring run lost its South African clock';
  end if;
  if has_function_privilege('anon', 'app.generate_recurring_invoices(uuid)', 'execute')
     or has_function_privilege('authenticated', 'app.generate_recurring_invoices(uuid)', 'execute') then
    raise exception '4C FAIL: the nightly run can be called by a signed-in person';
  end if;
end $$;

rollback;
\echo 'recurring_client_terms: PASS'
