/**
 * How long a contractor keeps access to a farm (20261208150000).
 *
 * The farm chooses; the database enforces the one rule that matters: a contractor that is not
 * an approved FLEETWISE partner gets at most seven days at a time (`app.workshop_link_cap_access`),
 * so a longer choice for such a contractor is quietly shortened to seven days there, and the
 * screen then shows the real end. These helpers only turn the choice into a date and back.
 */

/** The choices offered, in days. "Until I end it" is the empty value. */
export const ACCESS_DAY_CHOICES = [1, 3, 7, 30, 90] as const;

/** The longest a contractor without a FLEETWISE partner account may be given at a time. */
export const CONTRACTOR_MAX_DAYS = 7;

/** What a new link offers unless the farm picks otherwise. */
export const DEFAULT_ACCESS_DAYS = 7;

/** The form value for "until I end it". */
export const ACCESS_NO_END = "none";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The farm's choice from a form: a whole number of days from the list, or null for no end.
 * Anything else is "bad", so a hand-edited value is refused rather than guessed at. A missing
 * field is the default, which keeps an older open page's form (without the picker) working.
 */
export function parseAccessDays(raw: FormDataEntryValue | null | undefined): number | null | "bad" {
  if (raw == null || raw === "") return DEFAULT_ACCESS_DAYS;
  const value = String(raw).trim();
  if (value === ACCESS_NO_END) return null;
  if (!/^\d{1,4}$/.test(value)) return "bad";
  const days = Number(value);
  return (ACCESS_DAY_CHOICES as readonly number[]).includes(days) ? days : "bad";
}

/** The end of access for a choice made now: null means no end. */
export function accessUntilFrom(days: number | null, now: Date = new Date()): string | null {
  if (days == null) return null;
  return new Date(now.getTime() + days * DAY_MS).toISOString();
}

/**
 * Whole days left, rounded up, so access ending in five hours reads "1 day left" rather than
 * "0". Null for no end; 0 once the end has passed.
 */
export function daysLeft(until: string | null | undefined, now: Date = new Date()): number | null {
  if (!until) return null;
  const ms = new Date(until).getTime() - now.getTime();
  if (Number.isNaN(ms)) return null;
  return ms <= 0 ? 0 : Math.ceil(ms / DAY_MS);
}
