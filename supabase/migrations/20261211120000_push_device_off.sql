-- Turning phone notifications off works (11 December 2026).
--
-- "Disable" on Your account soft-deletes the person's own device row with a plain update. Postgres
-- checks such an UPDATE's new row against the SELECT policies (push_subs_sel hides deleted rows),
-- so it was refused with "new row violates row-level security policy" and the device kept getting
-- alerts: found on production while testing the 20261211090000 release, and true since 0262. It is
-- the 20261206140000 trap; push_subscriptions was not on that list. Same fix: the moment of
-- deleting is stamped by the database, and a person may see the row they delete in this
-- transaction only. Signing out (forgetThisDevice) uses the same path.
drop trigger if exists soft_delete_stamp on public.push_subscriptions;
create trigger soft_delete_stamp before update of deleted_at on public.push_subscriptions
  for each row execute function public.app_soft_delete_stamp();
drop policy if exists soft_delete_own on public.push_subscriptions;
create policy soft_delete_own on public.push_subscriptions as permissive for select to authenticated
  using (deleted_at = now() and deleted_by = (select auth.uid()));
