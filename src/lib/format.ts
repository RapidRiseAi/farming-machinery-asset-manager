import { t, type Lang, localeOf } from "./i18n";
import { num } from "./num";
import { typedNumber } from "@/lib/typed-number";
import { qtyText } from "@/lib/num";
import { dateTag, timeBox } from "./days";

export { num };

/**
 * FLEETWISE's operating timezone, the same one `todayInSouthAfrica`, the nightly
 * cron and API-token expiry already use.
 *
 * Pinned because the process formatting a date is not in South Africa: Vercel
 * renders in UTC. Unpinned, a job card created at 01:30 on the 15th read "14 Sep"
 * on every server-rendered page, and a client component rendered the same
 * instant as 09:45 on the server and 11:45 in the browser, a hydration mismatch.
 */
const SA_TIME_ZONE = "Africa/Johannesburg";

/**
 * The formatting layer that sits between a query and the screen.
 *
 * The audit's largest repeating pattern, 21 findings, is "the database is showing
 * through": `{current_reading} {meter_type}` printing "184320 km", `vat_rate_bps`
 * asking a farmer for 1500, `<Badge className="capitalize">{u.role}</Badge>` rendering
 * "Rr_admin", and `updated_at.slice(0, 10)` / `toLocaleDateString("en-ZA")` printing ISO
 * dates. Nothing here changes what is stored, readings stay numbers, VAT stays basis
 * points, roles stay enum values. This only decides how they read.
 *
 * South African conventions throughout: a space as the thousands separator (SI/SABS,
 * and unambiguous next to the comma decimal a farmer may type), 24-hour time.
 */

/**
 * A meter reading with its unit as a word: 184320 + "km" → "184 320 km",
 * 1240 + "hours" → "1 240 hours". Never prints the column name.
 */
export function meterReading(
  value: number | null | undefined,
  meterType: string | null | undefined,
  locale: Lang,
): string {
  if (value == null || !Number.isFinite(value)) return "-";
  if (meterType === "none" || !meterType) return num(value);
  const unit = t(`format.unit.${meterType}`, locale);
  return `${num(value)}\u00a0${unit}`;
}

/** Just the unit word for a meter type ("hours" / "km"), for column headings. */
export function meterUnit(meterType: string | null | undefined, locale: Lang): string {
  if (!meterType || meterType === "none") return "";
  return t(`format.unit.${meterType}`, locale);
}

// == Dates ====================================================================
// The app stores ISO strings and dates. A person reads "2 days ago" or "12 Mar".

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Whole days between two instants, positive when `then` is in the past. */
/**
 * The calendar day an instant falls on in FLEETWISE's operating timezone,
 * expressed as a UTC midnight so two days can simply be subtracted.
 *
 * `getDate()` asks the PROCESS what day it is. On Vercel that is UTC, so a
 * reading captured at 01:30 in South Africa counted as the previous day and
 * "Today" rendered as "Yesterday", and differently again in the browser,
 * which is a hydration mismatch as well as a wrong answer.
 */
