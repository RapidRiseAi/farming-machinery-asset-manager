-- A partner's quotes and invoices for customers who are not on FLEETWISE work again.
--
-- 0410 let a document have no farm: a client in the partner's own book (`partner_client_id`)
-- or a one-time customer typed onto it. It taught `app.partner_doc_visible` that case:
-- no farm means "the issuing partner's own paperwork", visible to that workshop alone.
--
-- 20260908112728 (operator cost confidentiality) redefined the function to keep operators
-- away from partner documents and started it with `app.has_farm_access(p_farm)`, which is
-- false for a null farm. From then on every write and read of a farmless document failed
-- row security for the partner who issued it: "New document" for a client-book customer or
-- a walk-in answered "forbidden", and so did their lines, payments, revisions and emails,
-- which all route through this one function. Nothing noticed because the suites insert
-- those documents as the superuser, where row security does not apply. Found on 9 Dec 2026
-- by driving a populated test partner through the live screens.
--
-- The September rule stays exactly as it was for a document WITH a farm (operators still
-- see none, the farm's owners, managers and mechanics see the farm's, a workshop sees its
-- own). The farmless case is the 0410 rule again: Rapid Rise, or the issuing workshop.
-- `partner_documents_farmless_rls.sql` proves it as the people concerned, with row
-- security on.

create or replace function app.partner_doc_visible(p_farm uuid, p_workshop uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_farm is null then
      app.is_rr_admin()
      or (app.current_app_role() = 'workshop' and p_workshop = app.user_workshop_id())
    else
      app.has_farm_access(p_farm)
      and (
        app.is_rr_admin()
        or (app.current_app_role() = 'workshop' and p_workshop = app.user_workshop_id())
        or app.effective_farm_role(auth.uid(), p_farm) in ('owner','manager','mechanic')
      )
  end;
$$;
revoke execute on function app.partner_doc_visible(uuid, uuid) from public, anon;
grant execute on function app.partner_doc_visible(uuid, uuid) to authenticated, service_role;
-- The release probe reads this comment (scripts/apply_pending.mjs), not the function's text.
comment on function app.partner_doc_visible(uuid, uuid) is
  'Who may see a partner document. No farm: Rapid Rise or the issuing workshop (20261209090000). With a farm: farm access, and the workshop itself or the farm''s owners, managers and mechanics.';
