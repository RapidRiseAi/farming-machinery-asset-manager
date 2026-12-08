-- Approved FLEETWISE partners are suggested to every business (8 Dec 2026).
--
-- The founder's partner model: a business adds a partner itself or picks a suggested one.
-- The suggested list (partners rows with no farm, 0301) was only ever typed in by Rapid
-- Rise, so a business approved as a FLEETWISE partner (20261208150000) never appeared in it.
--
-- Now a business is on the list while it is approved, real (never a test account: every
-- real business reads this list) and not deleted, with its workshop on the row. Losing any
-- of the three takes it off (soft delete); getting it back brings the same row back.
-- While it is listed, a change the business makes to its own name or contact details
-- reaches the list field by field, so a new phone number is never left stale; whatever
-- Rapid Rise reworded stays until the business changes that same field.
--
-- One trigger on the workshop itself, so every way of approving (the application, the
-- admin's switch, the server) and every way of editing keeps the list right.

-- One suggestion per business, whatever writes it.
create unique index if not exists partners_suggested_workshop_key
  on public.partners (workshop_id)
  where farm_id is null and workshop_id is not null;

create or replace function app.workshop_partner_suggestion() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text := coalesce(nullif(btrim(new.trading_name), ''), new.name);
  v_listed boolean := new.partner_approved_at is not null and new.is_test is not true and new.deleted_at is null;
  v_was boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_was := old.partner_approved_at is not null and old.is_test is not true and old.deleted_at is null;
  end if;

  if v_listed and not v_was then
    update public.partners
       set deleted_at = null, deleted_by = null, name = v_name, kind = new.kind,
           phone = new.phone, whatsapp = new.whatsapp, email = new.email, area = new.area
     where farm_id is null and workshop_id = new.id;
    if not found then
      insert into public.partners (farm_id, is_suggested, workshop_id, name, kind, phone, whatsapp, email, area)
      values (null, true, new.id, v_name, new.kind, new.phone, new.whatsapp, new.email, new.area);
    end if;

  elsif v_was and not v_listed then
    update public.partners
       set deleted_at = now()
     where farm_id is null and workshop_id = new.id and deleted_at is null;

  elsif v_listed and (new.name, new.trading_name, new.kind, new.phone, new.whatsapp, new.email, new.area)
        is distinct from (old.name, old.trading_name, old.kind, old.phone, old.whatsapp, old.email, old.area) then
    update public.partners p
       set name = case when (new.name, new.trading_name) is distinct from (old.name, old.trading_name)
                       then v_name else p.name end,
           kind = case when new.kind is distinct from old.kind then new.kind else p.kind end,
           phone = case when new.phone is distinct from old.phone then new.phone else p.phone end,
           whatsapp = case when new.whatsapp is distinct from old.whatsapp then new.whatsapp else p.whatsapp end,
           email = case when new.email is distinct from old.email then new.email else p.email end,
           area = case when new.area is distinct from old.area then new.area else p.area end
     where p.farm_id is null and p.workshop_id = new.id and p.deleted_at is null;
  end if;
  return new;
end $$;
revoke all on function app.workshop_partner_suggestion() from public, anon, authenticated;

drop trigger if exists workshops_partner_suggestion on public.workshops;
create trigger workshops_partner_suggestion
  after insert or update of partner_approved_at, is_test, deleted_at,
                            name, trading_name, kind, phone, whatsapp, email, area
  on public.workshops
  for each row execute function app.workshop_partner_suggestion();

-- Those approved before this existed.
insert into public.partners (farm_id, is_suggested, workshop_id, name, kind, phone, whatsapp, email, area)
select null, true, w.id, coalesce(nullif(btrim(w.trading_name), ''), w.name), w.kind, w.phone, w.whatsapp, w.email, w.area
  from public.workshops w
 where w.partner_approved_at is not null
   and w.is_test is not true
   and w.deleted_at is null
   and not exists (select 1 from public.partners p where p.farm_id is null and p.workshop_id = w.id);
