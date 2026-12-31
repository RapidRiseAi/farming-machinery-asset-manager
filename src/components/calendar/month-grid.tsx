"use client";

import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { BoardEntry } from "@/lib/calendar-board";
import { gridDays, shiftDay, shiftDayByMonths, weekdayIndex } from "@/lib/days";
import { cn } from "@/components/ui/cn";
import { KIND_ICON } from "./kind-icon";

/** A dot in the colour of what it stands for; the words are in the day's list. */
function markOf(e: BoardEntry): string {
  if (e.done || e.ahead) return "bg-sand-300";
  return e.state === "overdue" ? "bg-status-overdue" : e.state === "due_soon" ? "bg-gold-500" : "bg-status-ok";
}

/** The same on a laptop, where there is room for its name: a line in the state's own tint. */
function lineOf(e: BoardEntry): string {
  if (e.done) return "bg-surface-sunken text-ink-subtle line-through";
  if (e.ahead) return "bg-surface-sunken text-ink-muted";
  return e.state === "overdue" ? "bg-callout-danger-bg text-callout-danger-ink" : e.state === "due_soon" ? "bg-callout-warn-bg text-callout-warn-ink" : "bg-brand-tint text-brand-ink";
}

/** A task that comes round every day would put a dot on every day: it is in the day's list, not on the grid. */
const onGrid = (e: BoardEntry) => !(e.ahead && e.task?.repeat === "daily");

/**
 * A month as whole weeks from Monday, every day of it a button (28 Dec 2026, open request 48: "when i click on a date
 * i want to see those items"). On a phone a day is its number and up to three dots; on a laptop there is room for the
 * first three things, by the vehicle or the person they are about. Swipe for the month before or after, or use the arrows above it; the arrow keys walk the
 * days, Page Up and Page Down the months.
 */
export function MonthGrid({
  month,
  day,
  today,
  entries,
  label,
  weekdays,
  moreWord,
  dayName,
  onDay,
  onMonth,
}: {
  month: string;
  day: string | null;
  today: string;
  entries: ReadonlyMap<string, BoardEntry[]>;
  label: string;
  weekdays: readonly string[];
  /** "{n} more" */
  moreWord: string;
  /** What a day is called aloud: "Monday 28 December, today, 2 items, 1 overdue". */
  dayName: (day: string, onDay: readonly BoardEntry[]) => string;
  onDay: (day: string) => void;
  onMonth: (by: 1 | -1) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);

  // The arrow keys move the choice; the keyboard follows it once the new day is on the page.
  useEffect(() => {
    const to = focusNext.current;
    if (!to) return;
    focusNext.current = null;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${to}"]`)?.focus();
  });

  const days = gridDays(month);
  // One stop for the Tab key: the chosen day, else today, else the first of the month.
  const stop = day && days.includes(day) ? day : days.includes(today) && today.startsWith(month) ? today : `${month}-01`;

  const onKeyDown = (e: KeyboardEvent) => {
    const from = (e.target as HTMLElement).dataset.day;
    if (!from) return;
    const to =
      e.key === "ArrowLeft" ? shiftDay(from, -1)
        : e.key === "ArrowRight" ? shiftDay(from, 1)
          : e.key === "ArrowUp" ? shiftDay(from, -7)
            : e.key === "ArrowDown" ? shiftDay(from, 7)
              : e.key === "PageUp" ? shiftDayByMonths(from, -1)
                : e.key === "PageDown" ? shiftDayByMonths(from, 1)
                  : e.key === "Home" ? shiftDay(from, -weekdayIndex(from))
                    : e.key === "End" ? shiftDay(from, 6 - weekdayIndex(from))
                      : null;
    if (!to) return;
    e.preventDefault();
    focusNext.current = to;
    onDay(to);
  };

  const onPointerDown = (e: PointerEvent) => {
    swiped.current = false;
    touch.current = e.pointerType === "mouse" ? null : { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    const from = touch.current;
    touch.current = null;
    if (!from) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) < 1.6 * Math.abs(dy)) return;
    swiped.current = true;
    onMonth(dx < 0 ? 1 : -1);
  };

  return (
    <div
      ref={grid}
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => { touch.current = null; }}
      // The tap that ends a swipe is not a choice of day.
      onClickCapture={(e) => { if (swiped.current) { swiped.current = false; e.preventDefault(); e.stopPropagation(); } }}
      // Sideways is ours, up and down stays the page's.
      className="touch-pan-y select-none"
    >
      <div className="grid grid-cols-7 text-center lg:text-left" aria-hidden>
        {weekdays.map((w, i) => (
          <span key={w} className={cn("pb-1.5 text-xs font-semibold lg:px-2.5", i > 4 ? "text-ink-subtle" : "text-ink-muted")}>{w}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 lg:gap-px lg:overflow-hidden lg:rounded-xl lg:border lg:border-edge-soft lg:bg-edge-soft">
        {days.map((d) => {
          const all = entries.get(d) ?? [];
          const shown = all.filter(onGrid);
          const outside = !d.startsWith(month);
          const chosen = d === day;
          const isToday = d === today;
          return (
            <button
              key={d}
              type="button"
              data-day={d}
              tabIndex={d === stop ? 0 : -1}
              aria-pressed={chosen}
              aria-current={isToday ? "date" : undefined}
              aria-label={dayName(d, all)}
              onClick={() => onDay(d)}
              className={cn(
                "focus-ring flex min-h-[46px] min-w-0 flex-col items-center gap-0.5 rounded-xl pt-1 focus-visible:ring-inset active:bg-sand-100",
                "lg:min-h-[6.75rem] lg:items-stretch lg:gap-1 lg:rounded-none lg:p-1.5 lg:text-left lg:hover:bg-surface-hover",
                chosen ? "lg:bg-brand-tint" : outside ? "lg:bg-surface-raised" : "lg:bg-surface",
              )}
            >
              <span
                className={cn(
                  "grid size-8 place-items-center rounded-full text-sm tabular-nums transition-colors lg:size-7",
                  chosen ? "bg-brand-600 font-bold text-white"
                    : isToday ? "font-bold text-brand-ink ring-2 ring-inset ring-brand-600 dark:ring-brand-300"
                      : outside ? "text-ink-subtle"
                        : shown.length > 0 ? "font-semibold text-ink" : "text-ink",
                )}
              >
                {Number(d.slice(8))}
              </span>
              <span aria-hidden className="flex h-1.5 items-center gap-[3px] lg:hidden">
                {shown.slice(0, 3).map((e) => (
                  <span key={e.key} className={cn("size-1.5 rounded-full", markOf(e), outside && "opacity-50")} />
                ))}
              </span>
              <span aria-hidden className={cn("hidden min-w-0 flex-col gap-0.5 lg:flex", outside && "opacity-85")}>
                {shown.slice(0, shown.length === 4 ? 4 : 3).map((e) => {
                  const KindIcon = KIND_ICON[e.kind];
                  return (
                    <span key={e.key} title={[e.time, e.title, e.line].filter(Boolean).join(" · ")} className={cn("flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium", lineOf(e))}>
                      <KindIcon className="hidden size-3.5 shrink-0 xl:block" />
                      <span className="truncate">{e.time ? <span className="hidden tabular-nums 2xl:inline">{e.time} </span> : null}{e.short}</span>
                    </span>
                  );
                })}
                {shown.length > 4 ? <span className="pl-1.5 text-xs font-medium text-ink-muted">{moreWord.replace("{n}", String(shown.length - 3))}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
