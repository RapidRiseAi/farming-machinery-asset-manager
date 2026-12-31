/**
 * The maintenance calendar, as the screen reads it.
 *
 * Pure functions. `public.farm_calendar` does the gathering and keeps each source's RLS;
 * everything here is arithmetic about days and about what a month looks like on a phone.
 *
 * == Dates are strings, deliberately =========================================
 * `YYYY-MM-DD` throughout, never `Date`. A calendar built on `Date` objects picks up the
 * server's timezone, and this product runs on Vercel in one timezone and is read in
 * another: a service due on the 1st renders on the 30th for anybody west of the server.
 * String dates cannot drift, and the database already hands them over as strings.
 */

import type { BadgeTone } from "@/components/ui/badge";
import { monthRange, shiftMonth } from "@/lib/days";
import { enumLabel } from "@/lib/format";
import type { Lang } from "@/lib/i18n";

export * from "@/lib/days";

/** `public.calendar_item_kind`. */
export const CALENDAR_KINDS = [
  "service_due",
  "job_card",
  "licence",
  "driver_document",
  "work_request",
  // Finance (20261028110900): owners and managers only, by RLS on their sources; no amounts.
  "finance_instalment",
  "contract_notice",
  "contract_end",
  // Tasks and reminders people add (20261228120000).
  "task",
  // What else has a date (20261228140000): a trip planned for a day, the last day to name a driver on a
  // fine, the end of a warranty, and an invoice's due date (never its amount).
  "trip",
  "fine_deadline",
  "warranty_end",
  "invoice_due",
] as const;

export type CalendarKind = (typeof CALENDAR_KINDS)[number];
export type CalendarState = "overdue" | "due_soon" | "ok";

export type CalendarItem = {
  kind: CalendarKind;
  item_id: string;
  machine_id: string | null;
  machine_name: string | null;
  title: string | null;
  detail: string | null;
  on_date: string;
  state: CalendarState;
};

/**
 * The words for an item's title where farm_calendar hands over a code (28 Dec 2026, open request 47):
 * a job card's type, a document's type, a request's kind. They were printed as they came, so the
 * calendar read "repair", "vehicle_licence" and "prdp". A service's task, a task's title and a
 * lender's name are words already and pass through.
 */
const TITLE_GROUP: Partial<Record<CalendarKind, string>> = {
  job_card: "jobType",
  licence: "licenceType",
  driver_document: "credentialType",
  work_request: "workKind",
};

export function calendarItemTitle(item: Pick<CalendarItem, "kind" | "title">, locale: Lang): string {
  const group = TITLE_GROUP[item.kind];
  if (item.title && group) return enumLabel(group, item.title, locale);
  return item.title ?? enumLabel("calendarKind", item.kind, locale);
}

/** The worst state present, so a day cell can be one colour. */
export function worstState(items: readonly CalendarItem[]): CalendarState | null {
  if (items.some((i) => i.state === "overdue")) return "overdue";
  if (items.some((i) => i.state === "due_soon")) return "due_soon";
  if (items.length > 0) return "ok";
  return null;
}

/** Items keyed by day, so both the grid and the agenda read the same grouping. */
export function byDay(items: readonly CalendarItem[]): Map<string, CalendarItem[]> {
  const out = new Map<string, CalendarItem[]>();
  for (const i of items) {
    const list = out.get(i.on_date);
    if (list) list.push(i);
    else out.set(i.on_date, [i]);
  }
  // Inside a day, the loudest first. A planner scanning a busy day should meet the overdue
  // service before the contractor request they already know about.
  for (const list of out.values()) list.sort((a, b) => stateOrder(a.state) - stateOrder(b.state));
  return out;
}

function stateOrder(s: CalendarState): number {
  return s === "overdue" ? 0 : s === "due_soon" ? 1 : 2;
}

/** Badge shape and words for a calendar state. */
export function stateLook(s: CalendarState): { tone: BadgeTone; labelKey: string } {
  switch (s) {
    case "overdue":
      return { tone: "danger", labelKey: "calendar.stateOverdue" };
    case "due_soon":
      return { tone: "warning", labelKey: "calendar.stateDueSoon" };
    default:
      return { tone: "neutral", labelKey: "calendar.stateOk" };
  }
}

/**
 * Where a calendar item links to.
 *
 * A driver document has no machine, so it goes to the personnel screen. Everything else
 * goes to the thing itself, because a planner who taps a row wants to act on it.
 */
export function itemHref(item: CalendarItem): string {
  switch (item.kind) {
    case "job_card":
      return `/jobcards/${item.item_id}`;
    case "work_request":
      return `/work/${item.item_id}`;
    case "driver_document":
      return "/team/licences";
    // An instalment opens its machine's Costs tab, where it is paid; a contract date opens
    // the Finance page, which lists farm-wide contracts too.
    case "finance_instalment":
      return item.machine_id ? `/machines/${item.machine_id}?tab=costs` : "/finance";
    case "contract_notice":
    case "contract_end":
      return "/finance";
    // A task opens where it is, on its day.
    case "task":
      return `/calendar?d=${item.on_date}#task-${item.item_id}`;
    case "trip":
      return `/trips/${item.item_id}`;
    case "fine_deadline":
      return `/fines#fine-${item.item_id}`;
    case "invoice_due":
      return `/documents/${item.item_id}`;
    default:
      return item.machine_id ? `/machines/${item.machine_id}` : "/machines";
  }
}

/**
 * The twelve months after `month`, for "Nothing this month. Next: ...".
 *
 * An empty month said only "Nothing on this month", which reads as "nothing is ever
 * due" when the annual service is simply in November.
 */
export function lookaheadRange(month: string, months = 12): { from: string; to: string } {
  return { from: monthRange(shiftMonth(month, 1)).from, to: monthRange(shiftMonth(month, months)).to };
}

/**
 * The twelve months before `month`, for overdue work carried into the current month.
 *
 * `farm_calendar` answers for one range, so an overdue service dated in July never showed
 * in September, and the page said "Overdue 0" beside a dashboard listing two.
 */
export function lookbackRange(month: string, months = 12): { from: string; to: string } {
  return { from: monthRange(shiftMonth(month, -months)).from, to: monthRange(shiftMonth(month, -1)).to };
}

/** The soonest item, and on a tie the loudest. `null` for none. */
export function firstUpcoming(items: readonly CalendarItem[]): CalendarItem | null {
  let best: CalendarItem | null = null;
  for (const i of items) {
    if (
      !best ||
      i.on_date < best.on_date ||
      (i.on_date === best.on_date && stateOrder(i.state) < stateOrder(best.state))
    ) {
      best = i;
    }
  }
  return best;
}

/** How many of each state are in a month, for the summary line above the grid. */
export function monthTotals(items: readonly CalendarItem[]): {
  overdue: number;
  dueSoon: number;
  total: number;
} {
  let overdue = 0;
  let dueSoon = 0;
  for (const i of items) {
    if (i.state === "overdue") overdue += 1;
    else if (i.state === "due_soon") dueSoon += 1;
  }
  return { overdue, dueSoon, total: items.length };
}
