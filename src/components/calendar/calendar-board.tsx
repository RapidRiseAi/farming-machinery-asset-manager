"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { createTask, deleteTask, toggleTaskDone, updateTask } from "@/app/(app)/calendar/actions";
import type { BoardEntry } from "@/lib/calendar-board";
import type { CalendarKind, CalendarState } from "@/lib/calendar";
import { canChangeTask } from "@/lib/calendar-tasks";
import type { CalendarWords } from "@/lib/calendar-words";
import { gridDays, monthRange, shiftDay, shiftMonth, weekdayIndex } from "@/lib/days";
import { publicHoliday } from "@/lib/sa-holidays";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import {
  CalendarIcon, CashIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, DocumentsIcon, JobCardsIcon, MachinesIcon, PlusIcon,
  ReceiptIcon, RepeatIcon, RouteIcon, TrashIcon, UserIcon, WarningIcon, WorkIcon, ChecklistIcon,
} from "@/components/ui/icons";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { MonthGrid } from "./month-grid";
import { TaskFields, type TaskPerson, type TaskVehicle } from "./task-form";

/** A service due by the meter: no date, so it is with today's work rather than on the grid. */
export type MeterEntry = { id: string; title: string; line: string; href: string; state: CalendarState };

export type CalendarBoardProps = {
  words: CalendarWords;
  today: string;
  /** What the address asked for. No day: the whole month, listed. */
  month: string;
  day: string | null;
  /** Set, and new each time, when this page is the answer to a save: the board goes where the save went. */
  landed: string | null;
  entries: BoardEntry[];
  /** The stretch of days `entries` covers: this month's page and the months either side. */
  loaded: { from: string; to: string };
  /** Overdue from before today, whichever month is on screen. */
  late: BoardEntry[];
  byMeter: MeterEntry[];
  /** The next thing after an empty month. */
  next: { day: string; title: string } | null;
  me: string;
  people: TaskPerson[];
  vehicles: TaskVehicle[];
  /** Owners and managers give tasks to anyone and change any task. */
  manager: boolean;
  /** What this person may add besides a task: where each starts (the day is added to the address), or null. */
  addJob: string | null;
  addTrip: string | null;
};

const KIND_ICON: Record<CalendarKind, typeof CalendarIcon> = {
  service_due: MachinesIcon,
  job_card: JobCardsIcon,
  licence: DocumentsIcon,
  driver_document: UserIcon,
  work_request: WorkIcon,
  finance_instalment: CashIcon,
  contract_notice: DocumentsIcon,
  contract_end: DocumentsIcon,
  task: ChecklistIcon,
  trip: RouteIcon,
  fine_deadline: WarningIcon,
  warranty_end: DocumentsIcon,
  invoice_due: ReceiptIcon,
};

const STATE_TINT: Record<CalendarState, string> = {
  overdue: "bg-callout-danger-bg text-callout-danger-ink",
  due_soon: "bg-callout-warn-bg text-callout-warn-ink",
  ok: "bg-brand-tint text-brand-ink",
};

/** What "Show" can keep in sight: the kinds a person thinks of together. */
const SHOW_GROUPS = ["work", "trips", "papers", "money", "tasks"] as const;
type ShowGroup = (typeof SHOW_GROUPS)[number];
const GROUP_OF: Record<CalendarKind, ShowGroup> = {
  service_due: "work", job_card: "work", work_request: "work",
  trip: "trips",
  licence: "papers", driver_document: "papers", contract_notice: "papers", contract_end: "papers", warranty_end: "papers", fine_deadline: "papers",
  finance_instalment: "money", invoice_due: "money",
  task: "tasks",
};
/** Fewer things than this are read faster than they are filtered. */
const SHOW_FROM = 12;

/** This many late things before "Show all": the day's own work stays in sight above them. */
const LATE_SHOWN = 4;

/**
 * The calendar (28 Dec 2026, open request 48, the founder: "when i click on a date i want to see those items and be able
 * to add something for that day"). A month on top, the chosen day under it (beside it on a laptop) with everything on
 * it and one Add for that day. Today is chosen on arrival, and carries what is still open from before: what is late, and
 * services due by the meter, which have no date of their own.
 *
 * Choosing a day never asks the server: the months either side come with the page. The address follows the choice, so
 * a refresh, a Back and a shared link open the same day, and a save comes back to it.
 */
