-- 20261230130000_ready_made_checks_report_problems.sql
-- FLEETWISE's own ready-made checklist asks "Oil level OK" and "Coolant level OK" and did nothing with a "No"
-- (30 December 2026): its questions have no rule, because rules (20260920110000) came after it was written. On 12
-- December a driver filled it in with both at "No" and a condition of 2 out of 5, and nobody was told.
--
-- Its yes or no questions now report a problem on "No", and its score below 3. Only FLEETWISE's own lists: what a
-- business wrote itself says what that business chose. A copy a business makes from now on takes the rules along.

update public.checklist_template_fields f
   set fail_when = 'unchecked', fail_urgency = 'limping'
  from public.checklist_templates t
 where t.id = f.template_id
   and t.farm_id is null
   and f.farm_id is null
   and f.field_type = 'checkbox'
   and f.fail_when is null;

update public.checklist_template_fields f
   set fail_when = 'below', fail_threshold = 3, fail_urgency = 'limping'
  from public.checklist_templates t
 where t.id = f.template_id
   and t.farm_id is null
   and f.farm_id is null
   and f.field_type = 'rating'
   and f.fail_when is null;

-- A walk-round for anything that drives on a road. The one ready-made list was for a tractor, so a business of trucks,
-- bakkies or buses opened Checklists and found nothing that fits what it runs.
insert into public.checklist_templates (id, farm_id, machine_type, name, description)
select 'c4ec0000-0000-4000-8000-000000000001', null, null, 'Before you drive', 'A walk round the vehicle before the first trip of the day'
 where not exists (select 1 from public.checklist_templates where id = 'c4ec0000-0000-4000-8000-000000000001');

insert into public.checklist_template_fields (id, template_id, farm_id, sort_order, field_type, label, required, fail_when, fail_urgency)
select v.id::uuid, 'c4ec0000-0000-4000-8000-000000000001', null, v.sort_order, v.field_type, v.label, v.field_type = 'checkbox', v.fail_when, v.fail_urgency::public.fault_urgency
  from (values
    ('c4ec0000-0000-4000-8000-000000000011', 0, 'checkbox', 'Tyres and wheel nuts look right',        'unchecked', 'stopped'),
    ('c4ec0000-0000-4000-8000-000000000012', 1, 'checkbox', 'Lights, indicators and hooter work',     'unchecked', 'limping'),
    ('c4ec0000-0000-4000-8000-000000000013', 2, 'checkbox', 'Brakes feel right, no warning lights',   'unchecked', 'stopped'),
    ('c4ec0000-0000-4000-8000-000000000014', 3, 'checkbox', 'Oil and coolant are full, nothing leaks', 'unchecked', 'limping'),
    ('c4ec0000-0000-4000-8000-000000000015', 4, 'checkbox', 'Windscreen, mirrors and wipers are whole', 'unchecked', 'limping'),
    ('c4ec0000-0000-4000-8000-000000000016', 5, 'checkbox', 'Licence disc is valid',                  'unchecked', 'limping'),
    ('c4ec0000-0000-4000-8000-000000000017', 6, 'photo',    'Photo of any damage',                    null, null),
    ('c4ec0000-0000-4000-8000-000000000018', 7, 'text',     'Anything else to report?',               null, null)
  ) as v(id, sort_order, field_type, label, fail_when, fail_urgency)
 where not exists (select 1 from public.checklist_template_fields f where f.id = v.id::uuid);
