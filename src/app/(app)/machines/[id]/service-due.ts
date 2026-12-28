/**
 * What a service-plan line means to a person standing next to the machine: how far
 * overdue it is, or when it falls due, in the machine's own unit and a date a person
 * reads. The Servicing tab and the machine header both say it, so it is worked out once.
 *
 * Plain module (no "use client"), so a Server Component may call it.
 */
import { t, type Lang } from "@/lib/i18n";
import { daysAgo, meterReading, shortDate } from "@/lib/format";

export type DueLine = {
  task: string;
  status: string;
  interval_hours: number | null;
  interval_months: number | null;
  next_due_reading: number | null;
  next_due_date: string | null;
};

const STATUS_RANK: Record<string, number> = { overdue: 0, due_soon: 1, ok: 2 };

/**
 * How much of its interval a line has left, as a fraction (negative once it is past
 * due). Hours and days cannot be compared directly, a share of each interval can.
 */
function headroom(line: DueLine, currentReading: number | null, now: Date): number {
  let best = Number.POSITIVE_INFINITY;
  if (line.next_due_reading != null && currentReading != null) {
    const span = line.interval_hours && line.interval_hours > 0 ? line.interval_hours : 1;
    best = Math.min(best, (line.next_due_reading - currentReading) / span);
  }
  if (line.next_due_date) {
    const days = daysAgo(line.next_due_date, now);
    if (days != null) {
      const span = line.interval_months && line.interval_months > 0 ? line.interval_months * 30 : 30;
      best = Math.min(best, -days / span);
    }
  }
  return best;
}

/** The line that needs attention first: worst status, then the least headroom left. */
export function worstServiceLine<T extends DueLine>(
  lines: T[],
  currentReading: number | null,
  now: Date = new Date(),
): T | null {
  if (lines.length === 0) return null;
  return [...lines].sort((a, b) => {
    const rank = (STATUS_RANK[a.status] ?? 3) - (STATUS_RANK[b.status] ?? 3);
    if (rank !== 0) return rank;
    return headroom(a, currentReading, now) - headroom(b, currentReading, now);
  })[0];
}

/**
 * One sentence for a line: "Overdue by 500 hours (due at 3 500 hours)", "Overdue since
 * 4 Jun 2026", "Due in 38 hours or by 4 Jun 2027", "Due by 4 Jun 2027". Null when the
 * line has no due point yet (nothing recorded as last done).
 */
export function serviceDueText(
  line: DueLine,
  currentReading: number | null,
  meterType: string,
  locale: Lang,
  now: Date = new Date(),
): string | null {
  const readingLeft =
    line.next_due_reading != null && currentReading != null ? line.next_due_reading - currentReading : null;
  const daysPast = line.next_due_date ? daysAgo(line.next_due_date, now) : null;
  const dueAt = line.next_due_reading != null ? meterReading(line.next_due_reading, meterType, locale) : null;
  const dueDate = line.next_due_date ? shortDate(line.next_due_date, locale) : null;

  if (readingLeft != null && readingLeft < 0 && dueAt) {
    return t("machine.dueOverdueBy", locale)
      .replace("{amount}", meterReading(-readingLeft, meterType, locale))
      .replace("{at}", dueAt);
  }
  if (daysPast != null && daysPast > 0 && dueDate) {
    return t("machine.dueOverdueSince", locale).replace("{date}", dueDate);
  }
  const amount = readingLeft != null ? meterReading(readingLeft, meterType, locale) : null;
  if (amount && dueDate) {
    return t("machine.dueInOrBy", locale).replace("{amount}", amount).replace("{date}", dueDate);
  }
  if (amount) return t("machine.dueIn", locale).replace("{amount}", amount);
  if (dueDate) return t("machine.dueBy", locale).replace("{date}", dueDate);
  if (dueAt) return t("machine.dueAt", locale).replace("{at}", dueAt);
  return null;
}

/**
 * How far the meter moves on an ordinary day (28 Dec 2026, open request 47), read as the parts
 * shortfall reads it (app.stock_commitment): the readings of the last 90 days, at least two of them
 * a week or more apart. Null when there is not enough to say.
 */
export function usualPerDay(readings: { reading: number; reading_date: string }[], today: string): number | null {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10);
  const recent = readings.filter((r) => r.reading_date >= from && r.reading_date <= today && Number.isFinite(Number(r.reading)));
  if (recent.length < 2) return null;
  const dates = recent.map((r) => r.reading_date).sort();
  const values = recent.map((r) => Number(r.reading));
  const days = (Date.parse(`${dates[dates.length - 1]}T00:00:00Z`) - Date.parse(`${dates[0]}T00:00:00Z`)) / 86_400_000;
  if (days < 7) return null;
  const perDay = (Math.max(...values) - Math.min(...values)) / days;
  return perDay > 0 ? perDay : null;
}

/**
 * When a line due by the meter will likely fall due at that pace, as `YYYY-MM-DD`; null when it is
 * already due, has no meter due point, there is no pace to go by, or its own date comes first.
 */
export function meterDueAround(
  line: Pick<DueLine, "next_due_reading" | "next_due_date">,
  currentReading: number | null,
  perDay: number | null,
  today: string,
): string | null {
  if (line.next_due_reading == null || currentReading == null || !perDay) return null;
  const left = line.next_due_reading - currentReading;
  if (left <= 0) return null;
  const days = Math.ceil(left / perDay);
  if (days > 3 * 365) return null;
  const around = new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  if (line.next_due_date && line.next_due_date <= around) return null;
  return around;
}
