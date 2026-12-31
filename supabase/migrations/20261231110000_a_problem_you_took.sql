-- Nobody is told about a problem they took themselves (31 December 2026, open request 48).
--
-- Pressing "Start work" on a problem now puts the person who pressed it on it, so everybody can see who has it. Being given
-- a problem sends a message, and taking one yourself would have sent it too. A job card has kept quiet about that since
-- 20261209110000; this is the same rule for a problem.
create or replace function app.whatsapp_fault_assigned() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assigned_to is null or new.deleted_at is not null then return new; end if;
  if tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to then return new; end if;
  -- You took it yourself: nobody needs telling.
  if new.assigned_to is not distinct from auth.uid() then return new; end if;
  if exists (select 1 from public.users where id = new.assigned_to and active and deleted_at is null) then
    insert into public.notifications(farm_id, user_id, channel, template, payload)
      values (new.farm_id, new.assigned_to, 'inapp', 'fault_assigned',
        jsonb_build_object('fault_id', new.id, 'machine_id', new.machine_id));
  end if;
  return new;
end $$;
revoke all on function app.whatsapp_fault_assigned() from public, anon, authenticated;

-- The release probe reads this comment (scripts/apply_pending.mjs).
comment on function app.whatsapp_fault_assigned() is
  'Tells a person they were given a problem, not one they took themselves (20261231110000).';
