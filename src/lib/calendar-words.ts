/**
 * Every word the calendar board shows, made on the server (28 Dec 2026, open request 48). The board runs in the
 * browser; importing `t()` there would bring both dictionaries with it, over a megabyte for some sixty phrases.
 */
import { REMIND_OPTIONS, REPEAT_OPTIONS } from "@/lib/calendar-tasks";
import { longMonthYear, weekdayDayMonth } from "@/lib/month-names";
import { localeOf, t, type Lang } from "@/lib/i18n";
import { SA_HOLIDAYS, type SaHoliday } from "@/lib/sa-holidays";

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** "December" / "Desember", taken from the same formatter as every other month on a page. */
function monthNames(locale: Lang): string[] {
  return Array.from({ length: 12 }, (_, i) => longMonthYear(`2026-${String(i + 1).padStart(2, "0")}-15`, locale).replace(/\s*2026.*$/, ""));
}

/** "Monday" / "Maandag", from a week known to start on one (1 June 2026). */
function dayNames(locale: Lang): string[] {
  return WEEK.map((_, i) => weekdayDayMonth(`2026-06-0${i + 1}`, locale).split(/[\s,]+/)[0]);
}

export function calendarWords(locale: Lang) {
  const c = (key: string) => t(`calendar.${key}`, locale);
  return {
    lang: localeOf(locale),
    months: monthNames(locale),
    days: dayNames(locale),
    daysShort: WEEK.map((d) => c(`week${d}`)),
    today: c("today"),
    tomorrow: c("tomorrow"),
    yesterday: c("yesterday"),
    inAWeek: c("inAWeek"),
    quickDay: c("quickDay"),
    prevMonth: c("prevMonth"),
    nextMonth: c("nextMonth"),
    countOverdue: c("countOverdue"),
    countDueSoon: c("countDueSoon"),
    itemsOne: c("itemsOne"),
    itemsMany: c("itemsMany"),
    more: c("more"),
    holidayOn: c("holidayOn"),
    holidays: Object.fromEntries(SA_HOLIDAYS.map((h) => [h, t(`holiday.${h}`, locale)])) as Record<SaHoliday, string>,
    add: c("add"),
    addOn: c("addOn"),
    whatToAdd: c("whatToAdd"),
    addTaskKind: c("addTaskKind"),
    addJobKind: c("addJobKind"),
    addTripKind: c("addTripKind"),
    allOf: c("allOf"),
    backTo: c("backTo"),
    dayEmpty: c("dayEmpty"),
    monthEmpty: c("monthEmpty"),
    nextUp: c("nextUp"),
    overdue: c("stateOverdue"),
    byMeter: c("byMeterTitle"),
    showAll: c("showAll"),
    show: c("show"),
    showEverything: c("showEverything"),
    showEverythingAgain: c("showEverythingAgain"),
    noneShown: c("noneShown"),
    showGroups: { work: c("showWork"), trips: c("showTrips"), papers: c("showPapers"), money: c("showMoney"), tasks: c("showTasks") },
    nextOn: c("nextOn"),
    // The task form.
    editTask: c("editTask"),
    addTaskSave: c("addTaskSave"),
    removeTask: c("removeTask"),
    removeTaskTitle: c("removeTaskTitle"),
    removeTaskYes: c("removeTaskYes"),
    taskTitle: c("taskTitle"),
    taskTitleHint: c("taskTitleHint"),
    taskDate: c("taskDate"),
    taskTime: c("taskTime"),
    taskTimeHint: c("taskTimeHint"),
    taskFor: c("taskFor"),
    taskForMe: c("taskForMe"),
    someoneElse: c("someoneElse"),
    taskRemind: c("taskRemind"),
    taskRepeat: c("taskRepeat"),
    taskVehicle: c("taskVehicle"),
    taskNoVehicle: c("taskNoVehicle"),
    taskMore: c("taskMore"),
    taskNotes: c("taskNotes"),
    taskTick: c("taskTick"),
    taskUndo: c("taskUndo"),
    taskDone: c("taskDoneBadge"),
    remind: REMIND_OPTIONS.map((o) => ({ value: o.value as string, label: t(o.key, locale) })),
    remindMorning: c("remindMorning"),
    repeat: REPEAT_OPTIONS.map((r) => ({ value: r as string, label: c(`repeat.${r}`) })),
    save: t("common.save", locale),
    cancel: t("common.cancel", locale),
    close: t("ui.close", locale),
    keepIt: t("confirm.keepIt", locale),
  };
}

export type CalendarWords = ReturnType<typeof calendarWords>;
