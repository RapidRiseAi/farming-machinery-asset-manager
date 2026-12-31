/**
 * Days and months as strings, and nothing else (28 Dec 2026): out of lib/calendar.ts, which reads the dictionaries,
 * so the calendar in the browser can count days without fetching every word of the app.
 *
 * `YYYY-MM-DD` throughout, never `Date`: a calendar built on `Date` picks up the server's timezone and moves a
 * service due on the 1st to the 30th for anybody west of it.
 */

/** The language a day is written in: "2 Dec 2026", "2 Des. 2026". English for South Africa says "02 Dec 2026", with a nought nobody says. */
export const dateTag = (locale: string): string => (locale.startsWith("af") ? "af-ZA" : "en-GB");

/**
 * A time as a time box sends it ("2026-12-29T14:00", no zone) to the moment it means in South Africa. Stored as it was, it
 * was read as UTC: a trip planned for 07:00 told its driver 09:00 (28 Dec 2026). South Africa is +02:00 all year. Null for
 * nothing, or for what is not a time.
 */
export function typedTimeIso(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return null;
  const at = new Date(`${value}+02:00`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The other way round: a moment as a time box holds it, "2026-11-30T05:59" by the South African clock. */
export function timeBox(at: string | Date): string {
  return new Date(new Date(at).getTime() + 2 * 3_600_000).toISOString().slice(0, 16);
}

/** Is this a `YYYY-MM` we can work with? Anything else falls back to the current month. */
export function isMonth(value: string | null | undefined): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** Is this a real `YYYY-MM-DD`? The 31st of February is not. */
export function isDay(value: string | null | undefined): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !isMonth(value.slice(0, 7))) return false;
  const d = Number(value.slice(8));
  return d >= 1 && d <= daysInMonth(value.slice(0, 7));
}

/** Days in a month, without constructing a single Date in the server's timezone. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

/** The first and last day of a month, as `YYYY-MM-DD`. */
export function monthRange(month: string): { from: string; to: string } {
  return { from: `${month}-01`, to: `${month}-${String(daysInMonth(month)).padStart(2, "0")}` };
}

/** The month before or after, wrapping the year. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + by;
  const year = Math.floor(total / 12);
  const mon = (total % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(mon).padStart(2, "0")}`;
}

/**
 * Which weekday a day falls on, 0 = Monday.
 *
 * Zeller's congruence rather than `new Date(...).getDay()`: the point of this module is
 * that no server timezone can shift a date, and constructing a Date here would reintroduce
 * exactly that.
 */
export function weekdayIndex(day: string): number {
  let [y, m, d] = day.split("-").map(Number);
  if (m < 3) {
    m += 12;
    y -= 1;
  }
  const k = y % 100;
  const j = Math.floor(y / 100);
  // Zeller gives 0 = Saturday. Shift so 0 = Monday.
  const h =
    (d + Math.floor((13 * (m + 1)) / 5) + k + Math.floor(k / 4) + Math.floor(j / 4) + 5 * j) % 7;
  return (h + 5) % 7;
}

/** How many blank cells sit before the 1st in a Monday-first grid. */
export function leadingBlanks(month: string): number {
  return weekdayIndex(`${month}-01`);
}

/** The day `by` days after this one (before, when negative). */
export function shiftDay(day: string, by: number): string {
  let month = day.slice(0, 7);
  let d = Number(day.slice(8)) + by;
  while (d < 1) {
    month = shiftMonth(month, -1);
    d += daysInMonth(month);
  }
  while (d > daysInMonth(month)) {
    d -= daysInMonth(month);
    month = shiftMonth(month, 1);
  }
  return `${month}-${String(d).padStart(2, "0")}`;
}

/** The same day `by` months on. The 31st becomes the last day of a shorter month, as Postgres counts it. */
export function shiftDayByMonths(day: string, by: number): string {
  const month = shiftMonth(day.slice(0, 7), by);
  return `${month}-${String(Math.min(Number(day.slice(8)), daysInMonth(month))).padStart(2, "0")}`;
}

/** Every day of the month in order, so the agenda can skip the empty ones. */
export function monthDays(month: string): string[] {
  const n = daysInMonth(month);
  const out: string[] = [];
  for (let d = 1; d <= n; d += 1) out.push(`${month}-${String(d).padStart(2, "0")}`);
  return out;
}

/** Every day a month's page shows: whole weeks from a Monday, so the days either side fill the corners. */
export function gridDays(month: string): string[] {
  const { from, to } = monthRange(month);
  const out: string[] = [];
  for (let d = shiftDay(from, -weekdayIndex(from)); d <= to || weekdayIndex(d) !== 0; d = shiftDay(d, 1)) out.push(d);
  return out;
}

/** The first and last day whose items a month's page may show: its own grid and the months either side. */
export function windowRange(month: string): { from: string; to: string } {
  const before = gridDays(shiftMonth(month, -1));
  const after = gridDays(shiftMonth(month, 1));
  return { from: before[0], to: after[after.length - 1] };
}

/**
 * The days ahead a repeating task will come round on, between two days, its own day left out.
 *
 * Only the next one is a row in the database (the one after it is made when that one is ticked off), so a
 * month ahead looked empty of work that comes every week. Counted from the task's own day each time, and never
 * in the past, exactly as the database makes the next one (app.calendar_task_after, 20261228120000).
 */
export function repeatDays(task: { due_date: string; repeat: string }, from: string, to: string, today: string): string[] {
  const step = (n: number) =>
    task.repeat === "daily" ? shiftDay(task.due_date, n)
      : task.repeat === "weekly" ? shiftDay(task.due_date, 7 * n)
        : task.repeat === "monthly" ? shiftDayByMonths(task.due_date, n)
          : shiftDayByMonths(task.due_date, 12 * n);
  if (!["daily", "weekly", "monthly", "yearly"].includes(task.repeat)) return [];
  const out: string[] = [];
  for (let n = 1; n <= 1500; n += 1) {
    const day = step(n);
    if (day > to) break;
    if (day >= from && day >= today) out.push(day);
  }
  return out;
}

/** The day a "new" form should open for, from an address like `/jobcards?new=1&on=2026-12-30`, or null. */
export function newOn(sp: { new?: string; on?: string }): string | null {
  return sp.new === "1" && isDay(sp.on) ? sp.on : null;
}
