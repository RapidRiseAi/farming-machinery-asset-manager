-- More of what has a date on the calendar (28 Dec 2026, open request 48): a planned trip, the last day to
-- name a driver on a fine, a warranty's last day, and an invoice's due date. The kinds in a file of their
-- own: Postgres refuses an enum value in the transaction that adds it.
alter type public.calendar_item_kind add value if not exists 'trip';
alter type public.calendar_item_kind add value if not exists 'fine_deadline';
alter type public.calendar_item_kind add value if not exists 'warranty_end';
alter type public.calendar_item_kind add value if not exists 'invoice_due';