const SA_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: SA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function calendarDay(d: Date): number {
  const [year, month, day] = SA_DAY.format(d).split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

/**
 * Today's date as "YYYY-MM-DD" in South Africa, for a date input's default and for
 * any "today" a query or an action compares against.
 *
 * NOT `new Date().toISOString().slice(0, 10)`: that is the UTC date, and the server is
 * in UTC, so between 00:00 and 02:00 SAST every default and every saved "today" was
 * yesterday. Nor `current_date` in SQL, for the same reason (see CLAUDE.md). Built
 * from `formatToParts` rather than `format`, so a runtime whose en-CA data orders the
 * parts differently still yields ISO order.
 */
export function todayLocal(now: Date = new Date()): string {
  const parts = Object.fromEntries(SA_DAY.formatToParts(now).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * The South African day an instant falls on, as "YYYY-MM-DD"; a plain date is given back as it is.
 *
 * NOT `at.slice(0, 10)`: that is the UTC day, which between midnight and 02:00 here is the day before. The AI page
 * said the month starts again on "31 Dec", because midnight on 1 January is 22:00 UTC on the 31st (28 Dec 2026).
 */
export function localDay(at: string): string {
  return at.length <= 10 ? at : todayLocal(new Date(at));
}

/** Same as `todayLocal`, under the name `lib/assistant/date.ts` already uses. */
export const todayInSouthAfrica = todayLocal;

/**
 * An hour of the day as a clock time: 20 → "20:00", 5 → "05:00", 5.5 → "05:30".
 * 24-hour in both languages (South African convention); `locale` is taken so a call
 * site does not change if that ever differs. Anything outside 0 to 24 reads "-".
 */
export function hourOfDay(h: number | null | undefined, locale: Lang): string {
  void locale;
  if (h == null || !Number.isFinite(h) || h < 0 || h > 24) return "-";
  const whole = Math.floor(h);
  const minutes = Math.round((h - whole) * 60);
  const hh = minutes === 60 ? whole + 1 : whole;
  const mm = minutes === 60 ? 0 : minutes;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/**
 * A quiet-hours window in words: (20, 5) → "20:00 to 05:00" / "20:00 tot 05:00".
 * Either end missing reads "-", because half a window is not a window.
 */
export function quietHoursRange(
  start: number | null | undefined,
  end: number | null | undefined,
  locale: Lang,
): string {
  const from = hourOfDay(start, locale);
  const to = hourOfDay(end, locale);
  if (from === "-" || to === "-") return "-";
  const key = "format.timeRange";
  const pattern = t(key, locale);
  // Until the key ships in both dictionaries, say it in English rather than print a key.
  return (pattern === key ? "{start} to {end}" : pattern).replace("{start}", from).replace("{end}", to);
}

export function daysAgo(value: string | Date | null | undefined, now = new Date()): number | null {
  const d = toDate(value);
  if (!d) return null;
  return Math.round((calendarDay(now) - calendarDay(d)) / 86_400_000);
}

/**
 * "Today" · "Yesterday" · "3 days ago" · "2 weeks ago", falling back to a plain date
 * past a month. Handles the future too ("in 9 days"), which is what every expiry and
 * next-due date on the farm actually needs.
 */
export function relativeDate(
  value: string | Date | null | undefined,
  locale: Lang,
  now = new Date(),
): string {
  const days = daysAgo(value, now);
  if (days == null) return "-";
  if (days === 0) return t("format.today", locale);
  if (days === 1) return t("format.yesterday", locale);
  if (days === -1) return t("format.tomorrow", locale);

  if (days > 1) {
    if (days < 7) return t("format.daysAgo", locale).replace("{n}", String(days));
    if (days < 31) {
      const weeks = Math.round(days / 7);
      return weeks === 1
        ? t("format.lastWeek", locale)
        : t("format.weeksAgo", locale).replace("{n}", String(weeks));
    }
    return shortDate(value, locale);
  }

  const ahead = -days;
  if (ahead < 7) return t("format.inDays", locale).replace("{n}", String(ahead));
  if (ahead < 31) {
    const weeks = Math.round(ahead / 7);
    return weeks === 1
      ? t("format.nextWeek", locale)
      : t("format.inWeeks", locale).replace("{n}", String(weeks));
  }
  return shortDate(value, locale);
}

/** The same inside a sentence: "Updated last week", "Thabo, yesterday" (29 Dec 2026: it said "Updated Last week"). */
export function whenText(value: string | Date | null | undefined, locale: Lang, now = new Date()): string {
  const when = relativeDate(value, locale, now);
  return when.charAt(0).toLowerCase() + when.slice(1);
}

/** "Last: 1 204,5 h, 3 days ago": what a meter said last, said the same way under every box that asks for a new reading. */
/** "Good evening, Sipho", by South African time. One for every first page: the driver's said "Afternoon" at a quarter past
 *  six while the dashboard said "Good evening" (31 Dec 2026). */
export function greeting(name: string, now: Date, locale: Lang): string {
  const hour = Number(timeBox(now).slice(11, 13));
  const key = hour < 12 ? "dashboard.goodMorning" : hour < 18 ? "dashboard.goodAfternoon" : "dashboard.goodEvening";
  return t(key, locale).replace("{name}", () => name.trim().split(/\s+/)[0] || name);
}

export function lastReadingLine(value: number | null | undefined, meterType: string | null | undefined, on: string | null | undefined, locale: Lang): string | null {
  if (value == null) return null;
  return t(on ? "machine.lastReadingHint" : "machine.lastReadingNoDate", locale)
    .replace("{reading}", meterReading(value, meterType, locale))
    .replace("{when}", whenText(on, locale));
}

/** "12 Mar 2026", a date a person reads, never the ISO string. */
export function shortDate(value: string | Date | null | undefined, locale: Lang): string {
  const d = toDate(value);
  if (!d) return "-";
  return d.toLocaleDateString(dateTag(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: SA_TIME_ZONE,
  });
}

/** "12 Mar 2026, 14:30", for an audit trail, where the time matters. */
export function dateTime(value: string | Date | null | undefined, locale: Lang): string {
  const d = toDate(value);
  if (!d) return "-";
  return `${shortDate(d, locale)}, ${d.toLocaleTimeString(dateTag(locale), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: SA_TIME_ZONE,
  })}`;
}

/** How long it took: "5 h 40 min", "35 min", and never "0 min" for a drive or a stop of half a minute. */
export function minutesText(minutes: number, locale: Lang): string {
  const all = Math.round(minutes);
  if (all < 1) return t("drive.underMinute", locale);
  const h = Math.floor(all / 60);
  return h > 0 ? t("drive.hm", locale).replace("{h}", String(h)).replace("{m}", String(all % 60)) : t("drive.m", locale).replace("{m}", String(all));
}

/** When something that is still going on began: "14:41" today, "yesterday 14:41", "Mon 14:41" this week, a full date before that. */
export function sinceTime(value: string | Date | null | undefined, locale: Lang, now = new Date()): string {
  const d = toDate(value);
  const days = daysAgo(value, now);
  if (!d || days == null) return "-";
  const said = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(dateTag(locale), { ...options, hour12: false, timeZone: SA_TIME_ZONE }).format(d);
  const time = said({ hour: "2-digit", minute: "2-digit" });
  if (days === 0) return time;
  if (days === 1) return t("format.sinceYesterday", locale).replace("{time}", time);
  return days > 1 && days < 7 ? `${said({ weekday: "short" })} ${time}` : dateTime(d, locale);
}

/** "Mar 2026", for a period heading. */
export function monthLabel(value: string | Date | null | undefined, locale: Lang): string {
  const d = toDate(value);
  if (!d) return "-";
  return d.toLocaleDateString(dateTag(locale), {
    month: "short",
    year: "numeric",
    // Pinned like `shortDate`: 23:30 UTC on 31 March is 1 April on the farm.
    timeZone: SA_TIME_ZONE,
  });
}

// == VAT ======================================================================
// The column is `vat_rate_bps` and stays basis points. A farmer reads percent.

/** 1500 → "15%". Display only, the stored value is untouched. */
export function vatPercent(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps)) return "-";
  return `${qtyText(bps / 100)}%`;
}

/** "15" → 1500. For a percent-facing input writing the basis-point column. */
export function percentToBps(input: string | null | undefined): number | null {
  const percent = typedNumber(input);
  return percent == null ? null : Math.round(percent * 100);
}

// == Enum labels ==============================================================
// Never `capitalize` a raw enum value: that is how "rr_admin" reached a farm's screen
// as "Rr_admin".

/** A person's role in words, "Rapid Rise staff", not "Rr_admin". */
export function roleLabel(role: string | null | undefined, locale: Lang): string {
  if (!role) return "-";
  return t(`role.${role}`, locale);
}

/** Any enum value in words, via its i18n group. Falls back to the raw value. */
export function enumLabel(
  group: string,
  value: string | null | undefined,
  locale: Lang,
): string {
  if (!value) return "-";
  const key = `${group}.${value}`;
  const label = t(key, locale);
  // `t` returns the key itself when the lookup misses, never show a dotted path.
  return label === key ? value.replace(/_/g, " ") : label;
}

/** "3 machines" / "1 machine", a count with its noun, pluralised. */
export function countLabel(
  n: number,
  singularKey: string,
  pluralKey: string,
  locale: Lang,
): string {
  return t(n === 1 ? singularKey : pluralKey, locale).replace("{n}", num(n, 0));
}
