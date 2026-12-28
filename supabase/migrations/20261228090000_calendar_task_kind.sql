-- Tasks and reminders on the calendar (28 Dec 2026, open request 47: "being able to add tasks or
-- reminders etc on the calendar page").
--
-- The calendar's item kind gets 'task' in a file of its own: Postgres refuses a new enum value used
-- in the transaction that added it ("unsafe use of new value"), and 20261228120000 uses it.
alter type public.calendar_item_kind add value if not exists 'task';
