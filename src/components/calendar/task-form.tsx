"use client";

import { useRef } from "react";
import { DEFAULT_REMIND, remindValue, shortTime, type CalendarTask } from "@/lib/calendar-tasks";
import type { CalendarWords } from "@/lib/calendar-words";
import { shiftDay } from "@/lib/days";
import { DialogFields, DialogSection } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export type TaskPerson = { id: string; name: string };
export type TaskVehicle = { id: string; name: string };

/** What a new task's reminder starts on: the day before, unless that has gone by already. */
function defaultRemind(day: string, time: string, today: string): string {
  if (day > today) return DEFAULT_REMIND;
  return time ? "0" : "";
}

/**
 * The fields of a calendar task, for Add and Edit (28 Dec 2026, open request 47; on the board since 48). What to do
 * and when first; for whom, the vehicle, the reminder and repeating next; notes under More details.
 *
 * Every field keeps its own value (no React state), because a refused save puts back what was typed straight into
 * the boxes (dialog-form.tsx, restoreFields). The quick days and the reminder's starting value write to the boxes
 * the same way.
 */
export function TaskFields({
  words,
  idPrefix,
  task,
  day,
  today,
  me,
  people,
  vehicles,
  canAssign,
}: {
  words: CalendarWords;
  /** Keeps ids unique when several task dialogs share a page. */
  idPrefix: string;
  task?: CalendarTask;
  /** The day a new task starts on: the one that was tapped. */
  day: string;
  today: string;
  me: string;
  people: TaskPerson[];
  vehicles: TaskVehicle[];
  /** An owner or manager gives tasks to anyone; anyone else keeps their own. */
  canAssign: boolean;
}) {
  const id = (k: string) => `${idPrefix}-${k}`;
  const dateBox = useRef<HTMLInputElement>(null);
  const timeBox = useRef<HTMLInputElement>(null);
  const remindBox = useRef<HTMLSelectElement>(null);
  const remindChosen = useRef(!!task);
  const who = task?.assigned_to ?? "";
  // A task given to someone who has since left the team still names them.
  const shown = who && !people.some((p) => p.id === who) ? [...people, { id: who, name: words.someoneElse }] : people;

  const followDay = () => {
    if (remindChosen.current || !remindBox.current) return;
    remindBox.current.value = defaultRemind(dateBox.current?.value ?? "", timeBox.current?.value ?? "", today);
  };
  const quick = [
    { label: words.today, day: today },
    { label: words.tomorrow, day: shiftDay(today, 1) },
    { label: words.inAWeek, day: shiftDay(today, 7) },
  ];

  return (
    <DialogFields>
      <div className="sm:col-span-2">
        <Field label={words.taskTitle} htmlFor={id("title")} required>
          <Input id={id("title")} name="title" required maxLength={200} defaultValue={task?.title ?? ""} placeholder={words.taskTitleHint} autoComplete="off" />
        </Field>
      </div>
      <div className="flex flex-col gap-2 sm:col-span-2">
        <div className="grid grid-cols-2 gap-3">
          <Field label={words.taskDate} htmlFor={id("date")} required>
            <Input ref={dateBox} id={id("date")} name="due_date" type="date" required defaultValue={task?.due_date ?? day} onChange={followDay} />
          </Field>
          <Field label={words.taskTime} htmlFor={id("time")}>
            <Input ref={timeBox} id={id("time")} name="due_time" type="time" defaultValue={shortTime(task?.due_time)} onChange={followDay} aria-describedby={id("timehint")} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={words.quickDay}>
          {quick.map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => {
                if (dateBox.current) dateBox.current.value = q.day;
                followDay();
              }}
              className="focus-ring inline-flex min-h-[44px] items-center rounded-full bg-surface-sunken px-3.5 text-sm font-medium text-ink hover:bg-sand-200 active:translate-y-px"
            >
              {q.label}
            </button>
          ))}
          <span id={id("timehint")} className="sr-only">{words.taskTimeHint}</span>
        </div>
      </div>
      {canAssign ? (
        <Field label={words.taskFor} htmlFor={id("who")}>
          <Select id={id("who")} name="assigned_to" defaultValue={who}>
            <option value="">{words.taskForMe}</option>
            {shown.filter((p) => p.id !== me).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </Field>
      ) : (
        // Kept as it is: someone else's task they were given stays theirs.
        <input type="hidden" name="assigned_to" value={who} />
      )}
      {vehicles.length > 0 ? (
        <Field label={words.taskVehicle} htmlFor={id("vehicle")}>
          <Select id={id("vehicle")} name="machine_id" defaultValue={task?.machine_id ?? ""}>
            <option value="">{words.taskNoVehicle}</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </Select>
        </Field>
      ) : (
        <input type="hidden" name="machine_id" value={task?.machine_id ?? ""} />
      )}
      <div className="grid grid-cols-2 gap-3 sm:col-span-2">
        <Field label={words.taskRemind} htmlFor={id("remind")}>
          <Select
            ref={remindBox}
            id={id("remind")}
            name="remind_minutes"
            defaultValue={task ? remindValue(task.remind_minutes) : defaultRemind(day, "", today)}
            onChange={() => { remindChosen.current = true; }}
          >
            {words.remind.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
        </Field>
        <Field label={words.taskRepeat} htmlFor={id("repeat")}>
          <Select id={id("repeat")} name="repeat" defaultValue={task?.repeat ?? "none"}>
            {words.repeat.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </Select>
        </Field>
      </div>
      <DialogSection title={words.taskMore} defaultOpen={!!task?.notes}>
        <div className="sm:col-span-2">
          <Field label={words.taskNotes} htmlFor={id("notes")}>
            <Textarea id={id("notes")} name="notes" rows={3} maxLength={2000} defaultValue={task?.notes ?? ""} />
          </Field>
        </div>
      </DialogSection>
    </DialogFields>
  );
}
