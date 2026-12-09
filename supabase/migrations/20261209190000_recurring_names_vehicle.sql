-- A recurring invoice can name the client's vehicle, like a one-off document (9 December 2026).
--
-- 20261209130000 let a quote or invoice name one of its client's own vehicles; a schedule could
-- not, so a monthly service contract for "Truck 1" raised invoices that named no vehicle, and
-- the vehicle's history on the client page missed them. Found on the test partner's books.
--
-- The schedule gets the same column and the same rule: the key is (vehicle, client), so it can
-- only name a vehicle of its own client, and a vehicle needs a client (MATCH SIMPLE skips a null
-- column, hence the check). The run copies it onto each invoice it raises, unless the vehicle
-- has since been removed from the client's record. The run's definition is edited in place
-- (pg_get_functiondef keeps its SET clauses, the South African clock among them).

alter table public.recurring_invoices add column partner_client_vehicle_id uuid;
alter table public.recurring_invoices
  add constraint recurring_invoices_client_vehicle_of_client
    foreign key (partner_client_vehicle_id, partner_client_id)
    references public.partner_client_vehicles(id, client_id),
  add constraint recurring_invoices_client_vehicle_needs_client
    check (partner_client_vehicle_id is null or partner_client_id is not null);
comment on column public.recurring_invoices.partner_client_vehicle_id is
  'The client vehicle each raised invoice names; one of this schedule''s own client''s (20261209190000).';

do $$ declare definition text; begin
  definition := pg_get_functiondef('app.generate_recurring_invoices(uuid)'::regprocedure);
  if position('farm_id, partner_client_id, workshop_id, machine_id, kind, status, source, number,' in definition) = 0
     or position('r.farm_id, r.partner_client_id, r.workshop_id, r.machine_id, ''invoice'',' in definition) = 0 then
    raise exception 'generate_recurring_invoices changed shape; edit this migration';
  end if;
  definition := replace(definition,
    'farm_id, partner_client_id, workshop_id, machine_id, kind, status, source, number,',
    'farm_id, partner_client_id, partner_client_vehicle_id, workshop_id, machine_id, kind, status, source, number,');
  definition := replace(definition,
    'r.farm_id, r.partner_client_id, r.workshop_id, r.machine_id, ''invoice'',',
    'r.farm_id, r.partner_client_id,
      (select v.id from partner_client_vehicles v
        where v.id = r.partner_client_vehicle_id and v.deleted_at is null),
      r.workshop_id, r.machine_id, ''invoice'',');
  execute definition;
end $$;
comment on function app.generate_recurring_invoices(uuid) is
  'Raises the due recurring invoices; drafts are numbered when sent (20261209170000); each names the schedule''s client vehicle (20261209190000).';