export function CalendarBoard(p: CalendarBoardProps) {
  const { words: w, today, loaded } = p;
  const [only, setOnly] = useState<ShowGroup | "">("");
  const kept = useCallback((e: BoardEntry) => !only || GROUP_OF[e.kind] === only, [only]);
  const entries = useMemo(() => p.entries.filter(kept), [p.entries, kept]);
  const late = useMemo(() => p.late.filter(kept), [p.late, kept]);
  const byMeter = !only || only === "work" ? p.byMeter : [];
  const groups = useMemo(() => new Set([...p.entries, ...p.late].map((e) => GROUP_OF[e.kind])), [p.entries, p.late]);
  const canChoose = !!only || (groups.size > 1 && p.entries.length >= SHOW_FROM);
  const router = useRouter();
  const [month, setMonth] = useState(p.month);
  const [day, setDay] = useState<string | null>(p.day);
  const [turn, setTurn] = useState<"next" | "prev" | null>(null);
  const [fetching, startFetching] = useTransition();
  const panel = useRef<HTMLDivElement>(null);
  const reveal = useRef(false);

  // A task moved to another day takes its row, and the form in it, off this one: nothing is left here to be started
  // afresh by the save, so the board would stay on the day it left (28 Dec 2026).
  const [answered, setAnswered] = useState(p.landed);
  if (p.landed !== answered) {
    setAnswered(p.landed);
    if (p.landed) {
      setMonth(p.month);
      setDay(p.day);
      // What was just saved must be seen.
      setOnly("");
    }
  }

  const byDay = useMemo(() => {
    const out = new Map<string, BoardEntry[]>();
    for (const e of entries) out.set(e.day, [...(out.get(e.day) ?? []), e]);
    return out;
  }, [entries]);

  const show = useCallback((toMonth: string, toDay: string | null) => {
    setTurn(toMonth === month ? null : toMonth > month ? "next" : "prev");
    setMonth(toMonth);
    setDay(toDay);
    const address = toDay ? `/calendar?d=${toDay}` : `/calendar?m=${toMonth}`;
    // The months either side of this one, fetched as it opens, so the next turn has its days already.
    const wanted = [gridDays(shiftMonth(toMonth, -1))[0], gridDays(shiftMonth(toMonth, 1)).at(-1)!];
    if (wanted[0] >= loaded.from && wanted[1] <= loaded.to) window.history.replaceState(null, "", address);
    else startFetching(() => router.replace(address, { scroll: false }));
  }, [month, loaded.from, loaded.to, router]);

  const pick = (to: string) => {
    reveal.current = true;
    show(to.slice(0, 7), to);
  };
  // A new month opens on its list; this month opens on today.
  const turnMonth = (by: 1 | -1) => {
    const to = shiftMonth(month, by);
    show(to, today.startsWith(to) ? today : null);
  };

  // A tap on a day answers under the grid: on a small phone, bring that into sight.
  useEffect(() => {
    if (!reveal.current) return;
    reveal.current = false;
    const at = panel.current?.getBoundingClientRect();
    if (!at || at.left > 200) return; // beside the grid (a laptop): in sight already
    const under = at.top + 150 - (window.innerHeight - 72);
    if (under > 0) window.scrollBy({ top: under, behavior: "smooth" });
  }, [day]);

  const monthName = `${w.months[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
  const longDay = (d: string) =>
    `${w.days[weekdayIndex(d)]} ${Number(d.slice(8))} ${w.months[Number(d.slice(5, 7)) - 1]}${d.slice(0, 4) === today.slice(0, 4) ? "" : ` ${d.slice(0, 4)}`}`;
  const monthDay = (d: string) => `${w.days[weekdayIndex(d)]} ${Number(d.slice(8))} ${w.months[Number(d.slice(5, 7)) - 1]}`;
  const near = (d: string) => (d === today ? w.today : d === shiftDay(today, 1) ? w.tomorrow : d === shiftDay(today, -1) ? w.yesterday : null);
  const count = (n: number) => (n === 1 ? w.itemsOne : w.itemsMany.replace("{n}", String(n)));
  const holidayText = (d: string) => {
    const holiday = publicHoliday(d);
    return holiday ? w.holidayOn.replace("{name}", w.holidays[holiday]) : null;
  };
  const dayName = (d: string, on: readonly BoardEntry[]) => {
    const lateOn = on.filter((e) => e.state === "overdue").length;
    return [longDay(d), near(d), on.length ? count(on.length) : null, lateOn ? w.countOverdue.replace("{n}", String(lateOn)) : null, holidayText(d)].filter(Boolean).join(", ");
  };

  const covered = gridDays(month)[0] >= loaded.from && monthRange(month).to <= loaded.to;
  const inMonth = entries.filter((e) => e.day.startsWith(month) && !e.ahead);
  const isThisMonth = today.startsWith(month);
  const overdueCount = isThisMonth ? late.length + byMeter.filter((m) => m.state === "overdue").length : inMonth.filter((e) => e.state === "overdue").length;
  const soonCount = inMonth.filter((e) => e.state === "due_soon" && !e.done).length + (isThisMonth ? byMeter.filter((m) => m.state !== "overdue").length : 0);

  const addDay = day ?? (isThisMonth ? today : `${month}-01`);
  const back = <><input type="hidden" name="day" value={day ?? ""} /><input type="hidden" name="month" value={month} /></>;
  const withDay = (href: string) => `${href}${href.includes("?") ? "&" : "?"}on=${addDay}`;
  const others = [
    p.addJob ? { label: w.addJobKind, icon: <JobCardsIcon />, href: withDay(p.addJob) } : null,
    p.addTrip ? { label: w.addTripKind, icon: <RouteIcon />, href: withDay(p.addTrip) } : null,
  ].filter((o) => o !== null);

  const add = (
    <DialogForm trigger={w.add} triggerIcon={<PlusIcon />} triggerVariant="primary" triggerSize="sm" triggerLabel={w.addOn.replace("{day}", longDay(addDay))}
      title={w.addOn.replace("{day}", longDay(addDay))} closeLabel={w.close} size="md">
      {others.length > 0 ? (
        <div role="group" aria-label={w.whatToAdd} className={cn("mb-4 grid gap-2", others.length === 2 ? "grid-cols-3" : "grid-cols-2")}>
          <span aria-current="true" className="flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-xl border-2 border-brand-600 bg-brand-tint px-1.5 text-center text-xs font-semibold leading-4 text-brand-ink dark:border-brand-300">
            <ChecklistIcon className="text-xl" aria-hidden />{w.addTaskKind}
          </span>
          {others.map((o) => (
            <Link key={o.href} href={o.href} className="focus-ring flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-xl border border-edge-mid bg-surface px-1.5 text-center text-xs font-semibold leading-4 text-ink hover:bg-surface-hover active:translate-y-px">
              <span aria-hidden className="text-xl text-brand-ink">{o.icon}</span>{o.label}
            </Link>
          ))}
        </div>
      ) : null}
      <form action={createTask}>
        <RequestIdInput action="calendar:task" />
        {back}
        <TaskFields words={w} idPrefix="tk-new" day={addDay} today={today} me={p.me} people={p.people} vehicles={p.vehicles} canAssign={p.manager} />
        <DialogActions cancelLabel={w.cancel}>
          <SubmitButton variant="primary">{w.addTaskSave}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  // Under "Overdue" a line says which day, and not "Overdue" again.
  const row = (e: BoardEntry, underLate = false) => (
    <EntryRow key={e.key} e={underLate ? { ...e, badge: null } : e} w={w} date={underLate ? shortDay(e.day, w) : null} back={back}
      mine={!!e.task && canChangeTask(e.task, p.me, p.manager)}
      nextOn={e.ahead && e.task ? w.nextOn.replace("{date}", shortDay(e.task.due_date, w)) : null}
      form={e.task ? (
        <TaskFields words={w} idPrefix={`tk-${e.key}`} task={e.task} day={e.day} today={today} me={p.me} people={p.people} vehicles={p.vehicles} canAssign={p.manager} />
      ) : null}
    />
  );

  const dueNow = isThisMonth && (day === today || day === null) ? (
    <>
      {late.length > 0 && day === today ? <Late key="late" entries={late} w={w} row={row} /> : null}
      {byMeter.length > 0 ? (
        <Group title={w.byMeter}>
          {byMeter.map((m) => (
            <li key={m.id}>
              <Line href={m.href} icon={<MachinesIcon />} state={m.state} title={m.title} line={m.line}
                badge={m.state === "overdue" ? <Badge tone="danger">{w.overdue}</Badge> : null} />
            </li>
          ))}
        </Group>
      ) : null}
    </>
  ) : null;

  const onDay = day ? byDay.get(day) ?? [] : [];
  const listed = day ? [] : [...byDay.keys()].filter((d) => d.startsWith(month)).sort();
  // The whole of this month starts with what is late from the months before it.
  const older = !day && isThisMonth ? late.filter((e) => e.day < `${month}-01`) : [];
  const nothing = !day && listed.length === 0 && older.length === 0 && !dueNow;

  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start xl:gap-6 2xl:grid-cols-[minmax(0,1fr)_25rem]">
      <Card className="overflow-hidden p-3 sm:p-4">
        <div className="mb-2 flex items-center justify-between gap-2 pl-1.5">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold capitalize tracking-tight text-ink" aria-live="polite">{monthName}</h2>
            {/* One line whatever is beside it: what does not fit is left out, so the month never moves under a finger. */}
            <p className="flex h-[1.125rem] flex-wrap gap-x-2 overflow-hidden whitespace-nowrap text-xs text-ink-muted sm:h-[1.375rem] sm:text-sm">
              {overdueCount > 0 ? <span className="font-semibold text-status-overdue">{w.countOverdue.replace("{n}", String(overdueCount))}</span> : null}
              {soonCount > 0 ? <span>{w.countDueSoon.replace("{n}", String(soonCount))}</span> : null}
              {overdueCount + soonCount === 0 && inMonth.length > 0 ? <span>{count(inMonth.length)}</span> : null}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {day !== today ? (
              <button type="button" onClick={() => show(today.slice(0, 7), today)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{w.today}</button>
            ) : null}
            <button type="button" onClick={() => turnMonth(-1)} aria-label={w.prevMonth} className={ROUND}><ChevronLeftIcon /></button>
            <button type="button" onClick={() => turnMonth(1)} aria-label={w.nextMonth} className={ROUND}><ChevronRightIcon /></button>
          </div>
        </div>
        <div key={month} aria-busy={(fetching && !covered) || undefined}
          className={cn(turn === "next" && "fw-month-next", turn === "prev" && "fw-month-prev", fetching && !covered && "animate-pulse")}>
          <MonthGrid month={month} day={day} today={today} entries={byDay} label={monthName} weekdays={w.daysShort} moreWord={w.more}
            dayName={dayName} onDay={pick} onMonth={turnMonth} />
        </div>
        {canChoose ? (
          <label className="mt-3 flex items-center justify-end gap-2 border-t border-edge-soft pt-3 text-sm text-ink-muted">
            {w.show}
            <Select value={only} onChange={(e) => setOnly(e.target.value as ShowGroup | "")} className={cn("w-auto min-w-[9rem]", only && "border-brand-600 bg-brand-tint font-semibold")}>
              <option value="">{w.showEverything}</option>
              {SHOW_GROUPS.filter((g) => groups.has(g)).map((g) => <option key={g} value={g}>{w.showGroups[g]}</option>)}
            </Select>
          </label>
        ) : null}
      </Card>

      <div ref={panel} className="min-w-0 lg:sticky lg:top-6">
        <Card flush className="overflow-hidden">
          <div className="flex items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <h2 className="section-mark text-base font-bold tracking-tight text-ink sm:text-lg">{day ? longDay(day) : w.allOf.replace("{month}", w.months[Number(month.slice(5)) - 1])}</h2>
              <p className="mt-0.5 text-sm text-ink-muted">
                {day
                  ? [near(day), holidayText(day), !near(day) && !publicHoliday(day) && onDay.length > 0 ? count(onDay.length) : null].filter(Boolean).join(" · ")
                  : inMonth.length > 0 ? count(inMonth.length) : null}
              </p>
            </div>
            <div className="shrink-0">{add}</div>
          </div>

          <div className="border-t border-edge-soft">
            {day ? (
              onDay.length > 0 ? <ul className="divide-y divide-edge-soft">{onDay.map((e) => row(e))}</ul>
                : covered ? <p className="px-4 py-5 text-sm text-ink-muted">{w.dayEmpty}</p>
                  : <p className="px-4 py-5"><span className="block h-4 w-2/3 animate-pulse rounded bg-sand-100" /></p>
            ) : null}
            {older.length > 0 ? <Late entries={older} w={w} row={row} /> : null}
            {dueNow}
            {listed.map((d) => (
              <Group key={d} title={`${monthDay(d)}${near(d) ? ` · ${near(d)}` : ""}`} onTitle={() => pick(d)}>
                {(byDay.get(d) ?? []).map((e) => row(e))}
              </Group>
            ))}
            {nothing ? (
              <div className="flex flex-col items-start gap-3 px-4 py-5 text-sm text-ink-muted">
                <p>{w.monthEmpty.replace("{month}", w.months[Number(month.slice(5)) - 1])}</p>
                {p.next && !only && p.month === month ? (
                  <button type="button" onClick={() => pick(p.next!.day)} className={buttonVariants({ variant: "secondary", size: "sm", className: "h-auto min-h-[44px] whitespace-normal text-left" })}>
                    {w.nextUp.replace("{title}", () => p.next!.title).replace("{date}", shortDay(p.next.day, w))}
                    <ChevronRightIcon className="shrink-0" />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {day ? (
            inMonth.length > onDay.length ? (
              <div className="border-t border-edge-soft p-3">
                <button type="button" onClick={() => show(month, null)} className={buttonVariants({ variant: "ghost", fullWidth: true, size: "sm" })}>
                  <CalendarIcon />{w.allOf.replace("{month}", w.months[Number(month.slice(5)) - 1])}
                </button>
              </div>
            ) : null
          ) : isThisMonth ? (
            <div className="border-t border-edge-soft p-3">
              <button type="button" onClick={() => show(month, today)} className={buttonVariants({ variant: "ghost", fullWidth: true, size: "sm" })}>
                <ChevronLeftIcon />{w.backTo.replace("{day}", w.today.toLowerCase())}
              </button>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

const ROUND = "focus-ring grid size-11 place-items-center rounded-full bg-surface-sunken text-xl text-ink hover:bg-sand-200 active:translate-y-px";

/** "Wed 30 December": a day inside a sentence or on a row. */
function shortDay(d: string, w: CalendarWords): string {
  return `${w.daysShort[weekdayIndex(d)]} ${Number(d.slice(8))} ${w.months[Number(d.slice(5, 7)) - 1]}`;
}

function Group({ title, tone, onTitle, children }: { title: string; tone?: "danger"; onTitle?: () => void; children: ReactNode }) {
  const look = cn("px-4 pb-1 pt-3 text-left text-sm font-semibold", tone === "danger" ? "text-status-overdue" : "text-ink");
  return (
    <div className="border-t border-edge-soft first:border-t-0">
      {onTitle ? <button type="button" onClick={onTitle} className={cn(look, "focus-ring flex min-h-11 w-full items-end rounded-lg hover:text-brand-ink")}>{title}</button> : <h3 className={look}>{title}</h3>}
      <ul className="divide-y divide-edge-soft">{children}</ul>
    </div>
  );
}

/** What is late from before, the oldest first, a few at a time. */
function Late({ entries, w, row }: { entries: BoardEntry[]; w: CalendarWords; row: (e: BoardEntry, underLate?: boolean) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, LATE_SHOWN);
  return (
    <>
      <Group title={w.overdue} tone="danger">{shown.map((e) => row(e, true))}</Group>
      {shown.length < entries.length ? (
        <div className="px-3 pb-3">
          <button type="button" onClick={() => setAll(true)} className={buttonVariants({ variant: "ghost", size: "sm", fullWidth: true })}>
            {w.showAll.replace("{n}", String(entries.length))}
          </button>
        </div>
      ) : null}
    </>
  );
}

const LINE = "focus-ring flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors focus-visible:ring-inset hover:bg-surface-hover active:bg-sand-100";

function Words({ title, line, time, done }: { title: string; line: string; time?: string | null; done?: boolean }) {
  return (
    <span className="min-w-0 flex-1">
      <span className={cn("block break-words text-sm font-semibold", done ? "text-ink-muted line-through" : "text-ink")}>{title}</span>
      {time || line ? (
        <span className="mt-0.5 block text-sm text-ink-muted">
          {time ? <span className="font-semibold tabular-nums text-ink">{time}</span> : null}{time && line ? " · " : ""}{line}
        </span>
      ) : null}
    </span>
  );
}

/** A line that opens something: its kind in a square in the colour of its state, what it is, and what it is about. */
function Line({ href, icon, state, title, line, time, badge }: { href: string; icon: ReactNode; state: CalendarState; title: string; line: string; time?: string | null; badge: ReactNode }) {
  return (
    <Link href={href} className={LINE}>
      <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-xl text-lg", STATE_TINT[state])}>{icon}</span>
      <Words title={title} line={line} time={time} />
      {badge}
      <ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle" />
    </Link>
  );
}

function Circle({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cn("grid size-6 place-items-center rounded-full border-2 transition-colors", on ? "border-brand-600 bg-brand-600 text-white" : "border-sand-300 bg-surface text-transparent group-hover/tick:border-brand-600")}>
      <CheckIcon className="text-sm" />
    </span>
  );
}

/** One thing on a day. A task is ticked off where it stands and opens its own form; anything else opens its page. */
function EntryRow({ e, w, date, mine, nextOn, back, form }: {
  e: BoardEntry; w: CalendarWords; date: string | null; mine: boolean; nextOn: string | null; back: ReactNode; form: ReactNode;
}) {
  const badge = e.badge ? <Badge tone={e.badge.tone}>{e.badge.label}</Badge> : null;
  const line = [date, e.line, nextOn].filter(Boolean).join(" · ");
  if (!e.task) {
    const KindIcon = KIND_ICON[e.kind];
    return <li><Line href={e.href} icon={<KindIcon />} state={e.state} title={e.title} line={line} time={e.time} badge={badge} /></li>;
  }
  const task = e.task;
  const words = <Words title={e.title} line={line} time={e.time} done={e.done} />;
  return (
    <li id={e.ahead ? undefined : `task-${e.id}`} className="scroll-mt-24 target:bg-brand-tint/60">
      <div className="flex items-center">
        {mine && !e.ahead ? (
          <form action={toggleTaskDone} className="shrink-0">
            <input type="hidden" name="id" value={task.id} />
            <input type="hidden" name="done" value={e.done ? "0" : "1"} />
            {back}
            <SubmitButton look="plain" spinner={false} pendingText={<Circle on={!e.done} />} aria-pressed={e.done}
              aria-label={(e.done ? w.taskUndo : w.taskTick).replace("{task}", () => task.title)}
              className="group/tick focus-ring ml-2 grid size-12 place-items-center rounded-full hover:bg-sand-100">
              <Circle on={e.done} />
            </SubmitButton>
          </form>
        ) : (
          <span aria-hidden className="ml-2 grid size-12 shrink-0 place-items-center">
            {e.ahead ? <RepeatIcon className="text-xl text-ink-subtle" /> : <Circle on={e.done} />}
          </span>
        )}
        {mine ? (
          <DialogForm triggerLook="bare" triggerClassName={cn(LINE, "min-w-0 flex-1 pl-1.5")}
            trigger={<>{words}{badge}<ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle" /></>}
            title={w.editTask} description={e.title} closeLabel={w.close} size="md">
            <form action={updateTask}>
              <input type="hidden" name="id" value={task.id} />
              <input type="hidden" name="was" value={task.due_date} />
              {back}
              {form}
              <DialogActions cancelLabel={w.cancel}>
                <SubmitButton variant="primary">{w.save}</SubmitButton>
              </DialogActions>
            </form>
            <div className="-mx-5 flex justify-start border-t border-edge-soft px-5 pt-3">
              <ConfirmDialog action={deleteTask} triggerVariant="ghost" triggerSize="sm" triggerIcon={<TrashIcon />} triggerLabel={w.removeTask}
                title={w.removeTaskTitle.replace("{task}", () => task.title)} confirmLabel={w.removeTaskYes} cancelLabel={w.keepIt} closeLabel={w.close}>
                <input type="hidden" name="id" value={task.id} />
                {back}
              </ConfirmDialog>
            </div>
          </DialogForm>
        ) : (
          <div className={cn(LINE, "min-w-0 flex-1 pl-1.5 hover:bg-transparent active:bg-transparent")}>{words}{badge}</div>
        )}
      </div>
    </li>
  );
}
