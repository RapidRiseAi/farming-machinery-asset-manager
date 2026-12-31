/**
 * What the calendar counts, and which services stand with today's work (30 Dec 2026). On its own, with only types
 * imported, because the board counts in the browser.
 */
import type { BoardEntry } from "@/lib/calendar-board";
import { shiftDay } from "@/lib/days";

export type MonthCounts = {
  /** Every row the month's own list shows: a repeating task once for each day it comes round. */
  rows: number;
  late: number;
  /** Still to come, from today on. An open job card of three weeks ago is not "coming up". */
  ahead: number;
};

export function monthCounts(entries: readonly BoardEntry[], month: string, today: string): MonthCounts {
  const inMonth = entries.filter((e) => e.day.startsWith(month));
  return {
    rows: inMonth.length,
    late: inMonth.filter((e) => e.state === "overdue").length,
    ahead: inMonth.filter((e) => e.day >= today && e.state !== "overdue" && !e.done).length,
  };
}

type ServiceLine = { status: string; next_due_date: string | null };

/**
 * Is it the meter that makes this service due, or due soon? Then no day on the calendar says so. A service can have a
 * date as well: "every 250 hours or a year" was 127 hours over while its date was next August, and the calendar left it
 * out. `app.recalc_machine_service` sets the status from whichever comes first; what the date does not explain is the meter.
 */
export function dueByMeter(line: ServiceLine, today: string, soonDays: number): boolean {
  if (line.status !== "overdue" && line.status !== "due_soon") return false;
  if (!line.next_due_date) return true;
  return line.next_due_date > (line.status === "overdue" ? today : shiftDay(today, soonDays));
}
