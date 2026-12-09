-- "Service" as a kind of work a business asks a contractor for (9 Dec 2026).
--
-- The kinds were repair, quote, inspection, parts and other. The most common thing a farm
-- or fleet sends a mechanic, a routine service, had to be filed as "other" or "inspection",
-- and a mechanic's dashboard (focus: repair and inspection) then hid the "other" ones.
-- Found driving the live test partner. On its own in this file: Postgres refuses a new
-- enum value used in the same transaction that adds it.
alter type public.work_request_kind add value if not exists 'service' after 'repair';
