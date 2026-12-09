-- A job card made from a work request starts with the accepted quote's lines (9 December 2026).
--
-- Found by running the test partner like a business (F17): Rivierplaas sent Agri Trek a work
-- request, Agri Trek quoted two lines, the farm accepted, and "Convert to job card" made an
-- empty card. The contractor typed the quote in again, line by line, to have a card that says
-- what is being done and what it is estimated to cost.
--
-- Now the card starts with the lines of the latest accepted quote for that request from the
-- request's own contractor (a declined, draft or superseded quote is not copied; neither is a
-- quote from anyone else). The kinds are the same vocabulary (both tables use job_line_kind):
--   * part:   qty and unit price, as quoted;
--   * labour: hours and rate, from the quote's qty and unit price;
--   * other:  the line's total as the flat amount.
-- A line with its own discount, or a quantity finer than the card's two decimals, comes across
-- as one unit at the line's total, so every line's total is exactly what was quoted. A
-- whole-document discount is not a line and is not copied: the card's lines are an estimate,
-- and once the contractor's invoice is sent it owns the cost (app.reconcile_job_card_costs
-- drops the line estimates), so nothing is counted twice either way.
--
-- Order: the card lists lines by created_at, and one statement stamps every row with the same
-- now(); each copied line is stamped a microsecond after the one before, in the quote's order.
--
-- Who: the copy is made when the contractor makes the card, the usual way (the partner presses
-- "Convert to job card" on its work page). The work on an outside card belongs to the
-- contractor's team: app_enforce_jobcard_line_lock refuses a line from anyone else, the farm's
-- owner included. So when the owner converts, the card starts empty as before, and the convert
-- still works instead of failing on the first copied line.
--
-- Security is unchanged: the function stays SECURITY INVOKER, so the lines are read through
-- partner_document_lines' own policies and written through job_card_lines_ins and the line
-- lock, as the contractor typing them would be. A quote the caller cannot see copies nothing.
-- Signature unchanged (deploy_compatibility).

create or replace function public.convert_work_request_to_job_card(p_request uuid)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare v_request public.work_requests%rowtype; v_id uuid; v_role user_role; v_fault uuid; v_type job_card_type;
  v_quote uuid;
begin
  perform id from public.work_requests where id = p_request and deleted_at is null for update;
  if not found then raise exception 'Work request not found.' using errcode = 'P0002'; end if;
  select * into v_request from public.work_requests_visible where id = p_request;
  select created_from_fault_id,job_card_type into v_fault,v_type from public.work_requests where id = p_request;
  v_role := app.effective_farm_role(auth.uid(),v_request.farm_id);
  if auth.uid() is null or not (
    coalesce(v_role in ('rr_admin','owner','manager'),false)
    or (app.current_app_role() = 'workshop' and v_request.workshop_id = app.user_workshop_id())
  ) then raise exception 'Not permitted to create this job card.' using errcode = '42501'; end if;
  if v_request.job_card_id is not null then return v_request.job_card_id; end if;
  if v_request.workshop_id is null or v_request.status not in ('accepted','in_progress') then
    raise exception 'Accept and assign the request before creating its job card.' using errcode = '23514';
  end if;
  insert into public.job_cards(farm_id,machine_id,type,status,date_in,reported_problem,
    workshop_id,work_mode,mechanic_user_id,created_from_fault_id)
    values(v_request.farm_id,v_request.machine_id,
      v_type,
      'open',(now() at time zone 'Africa/Johannesburg')::date,
      concat_ws(E'\n',nullif(v_request.title,''),nullif(v_request.description,'')),
      v_request.workshop_id,'external',case when app.current_app_role() = 'workshop' then auth.uid() end,v_fault)
    returning id into v_id;
  update public.work_requests set job_card_id = v_id where id = p_request;
  if not found then raise exception 'The job-card link could not be saved.' using errcode = '42501'; end if;

  -- The accepted quote's lines (20261209140000).
  select d.id into v_quote from public.partner_documents d
   where d.work_request_id = p_request and d.farm_id = v_request.farm_id
     and d.workshop_id = v_request.workshop_id
     and d.kind = 'quote' and d.status = 'accepted' and d.deleted_at is null
   order by coalesce(d.sent_at, d.created_at) desc, d.created_at desc, d.id desc
   limit 1;
  if v_quote is not null and app.job_card_worker(auth.uid(), v_id) then
    insert into public.job_card_lines(farm_id,job_card_id,kind,description,part_no,qty,unit_cost_cents,
      hours,rate_cents,created_at)
    select v_request.farm_id, v_id, l.kind, l.description, nullif(btrim(l.part_no),''),
      case when l.kind = 'part' then case when l.exact then l.qty else 1 end end,
      case when l.kind = 'part' then case when l.exact then l.unit_price_cents else l.line_total_cents end
           when l.kind = 'other' then l.line_total_cents end,
      case when l.kind = 'labour' then case when l.exact then l.qty else 1 end end,
      case when l.kind = 'labour' then case when l.exact then l.unit_price_cents else l.line_total_cents end end,
      now() + make_interval(secs => l.n / 1000000.0)
    from (
      select pl.*,
        (pl.discount_cents = 0 and pl.qty = round(pl.qty, 2)
          and round(pl.qty * pl.unit_price_cents)::bigint = pl.line_total_cents) as exact,
        row_number() over (order by pl.sort_order, pl.created_at, pl.id) as n
      from public.partner_document_lines pl
      where pl.document_id = v_quote and pl.deleted_at is null
    ) l
    order by l.n;
  end if;
  return v_id;
end $$;
revoke execute on function public.convert_work_request_to_job_card(uuid) from public, anon;
grant execute on function public.convert_work_request_to_job_card(uuid) to authenticated;
comment on function public.convert_work_request_to_job_card(uuid) is
  'Makes the job card for an accepted, assigned work request; when the contractor makes it, the card starts with the lines of its latest accepted quote (20261209140000).';
