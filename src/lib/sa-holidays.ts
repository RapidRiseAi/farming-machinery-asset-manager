/**
 * South Africa's public holidays, for the calendar (28 Dec 2026, open request 48): a service booked for a day
 * the workshop is closed is a wasted trip.
 *
 * The twelve of the Public Holidays Act, 1994, worked out from the date alone. A holiday on a Sunday moves to the
 * Monday after it, unless that Monday is a holiday already (26 December after a Sunday Christmas). One-off
 * holidays the President declares (an election day) are not here: nothing in a rule says when they are.
 *
 * Pure string dates, for the reason lib/days.ts gives.
 */
import { shiftDay, weekdayIndex } from "@/lib/days";

export const SA_HOLIDAYS = [
  "newYear", "humanRights", "goodFriday", "familyDay", "freedom", "workers",
  "youth", "women", "heritage", "reconciliation", "christmas", "goodwill",
] as const;
export type SaHoliday = (typeof SA_HOLIDAYS)[number];

const FIXED: Record<string, SaHoliday> = {
  "01-01": "newYear", "03-21": "humanRights", "04-27": "freedom", "05-01": "workers", "06-16": "youth",
  "08-09": "women", "09-24": "heritage", "12-16": "reconciliation", "12-25": "christmas", "12-26": "goodwill",
};

/** Easter Sunday (Gregorian, the anonymous algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The holiday a day is in its own right. */
function onTheDay(day: string): SaHoliday | null {
  const fixed = FIXED[day.slice(5)];
  if (fixed) return fixed;
  const easter = easterSunday(Number(day.slice(0, 4)));
  if (day === shiftDay(easter, -2)) return "goodFriday";
  if (day === shiftDay(easter, 1)) return "familyDay";
  return null;
}

/** The public holiday on a day, the Monday after a Sunday holiday included, or null. */
export function publicHoliday(day: string): SaHoliday | null {
  const own = onTheDay(day);
  if (own) return own;
  return weekdayIndex(day) === 0 ? onTheDay(shiftDay(day, -1)) : null;
}
