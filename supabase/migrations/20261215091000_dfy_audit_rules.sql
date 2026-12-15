-- Who may read the audit rows of the Done-for-You quote tables (15 December 2026).
--
-- 20261212190000 and 20261213192940 added admin_dfy_quotes and admin_dfy_prices with audit
-- triggers but no rule in app.audit_table_rules, so audit_redaction.sql fails ("decide farm or
-- rapid_rise in a migration, see 20261028090000"). It sat unrun behind farm_closure.sql, red on
-- CI since 13 Dec. Both are Rapid Rise's own sales records (a quote for a prospect, the price
-- list), so their history is Rapid Rise's to read, never a business's.

insert into app.audit_table_rules (table_name, scope, reason) values
  ('admin_dfy_quotes', 'rapid_rise', 'Rapid Rise''s own Done-for-You quotes for prospects'),
  ('admin_dfy_prices', 'rapid_rise', 'Rapid Rise''s own Done-for-You price list and its revisions')
on conflict (table_name) do nothing;
