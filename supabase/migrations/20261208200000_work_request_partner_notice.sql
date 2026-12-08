-- A contractor is told when a customer sends them work (8 Dec 2026).
--
-- A work request reaches a contractor two ways: the customer sends it to them when it is made
-- (create_work_request_intake), or makes it first and picks the contractor later
-- (assignWorkRequestProvider). The work request trigger (0311) only ever told the CUSTOMER
-- about it (status, quote, invoice), so a contractor learnt of new work only by opening their
-- list. Now everyone at the contractor's workshop gets a notification (in the app, and on their
-- phone through the push sender) the moment a request is theirs.
--
-- Only a request that is still being asked for (status requested): that is the only state
-- either path writes, and a contractor should never be told about work that was closed
-- before it reached them. The payload carries no money, so the cost-disclosure policy on
-- notifications passes it as it is.

create or replace function app.work_request_notify_provider() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_machine text;
  v_customer text;
begin
  if new.workshop_id is null or new.deleted_at is not null or new.status::text <> 'requested' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.workshop_id is not distinct from new.workshop_id then
    return new;
  end if;
  select m.name into v_machine from public.machines m where m.id = new.machine_id;
  select f.name into v_customer from public.farms f where f.id = new.farm_id;
  perform app.notify_workshop(new.workshop_id, new.farm_id, 'work_request_new_partner',
    jsonb_build_object(
      'work_request_id', new.id,
      'machine_id', new.machine_id,
      'machine_name', coalesce(v_machine, ''),
      'customer', coalesce(v_customer, ''),
      'kind', new.kind,
      'priority', new.priority),
    now());
  return new;
end $$;
revoke all on function app.work_request_notify_provider() from public, anon, authenticated;

drop trigger if exists work_requests_notify_provider on public.work_requests;
create trigger work_requests_notify_provider
  after insert or update of workshop_id on public.work_requests
  for each row execute function app.work_request_notify_provider();
