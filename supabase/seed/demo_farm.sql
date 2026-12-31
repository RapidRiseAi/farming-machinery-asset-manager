-- demo_farm.sql, the sales-demo & training sandbox (Scope §8).
-- Creates one realistic farm ("Weltevrede Boerdery") with 12 machines and real
-- histories: meter readings, service plans, faults (open + resolved), completed
-- job cards with costed lines (one approved/locked), and watch items.
--
-- Idempotent: does nothing if the demo farm already exists. Safe to run against
-- the local test DB or a hosted Supabase project (service role).
--
-- NOTE on users: this inserts rows into auth.users directly so the profile FKs
-- resolve and the demo data is complete. Those demo accounts cannot *log in*
-- (no Auth identity/password), that's fine for a data sandbox. Create a real
-- login for the demo owner via the invite flow / Auth admin API separately.
--
-- Money is in integer cents, ex-VAT (Scope §6).

do $seed$
declare
  v_farm     uuid := 'aa000000-0000-0000-0000-000000000001';
  v_workshop uuid := 'bb000000-0000-0000-0000-000000000001';
  v_owner    uuid := '10000000-0000-0000-0000-000000000001';
  v_manager  uuid := '10000000-0000-0000-0000-000000000002';
  v_mech     uuid := '10000000-0000-0000-0000-000000000003';
  v_op1      uuid := '10000000-0000-0000-0000-000000000004';
  v_op2      uuid := '10000000-0000-0000-0000-000000000005';
  v_wstaff   uuid := '10000000-0000-0000-0000-000000000006';
