-- A reading below the meter is named even when its date is in the future (16 December 2026).
--
-- The founder tested document reading with a mock logbook: row 10, "Lugkompressor 2210 h" dated
-- 17/12/2026, was flagged only "Date in the future", though the compressor's meter already stood
-- at 2219 h. import_rows_stage cleared a future date (v_date := null) before the backwards check,
-- and that check needs a date, so a lower reading on a wrong date passed it silently. The date read
-- is now kept aside (v_seen) for the comparison; a future date is still never staged as the date.
create or replace function public.import_rows_stage(p_batch uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  b public.import_batches;
  r jsonb;
  v_issues text[];
  v_machines uuid[];
  v_machine uuid;
  v_meter text;
  v_current numeric;
  v_current_date date;
  v_date date;
  v_seen date;
  v_reading numeric;
  v_text text;
  v_unit text;
  v_conf jsonb;
  v_n integer := 0;
  v_today date := (now() at time zone 'Africa/Johannesburg')::date;
begin
  select * into b from public.import_batches where id = p_batch for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if auth.role() is distinct from 'service_role' and not app.import_manager(b.farm_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform app.require_open_farm(b.farm_id, true);
  if b.status <> 'review' then raise exception 'import-closed' using errcode = '22023'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'import-invalid' using errcode = '22023';
  end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    -- Shape first, then the ranges (two statements: SQL does not promise OR's order before a cast).
    if jsonb_typeof(r) <> 'object' or coalesce(r ->> 'row_no', '') !~ '^[0-9]{1,5}$'
       or coalesce(r ->> 'page', '1') !~ '^[0-9]{1,3}$' or octet_length(r::text) > 4000 then
      raise exception 'import-invalid' using errcode = '22023';
    end if;
    if (r ->> 'row_no')::integer not between 1 and 10000 or coalesce((r ->> 'page')::integer, 1) not between 1 and 500 then
      raise exception 'import-invalid' using errcode = '22023';
    end if;
    v_issues := '{}'; v_machine := null; v_date := null; v_seen := null; v_reading := null;
    v_conf := coalesce(r -> 'confidence', '{}'::jsonb);
    -- The asset: one exact match on this business, or a named problem.
    v_text := lower(btrim(coalesce(r ->> 'asset', '')));
    select array_agg(m.id) into v_machines from public.machines m
     where m.farm_id = b.farm_id and m.deleted_at is null and v_text <> ''
       and (lower(btrim(m.name)) = v_text
            or upper(regexp_replace(coalesce(m.serial_no, ''), '[\s-]', '', 'g')) = upper(regexp_replace(v_text, '[\s-]', '', 'g'))
            or upper(regexp_replace(coalesce(m.reg_no, ''), '[\s-]', '', 'g')) = upper(regexp_replace(v_text, '[\s-]', '', 'g')));
    if coalesce(cardinality(v_machines), 0) = 0 then v_issues := v_issues || 'asset_unknown'::text;
    elsif cardinality(v_machines) > 1 then v_issues := v_issues || 'asset_ambiguous'::text;
    else v_machine := v_machines[1];
    end if;
    -- The date: ISO or day-first; never month-first; never in the future; a conflict is named.
    v_text := btrim(coalesce(r ->> 'date', ''));
    -- make_date refuses an impossible day (30/02) instead of rolling it into the next month.
    begin
      if v_text ~ '^\d{4}-\d{1,2}-\d{1,2}$' then
        v_date := make_date(split_part(v_text, '-', 1)::int, split_part(v_text, '-', 2)::int, split_part(v_text, '-', 3)::int);
      elsif v_text ~ '^\d{1,2}/\d{1,2}/\d{4}$' then
        v_date := make_date(split_part(v_text, '/', 3)::int, split_part(v_text, '/', 2)::int, split_part(v_text, '/', 1)::int);
      end if;
    exception when others then v_date := null;
    end;
    if v_date is null then v_issues := v_issues || 'date_invalid'::text;
    elsif v_date > v_today then v_issues := v_issues || 'date_future'::text; v_seen := v_date; v_date := null;
    end if;
    if jsonb_typeof(r -> 'date_candidates') = 'array'
       and (select count(distinct value) from jsonb_array_elements_text(r -> 'date_candidates')) > 1 then
      v_issues := v_issues || 'date_conflict'::text;
    end if;
    -- The reading: a non-negative number with at most one decimal.
    begin
      v_reading := replace(regexp_replace(coalesce(r ->> 'reading', ''), '\s', '', 'g'), ',', '.')::numeric;
      if v_reading < 0 or v_reading > 99999999999.9 or v_reading <> round(v_reading, 1) then v_reading := null; end if;
    exception when others then v_reading := null;
    end;
    if v_reading is null then v_issues := v_issues || 'reading_invalid'::text; end if;
    -- Against the asset: the unit must be its meter's, and a reading never goes backwards.
    if v_machine is not null then
      select m.meter_type::text, m.current_reading, m.current_reading_date into v_meter, v_current, v_current_date
        from public.machines m where m.id = v_machine;
      v_unit := lower(btrim(coalesce(r ->> 'unit', '')));
      if v_unit <> '' and not ((v_unit in ('h', 'hr', 'hrs', 'hour', 'hours', 'uur') and v_meter = 'hours')
                               or (v_unit in ('km', 'kms', 'kilometre', 'kilometres', 'kilometer') and v_meter = 'km')) then
        v_issues := v_issues || 'unit_mismatch'::text;
      end if;
      if v_reading is not null and v_current is not null and coalesce(v_date, v_seen) is not null
         and v_reading < v_current and coalesce(v_date, v_seen) >= coalesce(v_current_date, v_date, v_seen) then
        v_issues := v_issues || 'reading_backwards'::text;
      end if;
      if v_reading is not null and v_date is not null and exists (
           select 1 from public.meter_readings mr where mr.machine_id = v_machine and mr.deleted_at is null
              and mr.reading_date = v_date and mr.reading = v_reading) then
        v_issues := v_issues || 'duplicate_existing'::text;
      end if;
      if v_reading is not null and v_date is not null and exists (
           select 1 from public.import_rows ir where ir.batch_id = b.id and ir.machine_id = v_machine
              and ir.reading_date = v_date and ir.reading = v_reading) then
        v_issues := v_issues || 'duplicate_in_batch'::text;
      end if;
    end if;
    -- How sure the reader was: below 0.8 the value is uncertain and needs a person.
    if jsonb_typeof(v_conf) <> 'object' then v_conf := '{"asset": "?", "date": "?", "reading": "?"}'::jsonb; end if;
    if app.import_confidence(v_conf ->> 'asset') < 0.8 then v_issues := v_issues || 'uncertain_asset'::text; end if;
    if app.import_confidence(v_conf ->> 'date') < 0.8 then v_issues := v_issues || 'uncertain_date'::text; end if;
    if app.import_confidence(v_conf ->> 'reading') < 0.8 then v_issues := v_issues || 'uncertain_reading'::text; end if;
    insert into public.import_rows (batch_id, farm_id, row_no, page, raw, machine_id, reading_date, reading, issues)
    values (b.id, b.farm_id, (r ->> 'row_no')::integer, (r ->> 'page')::integer, r, v_machine, v_date, v_reading, v_issues)
    on conflict (batch_id, row_no) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  update public.import_batches set pages = greatest(coalesce(pages, 0), (select max(page) from public.import_rows where batch_id = b.id))
   where id = b.id and exists (select 1 from public.import_rows where batch_id = b.id and page is not null);
  return v_n;
end $$;
revoke all on function public.import_rows_stage(uuid, jsonb) from public, anon;
grant execute on function public.import_rows_stage(uuid, jsonb) to authenticated, service_role;
comment on function public.import_rows_stage(uuid, jsonb) is
  'Stages read rows for a person to decide, naming every problem; a reading below the meter is named '
  'even when its date is in the future (20261216130000).';
