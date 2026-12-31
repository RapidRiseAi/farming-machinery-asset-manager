/**
 * The calendar screen's entries (28 Dec 2026, open request 48): what `farm_calendar` answers, in words, one line
 * each, ready for the browser. Pure, and run on the server: the board itself is a client component, and handing it
 * words instead of codes keeps the dictionaries (over a megabyte) out of the page.
 */
import type { BadgeTone } from "@/components/ui/badge";
import { calendarItemTitle, itemHref, repeatDays, type CalendarItem, type CalendarKind, type CalendarState } from "@/lib/calendar";
import { shortTime, type CalendarTask } from "@/lib/calendar-tasks";
import { enumLabel } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";

export type BoardEntry = {
  /** Unique on the board: a repeating task is on it once for every day it comes round. */
  key: string;
  kind: CalendarKind;
  id: string;
  day: string;
  state: CalendarState;
  title: string;
  /** What a square on the month says, where a few letters fit: whose it is. Three times "Repair" said nothing. */
  short: string;
  /** The line under the title: what it is, which vehicle, who. */
  line: string;
  href: string;
  /** Only when there is something to say about it: late, or on the road. */
  badge: { tone: BadgeTone; label: string } | null;
  /** "07:30", for what has a time of day. */
  time: string | null;
  task: CalendarTask | null;
  done: boolean;
  /** A repeating task on a day ahead of the one it is planned for: seen, and opened, but not yet to tick off. */
  ahead: boolean;
};

type TripRow = { status: string; planned_start: string | null };
export type BoardExtras = {
  tasks: ReadonlyMap<string, CalendarTask>;
  jobStatus: ReadonlyMap<string, string>;
  requestStatus: ReadonlyMap<string, string>;
  trips: ReadonlyMap<string, TripRow>;
};
export type BoardReader = {
  locale: Lang;
  me: string;
  nameOf: (id: string) => string;
  today: string;
  /** How far ahead repeating tasks are followed. */
  to: string;
};

const SA_CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Africa/Johannesburg" });

/** The time a trip is planned to leave, "07:30"; midnight means no time was given. */
export function tripTime(plannedStart: string | null | undefined): string | null {
  if (!plannedStart) return null;
  const at = new Date(plannedStart);
  if (Number.isNaN(at.getTime())) return null;
  const time = SA_CLOCK.format(at);
  return time === "00:00" ? null : time;
}

const join = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(" · ");

/** The line under a title. The kind is named only where the title does not already say it. */
function lineOf(i: CalendarItem, x: BoardExtras, locale: Lang): string {
  const kind = enumLabel("calendarKind", i.kind, locale);
  switch (i.kind) {
    case "job_card": {
      const status = x.jobStatus.get(i.item_id);
      return join([kind, i.machine_name, i.detail ? t("calendar.atWorkshop", locale).replace("{name}", () => i.detail!) : null,
        status && status !== "open" ? enumLabel("jobStatus", status, locale) : null]);
    }
    case "work_request": {
      // The function answers with the request's own title, or its status as a code when it has none.
      const status = x.requestStatus.get(i.item_id);
      return join([kind, i.machine_name, i.detail && i.detail !== status ? i.detail : status ? enumLabel("workStatus", status, locale) : null]);
    }
    case "licence":
    case "driver_document":
      return join([t("calendar.expires", locale), i.machine_name, i.detail]);
    case "warranty_end":
      return join([i.machine_name]);
    case "fine_deadline":
      return join([kind, i.machine_name, i.detail !== i.title ? i.detail : null]);
    default:
      return join([kind, i.machine_name, i.detail]);
  }
}

function taskLine(task: CalendarTask, i: Pick<CalendarItem, "machine_name">, r: BoardReader): string {
  const { locale, me } = r;
  return join([
    i.machine_name,
    task.assigned_to && task.assigned_to !== me ? t("calendar.taskForName", locale).replace("{name}", () => r.nameOf(task.assigned_to!)) : null,
    task.assigned_to === me && task.created_by !== me ? t("calendar.taskFrom", locale).replace("{name}", () => r.nameOf(task.created_by)) : null,
    task.repeat !== "none" ? t(`calendar.repeat.${task.repeat}`, locale) : null,
  ]);
}

/** Loudest first, what has a time in the order of the day, what is done last. */
export function inDayOrder(a: BoardEntry, b: BoardEntry): number {
  const rank = (e: BoardEntry) => (e.done ? 3 : e.state === "overdue" ? 0 : e.time ? 2 : 1);
  return rank(a) - rank(b) || (a.time ?? "").localeCompare(b.time ?? "") || a.title.localeCompare(b.title);
}

export function boardEntries(items: readonly CalendarItem[], x: BoardExtras, r: BoardReader): BoardEntry[] {
  const { locale } = r;
  const overdue = { tone: "danger" as const, label: t("calendar.stateOverdue", locale) };
  const out: BoardEntry[] = [];
  for (const i of items) {
    const task = i.kind === "task" ? x.tasks.get(i.item_id) ?? null : null;
    const trip = i.kind === "trip" ? x.trips.get(i.item_id) : undefined;
    const done = !!task?.done_at;
    const entry: BoardEntry = {
      key: `${i.kind}-${i.item_id}`,
      kind: i.kind,
      id: i.item_id,
      day: i.on_date,
      state: i.state,
      title: calendarItemTitle(i, locale),
      short: (i.kind !== "task" && i.kind !== "trip" && i.machine_name) || calendarItemTitle(i, locale),
      line: task ? taskLine(task, i, r) : lineOf(i, x, locale),
      href: itemHref(i),
      badge: trip?.status === "underway" ? { tone: "brand", label: t("calendar.onTheRoad", locale) } : i.state === "overdue" ? overdue : null,
      time: task?.due_time ? shortTime(task.due_time) : trip ? tripTime(trip.planned_start) : null,
      task,
      done,
      ahead: false,
    };
    out.push(entry);
    if (!task || done || task.repeat === "none") continue;
    for (const day of repeatDays(task, i.on_date, r.to, r.today)) {
      out.push({ ...entry, key: `task-${i.item_id}@${day}`, day, state: "ok", badge: null, ahead: true });
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || inDayOrder(a, b));
}

/** What the calendar's database function answers, for one business and stretch of days. */
export type { CalendarItem };
