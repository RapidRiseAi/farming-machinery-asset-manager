/**
 * Tasks and reminders on the calendar (28 Dec 2026, open request 47: "being able to add tasks or
 * reminders etc on the calendar page"; public.calendar_tasks, 20261228120000).
 *
 * Pure: what a task form may hold, read into the row the database takes, and how a task reads.
 * The database works out when the reminder goes (07:00 on a day with no time) and the next of a
 * repeating task; this side only has to send what the person chose, checked.
 */
import { isIsoDate, isUuid } from "@/lib/ids";

/** "Remind me": minutes before the task's moment (07:00 when it has no time). */
export const REMIND_OPTIONS = [
  { value: "", key: "calendar.remindNone" },
  { value: "0", key: "calendar.remindAtTime" },
  { value: "60", key: "calendar.remindHour" },
  { value: "1440", key: "calendar.remindDay" },
  { value: "10080", key: "calendar.remindWeek" },
] as const;

/** The reminder a new task starts with: the day before, the one a farm plans around. */
export const DEFAULT_REMIND = "1440";

/**
 * The reminder a new task for this day starts on: the day before; at the time itself once that has gone by (a task
 * for tomorrow, added this afternoon, would have been reminded at 07:00 this morning, so never); none when that has
 * gone by too. South Africa keeps one offset all year.
 */
export function startRemind(day: string, time: string, now: number = Date.now()): string {
  const at = Date.parse(`${day}T${isTimeOfDay(time) ? shortTime(time) : "07:00"}:00+02:00`);
  if (Number.isNaN(at)) return DEFAULT_REMIND;
  if (at - Number(DEFAULT_REMIND) * 60_000 > now) return DEFAULT_REMIND;
  return at > now ? "0" : "";
}

export const REPEAT_OPTIONS = ["none", "daily", "weekly", "monthly", "yearly"] as const;
export type TaskRepeat = (typeof REPEAT_OPTIONS)[number];

export type CalendarTask = {
  id: string;
  title: string;
  notes: string | null;
  due_date: string;
  due_time: string | null;
  machine_id: string | null;
  assigned_to: string | null;
  remind_minutes: number | null;
  repeat: TaskRepeat;
  done_at: string | null;
  done_by: string | null;
  created_by: string;
};

export const TASK_COLUMNS =
  "id, title, notes, due_date, due_time, machine_id, assigned_to, remind_minutes, repeat, done_at, done_by, created_by";

/** "07:30" or "07:30:00" as a time of day. */
export function isTimeOfDay(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value);
}

/** A time as people read it: "07:30", never the database's "07:30:00". */
export function shortTime(value: string | null | undefined): string {
  return value ? value.slice(0, 5) : "";
}

type FormLike = { get(name: string): FormDataEntryValue | null };

export type TaskFields = {
  title: string;
  notes: string | null;
  due_date: string;
  due_time: string | null;
  machine_id: string | null;
  assigned_to: string | null;
  remind_minutes: number | null;
  repeat: TaskRepeat;
};

/** A task form read and checked: the row's fields, or the error code to show. */
export function readTaskForm(form: FormLike): { ok: true; value: TaskFields } | { ok: false; error: string } {
  const text = (k: string) => String(form.get(k) ?? "").trim();
  const title = text("title");
  if (!title) return { ok: false, error: "task-title-required" };
  if (title.length > 200) return { ok: false, error: "bad-request" };
  const notes = text("notes");
  if (notes.length > 2000) return { ok: false, error: "bad-request" };
  const due_date = text("due_date");
  if (!isIsoDate(due_date)) return { ok: false, error: "task-date-required" };
  const time = text("due_time");
  if (time && !isTimeOfDay(time)) return { ok: false, error: "bad-request" };
  const machine = text("machine_id");
  if (machine && !isUuid(machine)) return { ok: false, error: "bad-request" };
  const who = text("assigned_to");
  if (who && !isUuid(who)) return { ok: false, error: "bad-request" };
  const remind = text("remind_minutes");
  if (remind && !REMIND_OPTIONS.some((o) => o.value === remind)) return { ok: false, error: "bad-request" };
  const repeat = (text("repeat") || "none") as TaskRepeat;
  if (!REPEAT_OPTIONS.includes(repeat)) return { ok: false, error: "bad-request" };
  return {
    ok: true,
    value: {
      title,
      notes: notes || null,
      due_date,
      due_time: time ? time.slice(0, 5) : null,
      machine_id: machine || null,
      assigned_to: who || null,
      remind_minutes: remind ? Number(remind) : null,
      repeat,
    },
  };
}

/** May this person change (or tick off) this task? The database's rule, for showing the buttons. */
export function canChangeTask(task: Pick<CalendarTask, "created_by" | "assigned_to">, me: string, manager: boolean): boolean {
  return manager || task.created_by === me || task.assigned_to === me;
}

/** The value a task's "Remind me" select starts on. */
export function remindValue(minutes: number | null): string {
  if (minutes == null) return "";
  return REMIND_OPTIONS.some((o) => o.value === String(minutes)) ? String(minutes) : DEFAULT_REMIND;
}
