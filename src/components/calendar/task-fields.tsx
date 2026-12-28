/**
 * The fields of a calendar task, for Add a task and Edit (28 Dec 2026, open request 47). What to do
 * and when first; for whom, the vehicle, the reminder and repeating next; notes under More details.
 * A server component: every field is a plain form control, so it works before the page has started.
 */
import { t, type Lang } from "@/lib/i18n";
import { DEFAULT_REMIND, REMIND_OPTIONS, REPEAT_OPTIONS, remindValue, shortTime, type CalendarTask } from "@/lib/calendar-tasks";
import { DialogFields, DialogSection } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export type TaskPerson = { id: string; name: string };
export type TaskVehicle = { id: string; name: string };

export function TaskFields({
  locale,
  idPrefix,
  task,
  defaultDate,
  me,
  people,
  vehicles,
  canAssign,
}: {
  locale: Lang;
  /** Keeps ids unique when several task dialogs share a page. */
  idPrefix: string;
  task?: CalendarTask;
  defaultDate: string;
  me: string;
  people: TaskPerson[];
  vehicles: TaskVehicle[];
  /** An owner or manager gives tasks to anyone; anyone else keeps their own. */
  canAssign: boolean;
}) {
  const id = (k: string) => `${idPrefix}-${k}`;
  const who = task?.assigned_to ?? "";
  // A task given to someone who has since left the team still names them.
  const shownPeople = who && !people.some((p) => p.id === who) ? [...people, { id: who, name: t("calendar.someoneElse", locale) }] : people;
  return (
    <DialogFields>
      <div className="sm:col-span-2">
        <Field label={t("calendar.taskTitle", locale)} htmlFor={id("title")} required>
          <Input id={id("title")} name="title" required maxLength={200} defaultValue={task?.title ?? ""}
            placeholder={t("calendar.taskTitleHint", locale)} />
        </Field>
      </div>
      {/* In pairs on a phone too (open request 47): a short form, the map's feel. */}
      <div className="grid grid-cols-2 gap-3 sm:col-span-2">
      <Field label={t("calendar.taskDate", locale)} htmlFor={id("date")} required>
        <Input id={id("date")} name="due_date" type="date" required defaultValue={task?.due_date ?? defaultDate} />
      </Field>
      <Field label={t("calendar.taskTime", locale)} htmlFor={id("time")} hint={t("calendar.taskTimeHint", locale)}>
        <Input id={id("time")} name="due_time" type="time" defaultValue={shortTime(task?.due_time)} />
      </Field>
      </div>
      {canAssign ? (
        <Field label={t("calendar.taskFor", locale)} htmlFor={id("who")}>
          <Select id={id("who")} name="assigned_to" defaultValue={who}>
            <option value="">{t("calendar.taskForMe", locale)}</option>
            {shownPeople.filter((p) => p.id !== me).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </Field>
      ) : (
        // Kept as it is: someone else's task they were given stays theirs.
        <input type="hidden" name="assigned_to" value={who} />
      )}
      <div className="grid grid-cols-2 gap-3 sm:col-span-2">
      <Field label={t("calendar.taskRemind", locale)} htmlFor={id("remind")}>
        <Select id={id("remind")} name="remind_minutes" defaultValue={task ? remindValue(task.remind_minutes) : DEFAULT_REMIND}>
          {REMIND_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{t(o.key, locale)}</option>
          ))}
        </Select>
      </Field>
      <Field label={t("calendar.taskRepeat", locale)} htmlFor={id("repeat")}>
        <Select id={id("repeat")} name="repeat" defaultValue={task?.repeat ?? "none"}>
          {REPEAT_OPTIONS.map((r) => (
            <option key={r} value={r}>{t(`calendar.repeat.${r}`, locale)}</option>
          ))}
        </Select>
      </Field>
      </div>
      {vehicles.length > 0 ? (
        <Field label={t("calendar.taskVehicle", locale)} htmlFor={id("vehicle")}>
          <Select id={id("vehicle")} name="machine_id" defaultValue={task?.machine_id ?? ""}>
            <option value="">{t("calendar.taskNoVehicle", locale)}</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </Select>
        </Field>
      ) : (
        <input type="hidden" name="machine_id" value={task?.machine_id ?? ""} />
      )}
      <DialogSection title={t("calendar.taskMore", locale)} defaultOpen={!!task?.notes}>
        <div className="sm:col-span-2">
          <Field label={t("calendar.taskNotes", locale)} htmlFor={id("notes")}>
            <Textarea id={id("notes")} name="notes" rows={3} maxLength={2000} defaultValue={task?.notes ?? ""} />
          </Field>
        </div>
      </DialogSection>
    </DialogFields>
  );
}