begin
  -- Test data, all of it (20261014120000): the fence is lifted for this transaction and
  -- everything is marked test at the end.
  perform set_config('app.test_fence', 'off', true);
  if exists (select 1 from farms where id = v_farm) then
    raise notice 'demo farm already seeded, skipping';
    return;
  end if;

  -- == Farm (Complete plan, active), a strong plan so the demo shows every
  --     entitlement-gated surface (dashboard, fuel, advanced reports, AARTO). ==
  insert into farms (id, name, plan, billing_period, status, settings) values
    (v_farm, 'Weltevrede Boerdery', 'complete', 'annual', 'active',
     jsonb_build_object(
       'currency','ZAR','vat_rate_bps',1500,'vat_inclusive_entry',true,
       'default_language','en','due_soon_hours',25,'due_soon_days',14,
       'stale_reading_days',30,'approval_required',true,
       'cost_visible_to_operators',false,'quiet_hours_start',20,'quiet_hours_end',5));
  -- A demo farm is a test farm: out of Rapid Rise's totals (20261014110000).
  update farms set is_test = true where id = v_farm;

  -- == External workshop + link (classified contractor, F12a) =====
  -- Managed product (F14e) so the demo shows document building, payments and the gated
  -- client-analytics panel, plus a full letterhead (F14a), so every quote and invoice
  -- in the demo comes out in TJ's own colours rather than ours.
  insert into workshops (id, name, contact, kind, plan, phone, whatsapp, email, area,
                         trading_name, reg_number, vat_number, address, website,
                         bank_name, bank_account_name, bank_account_number, bank_branch_code, bank_account_type,
                         brand_primary, brand_secondary, doc_prefix_quote, doc_prefix_invoice,
                         quote_validity_days, invoice_terms_days, doc_terms, doc_footer) values
    -- 'books' (0492) rather than 'managed': the demo partner is the one every gated
    -- surface is shown from, so it carries the top product for the same reason the demo
    -- FARM carries 'complete'. A demo that hides half the product demonstrates the gate,
    -- not the product.
    (v_workshop, 'TJ Service & Repairs', 'TJ, 082 555 0134', 'mechanic', 'books',
     '+27825550134', '+27825550134', 'tj@tjrepairs.example', 'Bothaville',
     'TJ Service & Repairs', '2016/447123/07', '4820291847',
     E'12 Voortrekkerstraat\nBothaville 9660\nVrystaat', 'www.tjrepairs.example',
     'FNB', 'TJ Service & Repairs', '62841937201', '250655', 'Cheque',
     '#b91c1c', '#1f2937', 'TJQ', 'TJI', 14, 30,
     'Payment strictly 30 days from invoice date. Parts carry the manufacturer''s warranty only. '
     'Vehicles not collected within 14 days of completion incur storage fees.',
     'E&OE');
  insert into workshop_links (workshop_id, farm_id, status) values
    (v_workshop, v_farm, 'active');

  -- == Users (auth shell + profiles) ==============================
  insert into auth.users (id, email) values
    (v_owner,   'danie@weltevrede.example'),
    (v_manager, 'piet@weltevrede.example'),
    (v_mech,    'johan@weltevrede.example'),
    (v_op1,     'thabo@weltevrede.example'),
    (v_op2,     'sipho@weltevrede.example'),
    (v_wstaff,  'tj@tjservice.example')
  on conflict (id) do nothing;

  insert into users (id, farm_id, workshop_id, role, name, phone, language, whatsapp_opt_in) values
    (v_owner,   v_farm, null, 'owner',    'Oom Danie', '+27825550101', 'en', true),
    (v_manager, v_farm, null, 'manager',  'Piet Botha', '+27825550102', 'en', true),
    (v_mech,    v_farm, null, 'mechanic', 'Johan (werkswinkel)', '+27825550103', 'en', false),
    (v_op1,     v_farm, null, 'operator', 'Thabo', '+27825550104', 'en', false),
    (v_op2,     v_farm, null, 'operator', 'Sipho', '+27825550105', 'en', false),
    (v_wstaff,  null, v_workshop, 'workshop', 'TJ', '+27825550134', 'en', true);

  -- == Global service templates (RR-seeded library) ===============
  insert into service_templates (farm_id, machine_type, name, lines) values
    (null, 'tractor', 'Tractor, standard', '[
       {"task":"Engine oil + filter","interval_hours":250,"interval_months":12},
       {"task":"Hydraulic / transmission service","interval_hours":500,"interval_months":24},
       {"task":"Coolant service","interval_hours":1000,"interval_months":12},
       {"task":"Air filter check","interval_hours":250}]'::jsonb),
    (null, 'bakkie', 'Bakkie / LDV', '[
       {"task":"Engine oil + filter","interval_hours":null,"interval_months":6},
       {"task":"Major service","interval_months":12}]'::jsonb),
    (null, 'harvester', 'Harvester', '[
       {"task":"Pre-season service","interval_months":12},
       {"task":"Engine oil + filter","interval_hours":250}]'::jsonb),
    (null, 'pump_generator', 'Pump / Generator', '[
       {"task":"Oil + filter","interval_hours":200,"interval_months":12}]'::jsonb);

  -- == 12 machines across the Section 4.1 types ===================
  insert into machines
    (id, farm_id, name, type, make, model, year, serial_no, reg_no, meter_type,
     status, current_reading, current_reading_date, purchase_date, purchase_price_cents,
     supplier, location, notes) values
    ('20000000-0000-0000-0000-000000000001', v_farm, 'Groen John Deere', 'tractor', 'John Deere', '6120M', 2019, 'JD6120M-01', null, 'hours', 'active',   4820, current_date - 2,  '2019-03-10', 145000000, 'Senwes', 'Werkswinkel', 'Hoof trekker vir lande'),
    ('20000000-0000-0000-0000-000000000002', v_farm, 'Rooi Massey',      'tractor', 'Massey Ferguson', '385', 2012, 'MF385-02', null, 'hours', 'active',   9130, current_date - 5,  '2012-06-01', 62000000,  'Afgri', 'Stoor', null),
    ('20000000-0000-0000-0000-000000000003', v_farm, 'Ou Ford',          'tractor', 'Ford', '6610', 1998, 'FORD6610-03', null, 'hours', 'standby', 15600, current_date - 40, '2005-01-15', 18000000, null, 'Agterste skuur', 'Reserwe trekker'),
    ('20000000-0000-0000-0000-000000000004', v_farm, 'New Holland Groot','tractor', 'New Holland', 'T7.210', 2021, 'NHT7-04', null, 'hours', 'in_workshop', 2210, current_date - 1, '2021-09-20', 210000000, 'New Holland SA', 'Werkswinkel', 'Ingeboek, hidroulika lek'),
    ('20000000-0000-0000-0000-000000000005', v_farm, 'Claas Stroper',    'harvester', 'Claas', 'Tucano 450', 2018, 'CLAAS450-05', null, 'hours', 'active', 3450, current_date - 7, '2018-02-01', 380000000, 'Claas SA', 'Masjienstoor', 'Graanstroper'),
    ('20000000-0000-0000-0000-000000000006', v_farm, 'John Deere Stroper','harvester', 'John Deere', 'S660', 2015, 'JDS660-06', null, 'hours', 'active', 5120, current_date - 9, '2015-04-12', 295000000, 'Senwes', 'Masjienstoor', null),
    ('20000000-0000-0000-0000-000000000007', v_farm, 'Wit Toyota Bakkie','bakkie', 'Toyota', 'Hilux 2.4 GD-6', 2020, 'AHV-VIN-07', 'CA 123-456', 'km', 'active', 148300, current_date - 1, '2020-07-01', 48000000, 'Toyota', 'Werf', 'Plaasbakkie'),
    ('20000000-0000-0000-0000-000000000008', v_farm, 'Isuzu Bakkie',     'bakkie', 'Isuzu', 'D-Max 250', 2017, 'ISZ-VIN-08', 'CA 654-321', 'km', 'active', 210500, current_date - 3, '2017-11-05', 39000000, 'Isuzu', 'Werf', null),
    ('20000000-0000-0000-0000-000000000009', v_farm, 'Mercedes Trok',    'truck', 'Mercedes-Benz', 'Actros 2645', 2016, 'MB-VIN-09', 'CA 987-654', 'km', 'active', 385000, current_date - 6, '2016-08-20', 165000000, null, 'Werf', 'Vervoer graan/vee'),
    ('20000000-0000-0000-0000-000000000010', v_farm, 'Planter 8-ry',     'implement', 'John Deere', '1755', 2018, 'JD1755-10', null, 'none', 'active', null, null, '2018-08-01', 52000000, 'Senwes', 'Implementstoor', 'Planter, geen meter'),
    ('20000000-0000-0000-0000-000000000011', v_farm, 'Sproeier',         'implement', 'Hardi', 'Navigator 3000', 2019, 'HARDI-11', null, 'none', 'active', null, null, '2019-05-01', 41000000, 'Hardi', 'Implementstoor', 'Trekker-gedrewe spuit'),
    ('20000000-0000-0000-0000-000000000012', v_farm, 'Waterpomp Lister', 'pump_generator', 'Lister', 'HR2', 2014, 'LISTER-12', null, 'hours', 'active', 1980, current_date - 15, '2014-03-01', 3500000, null, 'Besproeiingsdam', 'Diesel waterpomp');

  -- Cost-centre / department (F10, FR-3.4) so the machines-list filters have data.
  update machines set
    cost_centre = case type when 'harvester' then 'CC-200'
                            when 'bakkie' then 'CC-300' when 'truck' then 'CC-300' else 'CC-100' end,
    department  = case type when 'bakkie' then 'Vervoer' when 'truck' then 'Vervoer'
                            when 'implement' then 'Lande' else 'Werkswinkel' end
  where farm_id = v_farm;

  -- == Meter reading history (last ~4 months) for metered machines =
  insert into meter_readings (farm_id, machine_id, reading, reading_date, source, by_user)
  select v_farm, m.id,
         greatest(0, m.current_reading - (g.n * (case when m.meter_type = 'km' then 850 else 45 end)))::numeric,
         (current_date - (g.n * 21))::date,
         (case when g.n = 0 then 'manual' when g.n % 2 = 0 then 'qr' else 'whatsapp' end)::meter_source,
         (case when g.n % 2 = 0 then v_op1 else v_manager end)
  from machines m
  cross join generate_series(0, 4) as g(n)
  where m.farm_id = v_farm and m.meter_type in ('hours','km') and m.current_reading is not null;

  -- == Service plan lines (some OK, some due-soon, one overdue) ====
  -- Engine oil (250h) for hours-metered machines
  insert into service_plan_lines
    (farm_id, machine_id, task, interval_hours, interval_months,
     last_done_reading, last_done_date, next_due_reading, next_due_date, status)
  select v_farm, m.id, 'Engine oil + filter', 250, 12,
         floor(m.current_reading/250)*250, current_date - 55,
         (floor(m.current_reading/250)+1)*250, current_date + 25,
         (case when (m.current_reading - floor(m.current_reading/250)*250) > 230 then 'due_soon' else 'ok' end)::service_line_status
  from machines m where m.farm_id = v_farm and m.meter_type = 'hours';

  -- Hydraulic/transmission (500h) for tractors
  insert into service_plan_lines
    (farm_id, machine_id, task, interval_hours, interval_months,
     last_done_reading, last_done_date, next_due_reading, next_due_date, status)
  select v_farm, m.id, 'Hydraulic / transmission service', 500, 24,
         floor(m.current_reading/500)*500, current_date - 120,
         (floor(m.current_reading/500)+1)*500, current_date + 60, 'ok'
  from machines m where m.farm_id = v_farm and m.type = 'tractor';

  -- Bakkie 6-monthly major service (one overdue for demo colour)
  insert into service_plan_lines
    (farm_id, machine_id, task, interval_hours, interval_months, last_done_date, next_due_date, status)
  values
    (v_farm, '20000000-0000-0000-0000-000000000007', 'Major service', null, 6, current_date - 200, current_date - 20, 'overdue'),
    (v_farm, '20000000-0000-0000-0000-000000000008', 'Major service', null, 6, current_date - 90,  current_date + 90, 'ok');

  -- == Faults (mix of open + resolved) ============================
  insert into faults (id, farm_id, machine_id, reported_by, reporter_name, description, category, urgency, status, created_at) values
    ('40000000-0000-0000-0000-000000000001', v_farm, '20000000-0000-0000-0000-000000000004', v_op1, 'Thabo', 'Hidroulika lek onder die masjien', 'hydraulic', 'limping', 'in_job', now() - interval '3 days'),
    ('40000000-0000-0000-0000-000000000002', v_farm, '20000000-0000-0000-0000-000000000001', v_op2, 'Sipho', 'Rook onder loading, verloor krag', 'noise', 'limping', 'resolved', now() - interval '35 days'),
    ('40000000-0000-0000-0000-000000000003', v_farm, '20000000-0000-0000-0000-000000000007', v_manager, 'Piet', 'Voorste band amper pap', 'tyre', 'can_work', 'open', now() - interval '1 day'),
    ('40000000-0000-0000-0000-000000000004', v_farm, '20000000-0000-0000-0000-000000000005', v_op1, 'Thabo', 'Stroper wil nie start nie', 'wont_start', 'stopped', 'open', now() - interval '6 hours'),
    ('40000000-0000-0000-0000-000000000005', v_farm, '20000000-0000-0000-0000-000000000002', v_op2, 'Sipho', 'Elektriese fout, ligte werk nie', 'electrical', 'can_work', 'resolved', now() - interval '70 days');

  -- == Job cards (insert unlocked, add lines, then approve/lock one) =
  insert into job_cards
    (id, farm_id, machine_id, created_from_fault_id, type, status, date_in, date_out,
     meter_reading, reported_problem, diagnosis, work_performed, recommendations,
     mechanic_user_id, workshop_id) values
    -- Completed 500h service on the Groen JD (resolved fault #2)
    ('30000000-0000-0000-0000-000000000001', v_farm, '20000000-0000-0000-0000-000000000001',
     '40000000-0000-0000-0000-000000000002', 'scheduled_service', 'completed',
     current_date - 34, current_date - 33, 4600,
     'Rook onder loading', 'Verstopte lugfilter + inspuiter diens', '500h diens gedoen; lugfilter vervang; inspuiters getoets',
     'Voorbande 50%, vervang voor planttyd', v_mech, v_workshop),
    -- Repair: Rooi Massey electrical (resolved fault #5)
    ('30000000-0000-0000-0000-000000000002', v_farm, '20000000-0000-0000-0000-000000000002',
     '40000000-0000-0000-0000-000000000005', 'repair', 'approved',
     current_date - 69, current_date - 68, 8950,
     'Ligte werk nie', 'Kortsluiting in kabelboom', 'Kabelboom herstel; sekerings vervang', null,
     v_mech, v_workshop),
    -- In-progress: New Holland hydraulic leak (fault #1)
    ('30000000-0000-0000-0000-000000000003', v_farm, '20000000-0000-0000-0000-000000000004',
     '40000000-0000-0000-0000-000000000001', 'repair', 'in_progress',
     current_date - 2, null, 2210,
     'Hidroulika lek', 'Besig om te ondersoek, vermoedelik seël', null, null, v_mech, v_workshop),
    -- Completed inspection: Claas pre-season
    ('30000000-0000-0000-0000-000000000004', v_farm, '20000000-0000-0000-0000-000000000005',
     null, 'inspection', 'completed', current_date - 20, current_date - 20, 3400,
     'Voor-seisoen inspeksie', 'Alles reg; klein slytasie op sny-onderdele', 'Volledige inspeksie', 'Hou dop: sny-onderdele', v_mech, v_workshop);

  insert into job_card_lines (farm_id, job_card_id, kind, description, part_no, qty, unit_cost_cents, hours, rate_cents) values
    -- JC1 parts + labour
    (v_farm, '30000000-0000-0000-0000-000000000001', 'part',   'Lugfilter', 'AF-2551', 1, 45000, null, null),
    (v_farm, '30000000-0000-0000-0000-000000000001', 'part',   'Enjinolie 18L', 'OIL-18', 1, 90000, null, null),
    (v_farm, '30000000-0000-0000-0000-000000000001', 'part',   'Oliefilter', 'OF-119', 2, 15000, null, null),
    (v_farm, '30000000-0000-0000-0000-000000000001', 'labour', 'Diens arbeid', null, null, null, 3.5, 45000),
    (v_farm, '30000000-0000-0000-0000-000000000001', 'other',  'Vervoer / uitroep', null, null, 35000, null, null),
    -- JC2 parts + labour
    (v_farm, '30000000-0000-0000-0000-000000000002', 'part',   'Sekering stel', null, 1, 8000, null, null),
    (v_farm, '30000000-0000-0000-0000-000000000002', 'labour', 'Elektriese herstel', null, null, null, 2.0, 45000),
    -- JC4 labour only
    (v_farm, '30000000-0000-0000-0000-000000000004', 'labour', 'Inspeksie', null, null, null, 1.5, 45000);

  -- Approve + lock JC2 (money/history is now tamper-evident)
  update job_cards
     set status = 'approved', approved_by = v_owner, approved_at = now() - interval '67 days', locked = true
   where id = '30000000-0000-0000-0000-000000000002';

  -- Link faults to the job card that handled them (the fault "trail", Scope §4.5)
  update faults set job_card_id = '30000000-0000-0000-0000-000000000001', resolved_at = now() - interval '33 days'
   where id = '40000000-0000-0000-0000-000000000002';
  update faults set job_card_id = '30000000-0000-0000-0000-000000000002', resolved_at = now() - interval '68 days'
   where id = '40000000-0000-0000-0000-000000000005';
  update faults set job_card_id = '30000000-0000-0000-0000-000000000003'
   where id = '40000000-0000-0000-0000-000000000001';   -- in_job, not yet resolved

  -- == Watch items (open, from job cards) =========================
  insert into watch_items (farm_id, machine_id, source_job_card_id, text, status) values
    (v_farm, '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Voorbande 50%, vervang voor planttyd', 'open'),
    (v_farm, '20000000-0000-0000-0000-000000000005', '30000000-0000-0000-0000-000000000004', 'Hou dop: stroper sny-onderdele slytasie', 'open');

  -- == A couple of attachment rows (placeholder URLs) =============
  insert into attachments (farm_id, parent_type, parent_id, kind, url, created_by) values
    (v_farm, 'machine', '20000000-0000-0000-0000-000000000001', 'photo', 'demo://groen-jd.jpg', v_owner),
    (v_farm, 'fault',   '40000000-0000-0000-0000-000000000004', 'photo', 'demo://stroper-fault.jpg', v_op1);

  -- == Fuel module demo (F4): tank, deliveries, per-machine draws ==
  -- Diesel at R21 a litre, as it was paid: it carries no VAT (20261230100000). The Groen John Deere series runs a steady
  -- ~12 L/hr then spikes to 19 L/hr (a possible leak/theft the anomaly engine flags);
  -- the Toyota bakkie shows a steady ~12 L/100km.
  insert into fuel_tanks (id, farm_id, name, capacity_l) values
    ('60000000-0000-0000-0000-000000000001', v_farm, 'Hoof dieseltenk', 10000);

  insert into fuel_deliveries (farm_id, tank_id, date, supplier, invoice_no, litres, cost_cents, price_per_l_cents, vat_rate_bps, by_user) values
    (v_farm, '60000000-0000-0000-0000-000000000001', current_date - 90, 'Senwes', 'INV-4471', 5000, 10500000, 2100, 0, v_owner),
    (v_farm, '60000000-0000-0000-0000-000000000001', current_date - 30, 'Senwes', 'INV-4620', 5000, 10500000, 2100, 0, v_owner);

  insert into fuel_issues (farm_id, tank_id, machine_id, date, litres, meter_reading, cost_cents, price_per_l_cents, vat_rate_bps, activity, by_user) values
    -- Groen John Deere (hours): ~12 L/hr baseline, final draw anomalous (19 L/hr).
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', current_date - 100, 1200, 4320, 2520000, 2100, 0, 'ploughing',  v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', current_date - 80,  1150, 4420, 2415000, 2100, 0, 'ploughing',  v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', current_date - 60,  1250, 4520, 2625000, 2100, 0, 'planting',   v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', current_date - 40,  1200, 4620, 2520000, 2100, 0, 'spraying',   v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', current_date - 20,  1180, 4720, 2478000, 2100, 0, 'harvesting', v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', current_date - 2,   1900, 4820, 3990000, 2100, 0, 'harvesting', v_op1),
    -- Wit Toyota Bakkie (km): steady ~12 L/100km.
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000007', current_date - 100,  300, 145000,   630000, 2100, 0, 'transport', v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000007', current_date - 80,    96, 145800,   201600, 2100, 0, 'transport', v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000007', current_date - 55,   100, 146600,   210000, 2100, 0, 'transport', v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000007', current_date - 25,    92, 147400,   193200, 2100, 0, 'transport', v_op1),
    (v_farm, '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000007', current_date - 1,    105, 148300,   220500, 2100, 0, 'transport', v_op1);

  -- Run the anomaly sweep once so the demo shows the flagged draw + a fuel_anomaly alert.
  perform app.enqueue_fuel_anomalies();

  -- == Parts catalogue + a service kit (F9) =======================
  -- A couple of GLOBAL (RR-seeded) parts + this farm's own parts; all money ex-VAT cents.
  insert into parts_catalogue (id, farm_id, part_no, description, supplier, category, typical_cost_cents, created_by) values
    ('70000000-0000-0000-0000-000000000001', null,   'JD-RE504836', 'John Deere oil filter',        'John Deere', 'filter', 32000,  v_mech),
    ('70000000-0000-0000-0000-000000000002', null,   'JD-RE509672', 'John Deere fuel filter',       'John Deere', 'filter', 41000,  v_mech),
    ('70000000-0000-0000-0000-000000000003', v_farm, 'OIL-15W40-20L','Engine oil 15W40 20L drum',   'Senwes',     'oil',    128000, v_mech),
    ('70000000-0000-0000-0000-000000000004', v_farm, 'HYD-68-20L',   'Hydraulic oil ISO 68 20L',    'Afgri',      'oil',    112000, v_mech);

  -- The 250h service kit for the Groen John Deere (parts BOM referencing catalogue rows).
  insert into service_kits (id, farm_id, machine_id, name, notes, created_by) values
    ('71000000-0000-0000-0000-000000000001', v_farm, '20000000-0000-0000-0000-000000000001', '250h diens-stel',
     'Enjinolie, oliefilter en brandstoffilter', v_mech);
  insert into service_kit_items (farm_id, service_kit_id, part_catalogue_id, part_no, description, qty, unit_cost_cents) values
    (v_farm, '71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000003', 'OIL-15W40-20L', 'Engine oil 15W40 20L drum', 1, 128000),
    (v_farm, '71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'JD-RE504836',   'John Deere oil filter',     1,  32000),
    (v_farm, '71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 'JD-RE509672',   'John Deere fuel filter',    1,  41000);

  -- == Partners directory (F12a) ==================================
  -- This farm's own partners only. These were GLOBAL suggestions once (farm_id null), which
  -- every farm sees, real customers included: demo data never goes where real farms look.
  insert into partners (farm_id, is_suggested, name, kind, phone, whatsapp, email, area, workshop_id, notes, created_by) values
    (v_farm, false, 'AgriParts Wholesale',   'parts_supplier',   '+27514440101', '+27514440101', 'sales@agriparts.example', 'Welkom',     null,        'Bulk filters, oils and belts', null),
    (v_farm, false, 'Vrystaat Auto Electric', 'auto_electrician', '+27514440202', '+27514440202', 'info@vsauto.example',     'Bloemfontein', null,      'Alternators, starters, wiring', null),
    (v_farm, false, 'Highway Towing 24/7',    'towing',           '+27824440303', '+27824440303', null,                      'N1 corridor', null,       'Heavy recovery, day and night', null),
    (v_farm, false, 'TJ Service & Repairs',   'mechanic',         '+27825550134', '+27825550134', 'tj@tjrepairs.example',    'Bothaville',  v_workshop, 'Our main mechanic, connected', v_owner),
    (v_farm, false, 'Bothaville Tyres',       'tyre',             '+27825550777', '+27825550777', 'shop@bvtyres.example',    'Bothaville',  null,       'Tractor + bakkie tyres',        v_owner);

  raise notice 'demo farm "Weltevrede Boerdery" seeded: 12 machines with histories + fuel + partners';
  -- == Checklist templates + a filled instance (F11) ==============
  -- A GLOBAL daily pre-use inspection (RR library) + a farm service sign-off, and one
  -- completed inspection on the Groen John Deere so the machine timeline + checklist
  -- list have real data.
  insert into checklist_templates (id, farm_id, machine_type, name, description, created_by) values
    ('72000000-0000-0000-0000-000000000001', null,   'tractor', 'Daily pre-use inspection', 'Walkaround before starting the tractor', v_mech),
    ('72000000-0000-0000-0000-000000000002', v_farm, 'tractor', 'Weltevrede diens-aftekening', 'Werkswinkel diens-kontrolelys', v_mech);

  insert into checklist_template_fields (id, template_id, farm_id, sort_order, field_type, label, required, help_text, config) values
    ('72100000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-000000000001', null, 0, 'section_break', 'Walkaround',          false, null, null),
    ('72100000-0000-0000-0000-000000000002', '72000000-0000-0000-0000-000000000001', null, 1, 'checkbox',      'Oil level OK',        true,  'Dipstick between min/max', null),
    ('72100000-0000-0000-0000-000000000003', '72000000-0000-0000-0000-000000000001', null, 2, 'checkbox',      'Coolant level OK',    true,  null, null),
    ('72100000-0000-0000-0000-000000000004', '72000000-0000-0000-0000-000000000001', null, 3, 'rating',        'Overall condition',   false, '1 = poor, 5 = excellent', '{"max":5}'::jsonb),
    ('72100000-0000-0000-0000-000000000005', '72000000-0000-0000-0000-000000000001', null, 4, 'number',        'Fuel level %',        false, null, null),
    ('72100000-0000-0000-0000-000000000006', '72000000-0000-0000-0000-000000000001', null, 5, 'photo',         'Damage photo',        false, 'Photograph any new damage', null),
    ('72100000-0000-0000-0000-000000000007', '72000000-0000-0000-0000-000000000001', null, 6, 'text',          'Notes',               false, null, null),
    ('72200000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-000000000002', v_farm, 0, 'checkbox',    'Filters vervang',     true,  null, null),
    ('72200000-0000-0000-0000-000000000002', '72000000-0000-0000-0000-000000000002', v_farm, 1, 'text',        'Werk gedoen',         false, null, null);

  -- The same rules 20261230130000 gives the library: a "No" is a problem, and so is a score below 3.
  update checklist_template_fields set fail_when = 'unchecked', fail_urgency = 'limping'
   where template_id = '72000000-0000-0000-0000-000000000001' and field_type = 'checkbox';
  update checklist_template_fields set fail_when = 'below', fail_threshold = 3, fail_urgency = 'limping'
   where template_id = '72000000-0000-0000-0000-000000000001' and field_type = 'rating';

  insert into checklist_instances (id, farm_id, machine_id, template_id, template_name, status, meter_reading, notes, performed_by, completed_at, created_by) values
    ('72300000-0000-0000-0000-000000000001', v_farm, '20000000-0000-0000-0000-000000000001',
     '72000000-0000-0000-0000-000000000001', 'Daily pre-use inspection', 'completed', 4820, 'Alles reg vir die dag', v_op1, now() - interval '2 days', v_op1);

  insert into checklist_instance_values (farm_id, instance_id, template_field_id, sort_order, field_type, label, value_text, notes) values
    (v_farm, '72300000-0000-0000-0000-000000000001', '72100000-0000-0000-0000-000000000001', 0, 'section_break', 'Walkaround',        null,   null),
    (v_farm, '72300000-0000-0000-0000-000000000001', '72100000-0000-0000-0000-000000000002', 1, 'checkbox',      'Oil level OK',      'true', null),
    (v_farm, '72300000-0000-0000-0000-000000000001', '72100000-0000-0000-0000-000000000003', 2, 'checkbox',      'Coolant level OK',  'true', null),
    (v_farm, '72300000-0000-0000-0000-000000000001', '72100000-0000-0000-0000-000000000004', 3, 'rating',        'Overall condition', '4',    'Klein olielekkasie dopgehou'),
    (v_farm, '72300000-0000-0000-0000-000000000001', '72100000-0000-0000-0000-000000000005', 4, 'number',        'Fuel level %',      '80',   null),
    (v_farm, '72300000-0000-0000-0000-000000000001', '72100000-0000-0000-0000-000000000007', 6, 'text',          'Notes',             'Bande reg', null);

  raise notice 'demo farm "Weltevrede Boerdery" seeded: 12 machines with histories + fuel';
  -- == Work requests (F12b), jobs sent to the TJ contractor ======
  -- One fresh request (awaiting the contractor), one already invoiced so the invoice
  -- flows into the machine's TCO via the 0311 sync trigger (no double-count).
  insert into work_requests (id, farm_id, machine_id, workshop_id, kind, status, priority, title, description, vat_rate_bps, created_by) values
    ('72000000-0000-0000-0000-000000000001', v_farm, '20000000-0000-0000-0000-000000000004', v_workshop, 'repair', 'requested', 'high',
     'Hidroulika lek', 'Lek onder die masjien, kom kyk asseblief', 1500, v_owner),
    ('72000000-0000-0000-0000-000000000002', v_farm, '20000000-0000-0000-0000-000000000005', v_workshop, 'inspection', 'invoiced', 'normal',
     'Voor-seisoen inspeksie', 'Volledige inspeksie voor stroopseisoen', 1500, v_manager);

  insert into work_request_events (farm_id, work_request_id, from_status, to_status, note, by_user) values
    (v_farm, '72000000-0000-0000-0000-000000000001', null, 'requested', 'Aangevra by TJ', v_owner),
    (v_farm, '72000000-0000-0000-0000-000000000001', 'requested', 'viewed', 'TJ het gesien', v_wstaff),
    (v_farm, '72000000-0000-0000-0000-000000000001', 'viewed', 'quoted', 'Kwotasie gestuur', v_wstaff),
    (v_farm, '72000000-0000-0000-0000-000000000002', null, 'requested', 'Aangevra by TJ', v_manager),
    (v_farm, '72000000-0000-0000-0000-000000000002', 'requested', 'completed', 'Inspeksie gedoen', v_wstaff),
    (v_farm, '72000000-0000-0000-0000-000000000002', 'completed', 'invoiced', 'Faktuur gestuur', v_wstaff);

  -- Request 1 is QUOTED (ex-VAT) and awaiting the owner's decision → shows in the F13
  -- activity inbox "Needs your action" and drives a `quote_awaiting` reminder.
  update work_requests set status = 'quoted', quote_amount_cents = 95000
   where id = '72000000-0000-0000-0000-000000000001';

  -- Request 2 is INVOICED: recording the invoice amount (ex-VAT) books a single 'invoice'
  -- cost_entry via 0311 and drives an `invoice_awaiting` reminder until the owner closes it.
  update work_requests set invoice_amount_cents = 180000
   where id = '72000000-0000-0000-0000-000000000002';

  raise notice 'demo farm "Weltevrede Boerdery" seeded: 12 machines with histories + fuel + partners + work requests + branded quotes/invoices';

  -- The farm's own billing identity (G2 · 0410). Without a VAT number and an address,
  -- an invoice raised against them over R5 000 is not a full tax invoice under VAT Act
  -- s20(4) and they cannot claim the input VAT back.
  update farms set
    trading_name    = 'Weltevrede Boerdery (Edms) Bpk',
    reg_number      = '2009/114872/07',
    vat_number      = '4310271884',
    billing_address = 'Plaas Weltevrede, Distrik Bothaville, Vrystaat 9660',
    billing_email   = 'rekeninge@weltevrede.example'
  where id = v_farm;

  -- == Budgets (G1 · FR-10.4), this-year spend targets so budget-vs-actual has colour ==
  -- A whole-farm all-category budget (comfortably under) + a tight JD parts budget (goes
  -- over from the completed 500h service) + a bakkie all-category budget.
  insert into budgets (farm_id, machine_id, category, period_type, period_start, period_end, amount_cents, created_by) values
    (v_farm, null,                                     null,    'year', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year' - interval '1 day')::date, 200000000, v_owner),
    (v_farm, '20000000-0000-0000-0000-000000000001',  'parts', 'year', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year' - interval '1 day')::date,    100000, v_owner),
    (v_farm, '20000000-0000-0000-0000-000000000007',  null,    'year', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year' - interval '1 day')::date,   3000000, v_manager);

  -- == Partner documents (F14/G2), TJ's own paperwork, on TJ's letterhead ==
  -- Six states, so every screen in the flow has something real:
  --   * a QUOTE waiting on the owner's yes (the farmer's "needs your decision" card);
  --   * an INVOICE part-paid (balance due, with a payment already recorded);
  --   * a DRAFT invoice TJ has not sent (the partner's own workspace);
  --   * an OLDER invoice, fully paid, so a statement has a balance to bring forward;
  --   * a CREDIT NOTE correcting an overcharge, the path AutoVault never had;
  --   * an invoice to a CLIENT-BOOK customer who is not on FleetWise at all.
  --
  -- Every one is built as a draft and then sent, because 0412 freezes the items the
  -- moment a document is issued, the same order the app enforces.
  insert into partner_documents
    (id, farm_id, workshop_id, machine_id, work_request_id, kind, status, source, number, subject,
     issue_date, due_date, vat_rate_bps, notes, terms, created_by, bill_to_reference) values
    ('74000000-0000-0000-0000-000000000001', v_farm, v_workshop, '20000000-0000-0000-0000-000000000004',
     '72000000-0000-0000-0000-000000000001', 'quote', 'draft', 'built', 'TJQ-0001',
     'Hidrouliese lek, New Holland', current_date - 2, current_date + 12, 1500,
     'Ons het die pyp voorraad. Kan Donderdag begin as julle ja sê.',
     'Payment strictly 30 days from invoice date.', v_wstaff, 'WB-2291'),
    ('74000000-0000-0000-0000-000000000002', v_farm, v_workshop, '20000000-0000-0000-0000-000000000005',
     '72000000-0000-0000-0000-000000000002', 'invoice', 'draft', 'built', 'TJI-0001',
     'Voor-seisoen inspeksie', current_date - 9, current_date + 21, 1500,
     'Dankie vir die werk.', 'Payment strictly 30 days from invoice date.', v_wstaff, null),
    ('74000000-0000-0000-0000-000000000003', v_farm, v_workshop, '20000000-0000-0000-0000-000000000001',
     null, 'invoice', 'draft', 'built', 'TJI-0002',
     '500-uur diens, John Deere', current_date, current_date + 30, 1500,
     null, 'Payment strictly 30 days from invoice date.', v_wstaff, null),
    -- Last month, settled in full: this is what makes the statement's opening balance
    -- and its "received" line demonstrate anything.
    ('74000000-0000-0000-0000-000000000004', v_farm, v_workshop, '20000000-0000-0000-0000-000000000002',
     null, 'invoice', 'draft', 'built', 'TJI-0000',
     'Battery en kabels', current_date - 55, current_date - 25, 1500,
     null, 'Payment strictly 30 days from invoice date.', v_wstaff, null);

  -- Lines. Totals are NEVER typed, the 0381 triggers roll them up from these rows.
  insert into partner_document_lines (farm_id, document_id, sort_order, kind, part_no, description, qty, unit_price_cents) values
    (v_farm, '74000000-0000-0000-0000-000000000001', 0, 'part',   'HYD-3341', 'Hidrouliese hoëdrukpyp',      1,   142000),
    (v_farm, '74000000-0000-0000-0000-000000000001', 1, 'part',   'SEAL-88',  'Seëlstel',                     2,    18500),
    (v_farm, '74000000-0000-0000-0000-000000000001', 2, 'labour', null,       'Arbeid, uitbou en inbou',   4.5,    52000),
    (v_farm, '74000000-0000-0000-0000-000000000002', 0, 'labour', null,       'Volledige inspeksie',          6,    52000),
    (v_farm, '74000000-0000-0000-0000-000000000002', 1, 'other',  null,       'Reiskoste, Bothaville',       1,    45000),
    (v_farm, '74000000-0000-0000-0000-000000000003', 0, 'part',   'JD-500SVC','500-uur dienstel',             1,   238000),
    (v_farm, '74000000-0000-0000-0000-000000000003', 1, 'labour', null,       'Arbeid, 500-uur diens',       5,    52000),
    (v_farm, '74000000-0000-0000-0000-000000000004', 0, 'part',   'BAT-650',  'Battery 650CCA',               1,   185000),
    (v_farm, '74000000-0000-0000-0000-000000000004', 1, 'labour', null,       'Arbeid, inbou',               1,    52000);

  -- Now issue them. (TJI-0002 stays a draft: a partner pricing a job in private.)
  update partner_documents set status = 'sent', sent_at = now() - interval '2 days'
   where id = '74000000-0000-0000-0000-000000000001';
  update partner_documents set status = 'sent', sent_at = now() - interval '9 days'
   where id = '74000000-0000-0000-0000-000000000002';
  update partner_documents set status = 'sent', sent_at = now() - interval '55 days'
   where id = '74000000-0000-0000-0000-000000000004';

  -- A part payment on TJI-0001 (balance due), and TJI-0000 settled in full.
  insert into partner_payments (farm_id, document_id, amount_cents, paid_on, method, reference, recorded_by) values
    (v_farm, '74000000-0000-0000-0000-000000000002', 200000, current_date - 3, 'eft', 'TJI-0001', v_owner);
  insert into partner_payments (farm_id, document_id, amount_cents, paid_on, method, reference, recorded_by)
  select v_farm, '74000000-0000-0000-0000-000000000004', total_cents, current_date - 30, 'eft', 'TJI-0000', v_owner
    from partner_documents where id = '74000000-0000-0000-0000-000000000004';

  -- == A correction, done properly (G2) =====================================
  -- TJ over-billed the travel on TJI-0001 and credits it back. The invoice is untouched
  --, it is a record of what the farmer was told they owed, and the farm's cost ledger
  -- carries BOTH entries, so the history shows what was billed and what came off.
  insert into partner_documents
    (id, farm_id, workshop_id, machine_id, kind, status, source, number, subject,
     corrects_document_id, issue_date, vat_rate_bps, created_by) values
    ('74000000-0000-0000-0000-000000000005', v_farm, v_workshop, '20000000-0000-0000-0000-000000000005',
     'credit_note', 'draft', 'built', 'TJC-0001', 'Reiskoste dubbel gehef',
     '74000000-0000-0000-0000-000000000002', current_date - 4, 1500, v_wstaff);
  insert into partner_document_lines (farm_id, document_id, sort_order, kind, description, qty, unit_price_cents) values
    (v_farm, '74000000-0000-0000-0000-000000000005', 0, 'other', 'Reiskoste, dubbel gehef', 1, 45000);
  update partner_documents set status = 'sent', sent_at = now() - interval '4 days'
   where id = '74000000-0000-0000-0000-000000000005';

  -- == The partner's own client book (F15) =================================
  -- Three states so the whole flow demos: a farm already connected, one that has been
  -- asked and has not answered, and one that is not on FleetWise at all (with the
  -- notebook vehicles that would be copied across if they ever joined).
  insert into partner_clients (id, workshop_id, name, contact_name, phone, whatsapp, email, link_status, farm_id, linked_at, notes) values
    ('76000000-0000-0000-0000-000000000001', v_workshop, 'Weltevrede Boerdery', 'Oom Danie',
     '+27823334455', '+27823334455', 'danie@weltevrede.example', 'linked', v_farm, now() - interval '4 months',
     'Groot kliënt. Diens al hul trekkers.'),
    ('76000000-0000-0000-0000-000000000002', v_workshop, 'Kleinfontein Trust', 'Marius',
     '+27824445566', '+27824445566', 'marius@kleinfontein.example', 'requested', null, null,
     'Gevra om te koppel, wag nog.'),
    ('76000000-0000-0000-0000-000000000003', v_workshop, 'Van Wyk Vervoer', 'Hennie',
     '+27825556677', '+27825556677', 'hennie@vanwyk.example', 'unlinked', null, null,
     'Nie op FleetWise nie. Ons hou hul rekords hier.');

  -- Billing details on the client who is not on FleetWise, so the invoice below is a
  -- proper tax invoice and their agreed terms are not retyped every time (G2 · 0410).
  update partner_clients set
    trading_name       = 'Van Wyk Vervoer BK',
    reg_number         = '2014/220398/23',
    vat_number         = '4550118826',
    address            = 'Hoofstraat 41, Bothaville 9660',
    payment_terms_days = 14
  where id = '76000000-0000-0000-0000-000000000003';

  -- An invoice to that customer. `farm_id` is null: nobody on FleetWise is a party to it,
  -- it books no farm cost, and before 0410 a partner simply could not raise it, which is
  -- what forced them to keep a second system running alongside ours.
  insert into partner_documents
    (id, farm_id, partner_client_id, workshop_id, kind, status, source, number, subject,
     issue_date, due_date, vat_rate_bps, terms, created_by) values
    ('74000000-0000-0000-0000-000000000006', null, '76000000-0000-0000-0000-000000000003',
     v_workshop, 'invoice', 'draft', 'built', 'TJI-0003', 'Remstelsel, Isuzu sleepwa',
     current_date - 21, current_date - 7, 1500, 'Payment strictly 14 days from invoice date.', v_wstaff);
  insert into partner_document_lines (document_id, sort_order, kind, part_no, description, qty, unit_price_cents) values
    ('74000000-0000-0000-0000-000000000006', 0, 'part',   'BRK-2200', 'Remvoerstel',       2,  67500),
    ('74000000-0000-0000-0000-000000000006', 1, 'labour', null,       'Arbeid, remwerk',  3,  52000);
  update partner_documents set status = 'sent', sent_at = now() - interval '21 days'
   where id = '74000000-0000-0000-0000-000000000006';

  -- A one-time customer, with no record anywhere. This is the walk-in job: type who it
  -- is for and bill it, without filing a customer first.
  insert into partner_documents
    (id, farm_id, partner_client_id, workshop_id, kind, status, source, number, subject,
     issue_date, due_date, vat_rate_bps, bill_to_name, bill_to_phone, created_by) values
    ('74000000-0000-0000-0000-000000000007', null, null, v_workshop, 'invoice', 'draft', 'built',
     'TJI-0004', 'Noodherstel langs die pad', current_date - 1, current_date + 13, 1500,
     'JP Nel', '+27829998877', v_wstaff);
  insert into partner_document_lines (document_id, sort_order, kind, description, qty, unit_price_cents) values
    ('74000000-0000-0000-0000-000000000007', 0, 'labour', 'Uitroep en herstel', 2, 65000);
  update partner_documents set status = 'sent', sent_at = now() - interval '1 day'
   where id = '74000000-0000-0000-0000-000000000007';

  update partner_clients set requested_at = now() - interval '6 days'
   where id = '76000000-0000-0000-0000-000000000002';

  insert into partner_client_vehicles (workshop_id, client_id, name, make, model, reg_no, year, notes) values
    (v_workshop, '76000000-0000-0000-0000-000000000003', 'Hennie se Hilux', 'Toyota', 'Hilux 2.8 GD-6', 'JXR 118 FS', 2019, 'Diens elke 10 000 km'),
    (v_workshop, '76000000-0000-0000-0000-000000000003', 'Wit Isuzu trok',  'Isuzu',  'FTR 850',        'KLM 442 FS', 2016, 'Rem-probleem in Maart reggemaak'),
    (v_workshop, '76000000-0000-0000-0000-000000000002', 'Kleinfontein JD', 'John Deere', '6110M',      null,         2020, null);

  -- == Downtime (G1 · §23), the New Holland went into the workshop 12 days ago. The
  --    downtime engine (0361) reconstructs days-down from this status-change audit row.
  insert into audit_log (farm_id, entity, entity_id, action, diff, at) values
    (v_farm, 'machines', '20000000-0000-0000-0000-000000000004', 'update',
     jsonb_build_object('old', jsonb_build_object('status','active'), 'new', jsonb_build_object('status','in_workshop')),
     now() - interval '12 days');

  -- Test, all of it: the farm, its workshop and every account in them.
  update farms set is_test = true where id = v_farm;
  update workshops set is_test = true where id = v_workshop;
  update users set is_test = true where farm_id = v_farm or workshop_id = v_workshop;
  perform set_config('app.test_fence', '', true);
end
$seed$;