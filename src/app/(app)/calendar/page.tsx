import { currentFarmId, effectiveFarmRole, farmAllows, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { meterReading, todayLocal } from "@/lib/format";
import { firstUpcoming, isDay, isMonth, lookaheadRange, lookbackRange, calendarItemTitle, windowRange, type CalendarItem } from "@/lib/calendar";
import { boardEntries, type BoardExtras } from "@/lib/calendar-board";
import { calendarWords } from "@/lib/calendar-words";
import { groupsToOffer, showGroup } from "@/lib/calendar-groups";
import { TASK_COLUMNS, type CalendarTask } from "@/lib/calendar-tasks";
import { shiftDay } from "@/lib/days";
import { errorMessage } from "@/lib/errors";
import { mapsAvailable } from "@/lib/features";
import { Card } from "@/components/ui/card";
import { Flash } from "@/components/ui/flash";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { withTab } from "@/components/ui/tabs-url";
import { CalendarBoard, type MeterEntry } from "@/components/calendar/calendar-board";
import { CalendarShow } from "@/components/calendar/calendar-show";
import { addPeopleOnRecord } from "@/lib/people";
import { dueByMeter } from "@/lib/calendar-counts";
import { SETTING_NUMBERS } from "@/lib/settings";
import { TRAILER_TYPES } from "@/lib/trips";
import { teamOf } from "@/lib/team";

export const dynamic = "force-dynamic";

/** A service line that is due, or due soon: by its date it is on the grid, by the meter it stands with today's work. */
type DueLine = { id: string; machine_id: string; task: string; status: string; next_due_reading: number | null; next_due_date: string | null };
type Machine = { id: string; name: string; type: string; profile: string; meter_type: string; status: string; current_reading: number | null };

const SAVED: Record<string, string> = {
  "task-done": "calendar.savedTaskDone",
  "task-removed": "calendar.savedTaskRemoved",
};

/**
 * What is due and what is booked, a month at a time, and a place to add to it.
 *
 * == The gap this closes ======================================================
 * Everything here already existed, one screen at a time. Services carry a next-due date,
 * job cards carry a date in, licences and driver documents carry expiry dates. What nobody
 * could see is the WEEK: that the annual service, the roadworthy and a PrDP all land in
 * the fortnight the wheat has to come off. That is the whole point of a calendar on a farm.
 *
 * == The page reads, the board shows (28 Dec 2026, open request 48) ===========
 * This page gathers the month asked for and the months either side, puts it into words and hands
 * it to `CalendarBoard`, which answers a tap on a day without asking the server again. `?d=` is a
 * day, `?m=` a whole month listed, neither is today.
 *
 * == Today carries what is late ===============================================
 * `farm_calendar` answers for one range, so a service that fell overdue in July vanished
 * in September and the page said "Overdue 0" beside a dashboard listing two. Today always
 * shows the overdue work of the year before it, and the services the meter makes due, which
 * no day on the grid says (`dueByMeter`).
 *
 * == No money on it ===========================================================
 * `farm_calendar` returns none. A job card's total is behind `app.can_view_farm_costs`,
 * and a calendar carrying amounts would be a second door onto it.
 */
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string; d?: string; show?: string; error?: string; saved?: string }>;
}) {
  const profile = await requireProfile();
  const locale = profile.lang;
  const sp = await searchParams;
  const farmId = await currentFarmId(profile);

  const today = todayLocal();
  // Validated before they are trusted: query parameters that reach a SQL date.
  const day = isDay(sp.d) ? sp.d : isMonth(sp.m) ? null : today;
  const month = day ? day.slice(0, 7) : (sp.m as string);
  const loaded = windowRange(month);

  const supabase = await createClient();
  const calendar = async (from: string, to: string) => {
    if (!farmId) return [] as CalendarItem[];
    // A failed call would show an empty month and nothing late.
    const data = must(await supabase.rpc("farm_calendar", { p_farm: farmId, p_from: from, p_to: to }), "calendar:range");
    return (data as CalendarItem[] | null) ?? [];
  };

  const [items, before, dueRes, machinesRes, role, farmRes] = await Promise.all([
    calendar(loaded.from, loaded.to),
    calendar(lookbackRange(today.slice(0, 7)).from, shiftDay(today, -1)),
    farmId
      ? readAll(() => supabase
          .from("service_plan_lines")
          .select("id, machine_id, task, status, next_due_reading, next_due_date")
          .eq("farm_id", farmId)
          .is("deleted_at", null)
          .in("status", ["overdue", "due_soon"]))
      : Promise.resolve({ data: [], error: null }),
    farmId
      ? supabase.from("machines").select("id, name, type, profile, meter_type, status, current_reading").eq("farm_id", farmId).is("deleted_at", null).order("name")
      : Promise.resolve({ data: [], error: null }),
    farmId ? effectiveFarmRole(farmId, profile) : Promise.resolve(null),
    farmId ? supabase.from("farms").select("settings").eq("id", farmId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  mustAll([dueRes, machinesRes, farmRes], "calendar:by-meter");
  const late = before.filter((i) => i.state === "overdue");

  // What the function answers in codes or not at all: a task's row, a job card's and a request's status, a trip's hour.
  const all = [...items, ...late];
  const idsOf = (kind: CalendarItem["kind"]) => [...new Set(all.filter((i) => i.kind === kind).map((i) => i.item_id))];
  const lookup = async (table: string, columns: string, ids: string[]) =>
    ids.length ? readAll(() => supabase.from(table).select(columns).in("id", ids)) : { data: [], error: null };
  const [taskRes, jobRes, requestRes, tripRes, peopleRes, tripsAllowed, maps] = await Promise.all([
    lookup("calendar_tasks", TASK_COLUMNS, idsOf("task")),
    lookup("job_cards", "id, status", idsOf("job_card")),
    lookup("work_requests", "id, status", idsOf("work_request")),
    lookup("trips", "id, status, planned_start", idsOf("trip")),
    teamOf(supabase, farmId),
    farmId ? farmAllows(farmId, "trips", profile) : Promise.resolve(false),
    mapsAvailable(farmId, profile),
  ]);
  mustAll([taskRes, jobRes, requestRes, tripRes, peopleRes], "calendar:details");

  // Tasks and reminders (open request 47): who may give one to someone else, and to whom.
  const manager = role === "owner" || role === "manager" || role === "rr_admin";
  const people = peopleRes.data.map((p) => ({ id: p.id, name: p.name || t("calendar.someoneElse", locale) }));

  const byId = <R extends { id: string }>(rows: unknown) => new Map(((rows as R[] | null) ?? []).map((r) => [r.id, r]));
  const statusById = (rows: unknown) => new Map([...byId<{ id: string; status: string }>(rows)].map(([id, r]) => [id, r.status]));
  const extras: BoardExtras = {
    tasks: byId<CalendarTask>(taskRes.data),
    jobStatus: statusById(jobRes.data),
    requestStatus: statusById(requestRes.data),
    trips: byId<{ id: string; status: string; planned_start: string | null }>(tripRes.data),
  };
  const personName = await addPeopleOnRecord(supabase, new Map(people.map((p) => [p.id, p.name])), [...extras.tasks.values()].flatMap((x) => [x.assigned_to, x.created_by]));
  const reader = {
    locale,
    me: profile.id,
    nameOf: (id: string) => personName.get(id) ?? t("calendar.someoneElse", locale),
    today,
    to: loaded.to,
  };

  const machineRows = (machinesRes.data as Machine[] | null) ?? [];
  const machineById = new Map(machineRows.map((m) => [m.id, m]));
  const working = (m: Machine | undefined): m is Machine => !!m && m.status !== "retired" && m.status !== "sold";
  const soonDays = Number((farmRes.data?.settings as Record<string, unknown> | null)?.due_soon_days ?? SETTING_NUMBERS.due_soon_days);
  const byMeter: MeterEntry[] = ((dueRes.data as DueLine[] | null) ?? [])
    .filter((l) => working(machineById.get(l.machine_id)) && dueByMeter(l, today, soonDays))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "overdue" ? -1 : 1))
    .map((l) => {
      const m = machineById.get(l.machine_id)!;
      const at = (key: string, reading: number | null) => (reading == null ? null : t(key, locale).replace("{reading}", () => meterReading(reading, m.meter_type, locale)));
      return {
        id: l.id,
        title: l.task,
        line: [m.name, at("calendar.dueAtReading", l.next_due_reading), l.next_due_reading != null ? at("calendar.nowAtReading", m.current_reading) : null].filter(Boolean).join(" · "),
        href: withTab(`/machines/${l.machine_id}`, "servicing"),
        state: l.status === "overdue" ? "overdue" : "due_soon",
      };
    });

  // Late by its meter, it stands with today's work once, and not again as "overdue" on a date in August.
  const lateByMeter = new Set(byMeter.filter((l) => l.state === "overdue").map((l) => l.id));
  const dated = items.filter((i) => i.kind !== "service_due" || !lateByMeter.has(i.item_id));

  // An empty month says when the next thing is.
  const upcoming = dated.some((i) => i.on_date.startsWith(month))
    ? null
    : firstUpcoming(await calendar(lookaheadRange(month).from, lookaheadRange(month).to));

  // Where a job card or a trip for the chosen day starts, for who may make one and once there is a vehicle for it.
  const inUse = machineRows.filter(working);
  const addJob = inUse.length > 0 && (manager || role === "mechanic") ? "/jobcards?new=1" : null;
  const goesOut = inUse.some((m) => m.profile !== "equipment" && !TRAILER_TYPES.includes(m.type));
  const addTrip = goesOut && (role === "owner" || role === "manager") && tripsAllowed ? (maps ? "/map/trips?new=1" : "/trips?new=1") : null;

  const words = calendarWords(locale);
  const offered = groupsToOffer(all.map((i) => i.kind), showGroup(sp.show));

  return (
    <PageContainer size="wide" className="gap-4 sm:gap-6">
      <PageHeader title={t("calendar.title", locale)} lead={t("calendar.lead", locale)} infoKey="calendar" locale={locale}
        menu={offered.length > 0 ? <CalendarShow label={words.show} everything={words.showEverything} groups={offered.map((key) => ({ key, label: words.showGroups[key] }))} /> : undefined} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t(SAVED[sp.saved] ?? "calendar.savedTask", locale) : undefined} />
      {farmId && role ? (
        <CalendarBoard
          words={words}
          today={today}
          month={month}
          day={day}
          landed={sp.saved || sp.error ? new Date().toISOString() : null}
          loaded={loaded}
          entries={boardEntries(dated, extras, reader)}
          late={boardEntries(late, extras, { ...reader, to: today }).filter((e) => !e.ahead)}
          byMeter={byMeter}
          next={upcoming ? { day: upcoming.on_date, title: calendarItemTitle(upcoming, locale) } : null}
          me={profile.id}
          people={people}
          vehicles={inUse.map((m) => ({ id: m.id, name: m.name }))}
          manager={manager}
          addJob={addJob}
          addTrip={addTrip}
        />
      ) : (
        <Card><p className="text-sm text-ink-muted">{t("calendar.emptyBody", locale)}</p></Card>
      )}
    </PageContainer>
  );
}
