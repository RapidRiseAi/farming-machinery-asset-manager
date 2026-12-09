-- A contractor reads the lines of its own job cards (9 December 2026).
--
-- Found proving 20261209140000 on production: the partner converted a work request, the card
-- started with the accepted quote's three lines, and the partner could read none of them. Two
-- rules written months apart meet here:
--   * 0400 gated job-card LINES on the farm's per-link `see_costs` choice, "a mechanic does not
--     need to know what the farm paid anyone else", off by default;
--   * 20260927160340 made an outside job card the contractor's to write: only its team may add
--     or change a line (app_enforce_jobcard_line_lock), the farm's owner included.
-- So with the default link (Rivierplaas to Agri Trek: see_costs off) a contractor typed lines
-- onto its own card and they vanished from its screen, and the quote it copied in could not be
-- seen by the one who wrote it.
--
-- The lines on a contractor's OWN card are that contractor's own work and prices, not what the
-- farm paid anyone else. So:
--   * app.own_job_card(card): the caller is a contractor on the team assigned to that card
--     (app.job_card_worker: its workshop is the card's, the link is active and not past its end);
--   * a contractor reads the lines of its own cards, and their amounts, whatever see_costs says;
--   * the card's own totals likewise (job_cards_visible).
-- Unchanged: lines and totals on any other card (another contractor's, the farm's own work) stay
-- behind see_costs; a farm's people are judged as before; the views are regenerated column for
-- column from the tables, as 20260927160340 made them (same columns, same order, same grants).

create or replace function app.own_job_card(p_card uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.current_app_role() = 'workshop', false)
     and app.job_card_worker((select auth.uid()), p_card);
$$;
revoke execute on function app.own_job_card(uuid) from public, anon;
grant execute on function app.own_job_card(uuid) to authenticated, service_role;
comment on function app.own_job_card(uuid) is
  'The caller is a contractor on the team assigned to this job card (20261209160000).';

drop policy job_card_lines_sel on public.job_card_lines;
create policy job_card_lines_sel on public.job_card_lines for select to authenticated
  using (
    deleted_at is null
    and app.has_farm_access(farm_id)
    and (app.partner_scope(farm_id, 'costs') or app.own_job_card(job_card_id))
    and exists (select 1 from public.job_cards jc
                where jc.id = job_card_id and jc.deleted_at is null
                  and app.partner_machine_visible(jc.farm_id, jc.machine_id))
  );

do $$ declare v_select text; begin
  select string_agg(case when a.attname in
      ('parts_total_cents','labour_total_cents','other_total_cents','total_cents')
    then format('case when app.can_view_farm_costs(t.farm_id) or app.own_job_card(t.id) then t.%I else null end as %I', a.attname, a.attname)
    else format('t.%I', a.attname) end, ', ' order by a.attnum)
    into v_select from pg_attribute a
    where a.attrelid = 'public.job_cards'::regclass and a.attnum > 0 and not a.attisdropped;
  execute 'create or replace view public.job_cards_visible with (security_barrier = true) as select '
    || v_select || ' from public.job_cards t';

  select string_agg(case when a.attname in ('unit_cost_cents','rate_cents','total_cents')
    then format('case when app.can_view_farm_costs(t.farm_id) or app.own_job_card(t.job_card_id) then t.%I else null end as %I', a.attname, a.attname)
    else format('t.%I', a.attname) end, ', ' order by a.attnum)
    into v_select from pg_attribute a
    where a.attrelid = 'public.job_card_lines'::regclass and a.attnum > 0 and not a.attisdropped;
  execute 'create or replace view public.job_card_lines_visible with (security_barrier = true) as select '
    || v_select || ' from public.job_card_lines t';
end $$;
