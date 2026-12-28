import Link from "next/link";

import { currentFarmId, effectiveFarmRole, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { enumLabel, meterReading, shortDate, todayLocal } from "@/lib/format";
import { longMonthYear } from "@/lib/month-names";
import {
  byDay,
  calendarItemTitle,
  firstUpcoming,
  isMonth,
  itemHref,
  leadingBlanks,
  lookaheadRange,
  lookbackRange,
  monthDays,
  monthRange,
  monthTotals,
  shiftMonth,
  stateLook,
  worstState,
  type CalendarItem,
  type CalendarState,
} from "@/lib/calendar";

import { Card, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { GetStarted } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { withTab } from "@/components/ui/tabs-url";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, PlusIcon, SquareIcon, TrashIcon } from "@/components/ui/icons";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { SubmitButton } from "@/components/ui/submit-button";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { ActionMenu } from "@/components/ui/action-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Flash } from "@/components/ui/flash";
import { cn } from "@/components/ui/cn";
import { errorMessage } from "@/lib/errors";
import { canChangeTask, shortTime, TASK_COLUMNS, type CalendarTask } from "@/lib/calendar-tasks";
import { TaskFields, type TaskPerson } from "@/components/calendar/task-fields";
import { createTask, deleteTask, toggleTaskDone, updateTask } from "./actions";

export const dynamic = "force-dynamic";

const WEEKDAY_KEYS = [
  "calendar.weekMon",
  "calendar.weekTue",
  "calendar.weekWed",
  "calendar.weekThu",
  "calendar.weekFri",
  "calendar.weekSat",
  "calendar.weekSun",
] as const;

/** The dot colour for a day cell. One scale, matching the badges below it. */
const DOT: Record<string, string> = {
  overdue: "bg-status-overdue",
  due_soon: "bg-status-due",
  ok: "bg-status-ok",
};

/** A service line that is due by the meter and has no date to put on the grid. */
type HoursLine = {
  id: string;
  machine_id: string;
  task: string;
  status: string;
  next_due_reading: number | null;
};

/**
 * What is due and what is booked, a month at a time.
 *
 * == The gap this closes ======================================================
 * Everything here already existed, one screen at a time. Services carry a next-due date,
 * job cards carry a date in, licences and driver documents carry expiry dates. What nobody
 * could see is the WEEK: that the annual service, the roadworthy and a PrDP all land in
 * the fortnight the wheat has to come off. That is the whole point of a calendar on a farm.
 *
 * == Grid and agenda, not grid or agenda ======================================
 * A seven-column month grid at 360px gives each day about 44px, which is enough for a
 * number and a dot and nothing else. So the grid is the OVERVIEW, showing where the
 * pressure is, and the agenda beneath it is the detail, in reading order, skipping empty
 * days. Both come from the same grouping, so they cannot disagree. From `sm` up a busy day
 * is a link to its agenda rows; on a phone a 44px cell is under the 48px tap floor, so it
 * stays a picture and the agenda is right below it.
 *
 * == The current month carries what is late ==================================
 * `farm_calendar` answers for one range, so a service that fell overdue in July vanished
 * in September and the page said "Overdue 0" beside a dashboard listing two. The current
 * month now opens with the overdue work carried over from the year before, and with the
 * services due by the meter that have no date at all.
 *
 * == No money on it ===========================================================
 * `farm_calendar` returns none. A job card's total is behind `app.can_view_farm_costs`,
 * and a calendar carrying amounts would be a second door onto it.
 */
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string; error?: string; saved?: string }>;
}) {
  const profile = await requireProfile();
  const locale = profile.lang;
  const sp = await searchParams;
  const farmId = await currentFarmId(profile);

  const today = todayLocal();
  const thisMonth = today.slice(0, 7);
  // Validated before it is trusted: `?m=` is a query parameter and reaches a SQL date.
  const month = isMonth(sp.m) ? sp.m : thisMonth;
  const isCurrent = month === thisMonth;
  const { from, to } = monthRange(month);

  const supabase = await createClient();
  const calendar = async (range: { from: string; to: string }) => {
    if (!farmId) return [] as CalendarItem[];
    // A failed call would show an empty month and "Overdue 0".
    const data = must(await supabase.rpc("farm_calendar", { p_farm: farmId, p_from: range.from, p_to: range.to }), "calendar:range");
    return (data as CalendarItem[] | null) ?? [];
  };

  const [items, lookback, hoursRes, machinesRes] = await Promise.all([
    calendar({ from, to }),
    isCurrent ? calendar(lookbackRange(month)) : Promise.resolve([] as CalendarItem[]),
    isCurrent && farmId
      ? readAll(() => supabase
          .from("service_plan_lines")
          .select("id, machine_id, task, status, next_due_reading")
          .eq("farm_id", farmId)
          .is("deleted_at", null)
          .is("next_due_date", null)
          .in("status", ["overdue", "due_soon"]))
      : Promise.resolve({ data: [], error: null }),
    farmId
      ? supabase.from("machines").select("id, name, meter_type, status").eq("farm_id", farmId).is("deleted_at", null).order("name")
      : Promise.resolve({ data: [], error: null }),
  ]);
  mustAll([hoursRes, machinesRes], "calendar:by-meter");

  // Tasks and reminders (open request 47): who may give one to someone else, and to whom.
  const role = farmId ? await effectiveFarmRole(farmId, profile) : null;
  const manager = role === "owner" || role === "manager" || role === "rr_admin";
  const [peopleRes, memberRes] = farmId
    ? await Promise.all([
        supabase.from("users").select("id, name, email, role, farm_id").eq("active", true).is("deleted_at", null).order("name"),
        supabase.from("user_farm_memberships").select("user_id, role").eq("farm_id", farmId).eq("active", true).is("deleted_at", null),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  mustAll([peopleRes, memberRes], "calendar:people");
  const memberRole = new Map(((memberRes.data as { user_id: string; role: string }[] | null) ?? []).map((m) => [m.user_id, m.role]));
  const people: TaskPerson[] = ((peopleRes.data as { id: string; name: string | null; email: string | null; role: string; farm_id: string | null }[] | null) ?? [])
    .filter((p) => ["owner", "manager", "mechanic", "operator"].includes(memberRole.get(p.id) ?? (p.farm_id === farmId ? p.role : "")))
    .map((p) => ({ id: p.id, name: p.name || p.email || t("calendar.someoneElse", locale) }));
  const nameOf = (id: string | null) => (id ? people.find((p) => p.id === id)?.name ?? t("calendar.someoneElse", locale) : null);

  const carried = lookback
    .filter((i) => i.state === "overdue")
    .sort((a, b) => a.on_date.localeCompare(b.on_date));
  const machineRows = (machinesRes.data as { id: string; name: string; meter_type: string; status: string }[] | null) ?? [];
  const machineById = new Map(machineRows.map((m) => [m.id, m]));
  const byHours = ((hoursRes.data as HoursLine[] | null) ?? [])
    .filter((l) => {
      const m = machineById.get(l.machine_id);
      return m && m.status !== "retired" && m.status !== "sold";
    })
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "overdue" ? -1 : 1));

  // An empty month looks ahead, so it can say when the next thing IS.
  const next = items.length === 0 && carried.length === 0 && byHours.length === 0
    ? firstUpcoming(await calendar(lookaheadRange(month)))
    : null;

  const taskIds = [...new Set([...items, ...carried].filter((i) => i.kind === "task").map((i) => i.item_id))];
  const taskRes = taskIds.length > 0
    ? await supabase.from("calendar_tasks").select(TASK_COLUMNS).in("id", taskIds)
    : { data: [], error: null };
  mustAll([taskRes], "calendar:tasks");
  const taskById = new Map(((taskRes.data as CalendarTask[] | null) ?? []).map((tk) => [tk.id, tk]));
  const vehicles = machineRows.filter((m) => m.status !== "retired" && m.status !== "sold").map((m) => ({ id: m.id, name: m.name }));
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const remindText = (minutes: number | null) =>
    minutes == null ? null : t(minutes === 0 ? "calendar.remindAtTime" : minutes === 60 ? "calendar.remindHour"
      : minutes === 10080 ? "calendar.remindWeek" : "calendar.remindDay", locale);

  const grouped = byDay(items);
  const totals = monthTotals(items);
  const overdueCount = totals.overdue + carried.length + byHours.filter((l) => l.status === "overdue").length;
  const dueSoonCount = totals.dueSoon + byHours.filter((l) => l.status === "due_soon").length;
  const summary = [
    overdueCount > 0 ? t("calendar.countOverdue", locale).replace("{n}", String(overdueCount)) : null,
    dueSoonCount > 0 ? t("calendar.countDueSoon", locale).replace("{n}", String(dueSoonCount)) : null,
  ].filter(Boolean).join(" · ");

  const blanks = leadingBlanks(month);
  const days = monthDays(month);

  const navLink = (target: string, label: string, icon: React.ReactNode) => (
    <Link
      href={`/calendar?m=${target}`}
      aria-label={label}
      className={buttonVariants({ variant: "secondary", size: "sm" })}
    >
      {icon}
    </Link>
  );

  const taskRow = (i: CalendarItem, task: CalendarTask, showDate: boolean) => {
    const done = !!task.done_at;
    const mine = canChangeTask(task, profile.id, manager);
    const look = stateLook(i.state);
    const who = task.assigned_to && task.assigned_to !== profile.id ? nameOf(task.assigned_to) : null;
    const facts = [
      showDate ? shortDate(i.on_date, locale) : null,
      task.due_time ? shortTime(task.due_time) : null,
      i.machine_name,
      who ? t("calendar.taskForName", locale).replace("{name}", who) : null,
      task.repeat !== "none" ? t(`calendar.repeat.${task.repeat}`, locale) : null,
      !done ? remindText(task.remind_minutes) : null,
    ].filter(Boolean).join(" · ");
    return (
      <li key={`task-${task.id}`} id={`task-${task.id}`} className="scroll-mt-24">
        <div className={cn("flex min-h-[56px] items-start gap-2 rounded-lg border px-2 py-2", done ? "border-sand-200 bg-sand-50" : "border-sand-200")}>
          {mine ? (
            <form action={toggleTaskDone}>
              <input type="hidden" name="id" value={task.id} />
              <input type="hidden" name="done" value={done ? "0" : "1"} />
              <input type="hidden" name="month" value={month} />
              <SubmitButton look="plain" aria-pressed={done} aria-label={t(done ? "calendar.taskUndo" : "calendar.taskTick", locale).replace("{task}", task.title)}
                className="focus-ring grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand-100">
                {done ? <CheckIcon className="text-2xl text-status-ok" /> : <SquareIcon className="text-2xl text-sand-400" />}
              </SubmitButton>
            </form>
          ) : (
            <span aria-hidden className="grid size-11 shrink-0 place-items-center">
              {done ? <CheckIcon className="text-2xl text-status-ok" /> : <SquareIcon className="text-2xl text-sand-400" />}
            </span>
          )}
          <div className="min-w-0 flex-1 py-1">
            <p className={cn("text-sm font-medium", done ? "text-sand-500 line-through" : "text-ink")}>{task.title}</p>
            {facts ? <p className="mt-0.5 text-xs text-sand-600">{facts}</p> : null}
            {task.notes ? <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-sand-600">{task.notes}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1 py-1">
            <Badge tone={done ? "ok" : look.tone}>{done ? t("calendar.taskDoneBadge", locale) : t(look.labelKey, locale)}</Badge>
            {mine ? (
              <ActionMenu title={task.title} label={`${t("common.actions", locale)}: ${task.title}`} closeLabel={closeLabel}>
                <DialogForm triggerLook="menuItem" trigger={t("common.edit", locale)} title={t("calendar.editTask", locale)} description={task.title} closeLabel={closeLabel} size="md">
                  <form action={updateTask}>
                    <input type="hidden" name="id" value={task.id} />
                    <input type="hidden" name="month" value={month} />
                    <TaskFields locale={locale} idPrefix={`tk-${task.id}`} task={task} defaultDate={task.due_date} me={profile.id}
                      people={people} vehicles={vehicles} canAssign={manager} />
                    <DialogActions cancelLabel={cancelLabel}>
                      <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                    </DialogActions>
                  </form>
                </DialogForm>
                <ConfirmDialog
                  action={deleteTask}
                  triggerLook="menuItem"
                  triggerIcon={<TrashIcon />}
                  triggerLabel={t("calendar.removeTask", locale)}
                  title={t("calendar.removeTaskTitle", locale).replace("{task}", task.title)}
                  confirmLabel={t("calendar.removeTaskYes", locale)}
                  cancelLabel={t("confirm.keepIt", locale)}
                  closeLabel={closeLabel}
                >
                  <input type="hidden" name="id" value={task.id} />
                  <input type="hidden" name="month" value={month} />
                </ConfirmDialog>
              </ActionMenu>
            ) : null}
          </div>
        </div>
      </li>
    );
  };

  const itemRow = (i: CalendarItem, showDate = false) => {
    const task = i.kind === "task" ? taskById.get(i.item_id) : undefined;
    if (task) return taskRow(i, task, showDate);
    const look = stateLook(i.state);
    return (
      <li key={`${i.kind}-${i.item_id}`}>
        <Link
          href={itemHref(i)}
          className="focus-ring flex min-h-[48px] flex-wrap items-start justify-between gap-2 rounded-lg border border-sand-200 px-3 py-2.5 hover:bg-sand-50"
        >
          <span className="min-w-0">
            <span className="block text-sm font-medium text-ink">
              {calendarItemTitle(i, locale)}
            </span>
            <span className="mt-0.5 block text-xs text-sand-600">
              {showDate ? `${shortDate(i.on_date, locale)} · ` : ""}
              {enumLabel("calendarKind", i.kind, locale)}
              {i.machine_name ? ` · ${i.machine_name}` : ""}
              {i.kind === "job_card" && i.detail
                ? ` · ${t("calendar.atWorkshop", locale).replace("{name}", i.detail)}`
                : i.detail
                  ? ` · ${i.detail}`
                  : ""}
            </span>
          </span>
          <Badge tone={look.tone}>{t(look.labelKey, locale)}</Badge>
        </Link>
      </li>
    );
  };

  /** "26 September: 2 items, 1 overdue", for a screen reader, since the dot is colour. */
  const daySr = (day: string, onDay: CalendarItem[]) => {
    const late = onDay.filter((i) => i.state === "overdue").length;
    const base = (onDay.length === 1 ? t("calendar.dayOne", locale) : t("calendar.dayMany", locale))
      .replace("{date}", shortDate(day, locale))
      .replace("{n}", String(onDay.length));
    return late > 0 ? `${base}${t("calendar.dayOverdue", locale).replace("{n}", String(late))}` : base;
  };

  const cellBody = (day: string, onDay: CalendarItem[], worst: CalendarState | null) => (
    <>
      <span
        className={`text-sm tabular-nums ${onDay.length ? "font-semibold text-ink" : "text-sand-500"}`}
        aria-hidden={onDay.length > 0 ? true : undefined}
      >
        {Number(day.slice(8))}
      </span>
      {/* One dot for the day, coloured by the worst thing on it, plus a count when there
          is more than one. Three dots at this size is a smudge. */}
      {worst ? (
        <span className="mt-0.5 flex items-center gap-0.5" aria-hidden>
          <span className={`size-1.5 rounded-full ${DOT[worst]}`} />
          {onDay.length > 1 ? <span className="text-xs leading-none text-sand-500">{onDay.length}</span> : null}
        </span>
      ) : null}
      {onDay.length > 0 ? <span className="sr-only">{daySr(day, onDay)}</span> : null}
    </>
  );

  const hasAgenda = items.length > 0 || carried.length > 0 || byHours.length > 0;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("calendar.title", locale)}
        lead={t("calendar.lead", locale)}
        infoKey="calendar"
        locale={locale}
        actions={farmId && role ? (
          <DialogForm trigger={t("calendar.addTask", locale)} triggerIcon={<PlusIcon />} triggerVariant="primary"
            title={t("calendar.addTask", locale)} description={t("calendar.addTaskHint", locale)} closeLabel={closeLabel} size="md">
            <form action={createTask}>
              <RequestIdInput action="calendar:task" />
              <input type="hidden" name="month" value={month} />
              <TaskFields locale={locale} idPrefix="tk-new" defaultDate={isCurrent ? today : `${month}-01`} me={profile.id}
                people={people} vehicles={vehicles} canAssign={manager} />
              <DialogActions cancelLabel={cancelLabel}>
                <SubmitButton variant="primary">{t("calendar.addTaskSave", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        ) : undefined}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved
        ? t(sp.saved === "task-done" ? "calendar.savedTaskDone" : sp.saved === "task-removed" ? "calendar.savedTaskRemoved" : "calendar.savedTask", locale)
        : undefined} />

      {/* The month, and the way through it. The label is the month itself rather than a
          heading above it, so the control and the thing it controls are one row. */}
      <Card>
        <div className="flex items-center justify-between gap-3">
          {navLink(shiftMonth(month, -1), t("calendar.prevMonth", locale), <ChevronLeftIcon />)}
          <div className="min-w-0 text-center">
            <h2 className="truncate text-base font-semibold capitalize text-ink">{longMonthYear(`${month}-01`, locale)}</h2>
            {/* The three tiles this replaces spent 110px saying 0 / 0 / 0 on a quiet month. */}
            {summary ? <p className="text-sm text-sand-600">{summary}</p> : null}
            {!isCurrent ? (
              <Link
                href="/calendar"
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                {t("calendar.thisMonth", locale)}
              </Link>
            ) : null}
          </div>
          {navLink(shiftMonth(month, 1), t("calendar.nextMonth", locale), <ChevronRightIcon />)}
        </div>

        {/* The overview. Seven columns at any width: at 360px each day gets about 44px,
            which is a number and a dot, and that is exactly what an overview is for. */}
        <div className="mt-4 grid grid-cols-7 gap-1 text-center">
          {WEEKDAY_KEYS.map((k) => (
            <div key={k} className="pb-1 text-sm font-medium text-sand-700" aria-hidden>
              {t(k, locale)}
            </div>
          ))}
          {Array.from({ length: blanks }).map((_, i) => (
            <div key={`blank-${i}`} aria-hidden />
          ))}
          {days.map((day) => {
            const onDay = grouped.get(day) ?? [];
            const worst = worstState(onDay);
            const ring = day === today ? "bg-sand-100 ring-1 ring-brand-600" : "";
            const cell = `min-h-11 flex-col items-center justify-center rounded-lg py-1 ${ring}`;
            if (onDay.length === 0) {
              return (
                <div key={day} className={`flex ${cell}`}>
                  {cellBody(day, onDay, worst)}
                </div>
              );
            }
            return (
              <div key={day} className="contents">
                <div className={`flex sm:hidden ${cell}`}>{cellBody(day, onDay, worst)}</div>
                <a href={`#day-${day}`} className={`focus-ring hidden hover:bg-sand-50 sm:flex sm:min-h-12 ${cell}`}>
                  {cellBody(day, onDay, worst)}
                </a>
              </div>
            );
          })}
        </div>
      </Card>

      {!hasAgenda ? (
        <GetStarted
          title={
            next
              ? t("calendar.emptyNext", locale)
                  .replace("{title}", calendarItemTitle(next, locale))
                  .replace("{date}", shortDate(next.on_date, locale))
              : t("calendar.emptyTitle", locale)
          }
          hint={t("calendar.emptyBody", locale)}
          action={
            next ? (
              <Link href={`/calendar?m=${next.on_date.slice(0, 7)}`} className={buttonVariants({ variant: "secondary" })}>
                {longMonthYear(next.on_date, locale)}
                <ChevronRightIcon />
              </Link>
            ) : undefined
          }
        />
      ) : (
        <Card flush>
          <div className="p-4 pb-0 sm:p-5 sm:pb-0">
            <CardTitle>{t("calendar.agendaTitle", locale)}</CardTitle>
          </div>
          <ul className="divide-y divide-sand-200">
            {carried.length > 0 ? (
              <li className="p-4 sm:p-5">
                <p className="text-sm font-semibold text-status-overdue">{t("calendar.carriedOver", locale)}</p>
                <ul className="mt-2 space-y-2">{carried.map((i) => itemRow(i, true))}</ul>
              </li>
            ) : null}
            {byHours.length > 0 ? (
              <li className="p-4 sm:p-5">
                <p className="text-sm font-semibold text-ink">{t("calendar.dueByHours", locale)}</p>
                <ul className="mt-2 space-y-2">
                  {byHours.map((l) => {
                    const m = machineById.get(l.machine_id);
                    const look = stateLook(l.status === "overdue" ? "overdue" : "due_soon");
                    return (
                      <li key={l.id}>
                        <Link
                          href={withTab(`/machines/${l.machine_id}`, "servicing")}
                          className="focus-ring flex min-h-[48px] flex-wrap items-start justify-between gap-2 rounded-lg border border-sand-200 px-3 py-2.5 hover:bg-sand-50"
                        >
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-ink">{l.task}</span>
                            <span className="mt-0.5 block text-xs text-sand-600">
                              {m?.name ?? t("calendar.noMachine", locale)}
                              {l.next_due_reading != null
                                ? ` · ${t("calendar.dueAtReading", locale).replace("{reading}", meterReading(l.next_due_reading, m?.meter_type, locale))}`
                                : ""}
                            </span>
                          </span>
                          <Badge tone={look.tone}>{t(look.labelKey, locale)}</Badge>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ) : null}
            {days
              .filter((d) => grouped.has(d))
              .map((day) => (
                <li key={day} id={`day-${day}`} className="scroll-mt-20 p-4 sm:p-5">
                  <p className="text-sm font-semibold text-ink">
                    {shortDate(day, locale)}
                    {day === today ? (
                      <span className="ml-2 text-xs font-medium text-brand-ink">
                        {t("calendar.today", locale)}
                      </span>
                    ) : null}
                  </p>
                  <ul className="mt-2 space-y-2">{(grouped.get(day) ?? []).map((i) => itemRow(i))}</ul>
                </li>
              ))}
          </ul>
        </Card>
      )}
    </PageContainer>
  );
}
