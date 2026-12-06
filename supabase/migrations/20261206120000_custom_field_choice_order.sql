-- A choice field keeps the order its business typed (6 December 2026).
--
-- Found while filling a test farm through the app: "Diesel, Petrol, None" was saved as
-- "Diesel, None, Petrol". Both functions cleaned the list with `array_agg(distinct ...)`,
-- and DISTINCT sorts, so every choice list came back alphabetical and could not be put in a
-- sensible order ("Good, Fair, Poor") by defining it or by editing it.
--
-- One helper now does what both did, cleaning and dropping repeats, but keeps the FIRST
-- place each choice was typed. The two functions are otherwise exactly as 20261121100000
-- made them. Lists already saved keep their (sorted) order until someone edits the field.

create or replace function app.asset_field_choices(p_choices text[]) returns text[]
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(array_agg(x.v order by x.first_at), '{}')
    from (select app.asset_field_clean(u.c, 60) as v, min(u.o) as first_at
            from unnest(coalesce(p_choices, '{}')) with ordinality as u(c, o)
           where nullif(btrim(u.c), '') is not null
           group by app.asset_field_clean(u.c, 60)) x;
$$;
revoke all on function app.asset_field_choices(text[]) from public, anon, authenticated;

create or replace function public.asset_field_define(
  p_farm uuid, p_label text, p_type text, p_unit text default null, p_choices text[] default '{}',
  p_required boolean default false, p_visibility text default 'everyone', p_group text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_label text := app.asset_field_clean(p_label, 60);
  v_base text;
  v_key text;
  v_n integer := 1;
  v_choices text[];
  v_id uuid;
begin
  perform app.asset_field_writer(p_farm);
  perform app.require_open_farm(p_farm, true);
  if v_label is null or p_type not in ('text', 'number', 'date', 'yes_no', 'choice')
     or p_visibility not in ('everyone', 'managers') then
    raise exception 'custom-field-invalid' using errcode = '22023';
  end if;
  if (select count(*) from public.asset_field_definitions where farm_id = p_farm and retired_at is null) >= 50 then
    raise exception 'custom-field-limit' using errcode = '22023';
  end if;
  v_choices := app.asset_field_choices(p_choices);
  -- The key is chosen here from the label, never from the caller: lower-case letters, digits, _.
  v_base := left(regexp_replace(regexp_replace(lower(v_label), '[^a-z0-9]+', '_', 'g'), '^_+|_+$', '', 'g'), 32);
  if v_base !~ '^[a-z]' then v_base := 'f_' || v_base; end if;
  v_base := left(v_base, 32);
  v_key := v_base;
  while exists (select 1 from public.asset_field_definitions where farm_id = p_farm and key = v_key) loop
    v_n := v_n + 1;
    v_key := v_base || '_' || v_n;
  end loop;
  insert into public.asset_field_definitions (farm_id, key, label, field_type, unit, choices, required, visibility, group_label, sort_order, created_by)
  values (p_farm, v_key, v_label, p_type,
          case when p_type = 'number' then app.asset_field_clean(p_unit, 16) end,
          case when p_type = 'choice' then v_choices else '{}' end,
          coalesce(p_required, false), p_visibility, app.asset_field_clean(p_group, 40),
          coalesce((select max(sort_order) + 10 from public.asset_field_definitions where farm_id = p_farm), 0),
          auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.asset_field_update(
  p_definition uuid, p_label text, p_unit text default null, p_choices text[] default null,
  p_required boolean default null, p_visibility text default null, p_group text default null, p_sort integer default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d public.asset_field_definitions;
  v_choices text[];
begin
  select * into d from public.asset_field_definitions where id = p_definition for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app.asset_field_writer(d.farm_id);
  perform app.require_open_farm(d.farm_id, true);
  if p_visibility is not null and p_visibility not in ('everyone', 'managers') then
    raise exception 'custom-field-invalid' using errcode = '22023';
  end if;
  if p_choices is not null and d.field_type = 'choice' then
    v_choices := app.asset_field_choices(p_choices);
    if cardinality(v_choices) = 0 then raise exception 'custom-field-invalid' using errcode = '22023'; end if;
    -- A choice still used by an asset stays: removing it would make a kept value invalid.
    if exists (select 1 from public.asset_field_values v where v.definition_id = d.id and not (v.value_text = any (v_choices))) then
      raise exception 'custom-field-choice-in-use' using errcode = '22023';
    end if;
  end if;
  update public.asset_field_definitions set
    label = coalesce(app.asset_field_clean(p_label, 60), label),
    unit = case when field_type = 'number' then coalesce(app.asset_field_clean(p_unit, 16), unit) else null end,
    choices = coalesce(v_choices, choices),
    required = coalesce(p_required, required),
    visibility = coalesce(p_visibility, visibility),
    group_label = case when p_group is null then group_label else app.asset_field_clean(p_group, 40) end,
    sort_order = coalesce(p_sort, sort_order),
    updated_at = now()
  where id = d.id;
end $$;
