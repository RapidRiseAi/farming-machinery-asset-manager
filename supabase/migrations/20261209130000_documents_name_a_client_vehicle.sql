-- A quote or invoice names the client's vehicle it is for, and a client record belongs to the
-- partner that uses it, enforced by the database (9 Dec 2026, from the live test partner).
--
-- 1. THE VEHICLE. A partner's client book holds the customer's vehicles (partner_client_
--    vehicles), but a document for that customer could not say which one the work was on.
--    For a customer on FLEETWISE the document names the farm's machine (machine_id); for
--    everyone else the job history of "Truck 1" was a subject line someone had to remember
--    to type. Now a document can name one of the client's own vehicles, and only one of
--    THAT client's: the key is (vehicle, client), so a vehicle of another client is refused,
--    and a vehicle needs a client on the document at all.
--
-- 2. WHOSE CLIENT. Nothing in the database tied a document's client record to the partner
--    issuing it. The addressee trigger (0410, SECURITY DEFINER) copies the client's name,
--    contact, email, phone, address and VAT number onto the document, so a partner naming
--    another partner's client id would have had that client's details copied onto a document
--    they can read. Ids are random and never shown to another partner, and no row on
--    production crosses (checked 9 Dec 2026), but the rule belongs in the database: every
--    table that points at a client record now points at (client, workshop), so the client
--    must be the same workshop's. The single-column keys stay; these are added beside them.

create unique index if not exists partner_clients_id_workshop_key
  on public.partner_clients (id, workshop_id);
create unique index if not exists partner_client_vehicles_id_client_key
  on public.partner_client_vehicles (id, client_id);

alter table public.partner_documents
  add constraint partner_documents_client_same_workshop
  foreign key (partner_client_id, workshop_id) references public.partner_clients (id, workshop_id);
alter table public.recurring_invoices
  add constraint recurring_invoices_client_same_workshop
  foreign key (partner_client_id, workshop_id) references public.partner_clients (id, workshop_id);
alter table public.document_emails
  add constraint document_emails_client_same_workshop
  foreign key (partner_client_id, workshop_id) references public.partner_clients (id, workshop_id);
alter table public.partner_client_vehicles
  add constraint partner_client_vehicles_client_same_workshop
  foreign key (client_id, workshop_id) references public.partner_clients (id, workshop_id) on delete cascade;

alter table public.partner_documents
  add column if not exists partner_client_vehicle_id uuid;
alter table public.partner_documents
  add constraint partner_documents_client_vehicle_of_client
  foreign key (partner_client_vehicle_id, partner_client_id)
  references public.partner_client_vehicles (id, client_id);
alter table public.partner_documents
  add constraint partner_documents_client_vehicle_needs_client
  check (partner_client_vehicle_id is null or partner_client_id is not null);
create index if not exists partner_documents_client_vehicle_idx
  on public.partner_documents (partner_client_vehicle_id)
  where partner_client_vehicle_id is not null;

comment on column public.partner_documents.partner_client_vehicle_id is
  'The client''s own vehicle this document is for (20261209130000); a vehicle of the document''s client only.';
