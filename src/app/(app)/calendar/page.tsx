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

export const dynamic = "force-dynamic";

/** A service line that is due by the meter and has no date to put on the grid. */
type HoursLine = { id: string; machine_id: string; task: string; status: string; next_due_reading: number | null };
type Machine = { id: string; name: string; meter_type: string; status: string };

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
 * shows the overdue work of the year before it, and the services due by the meter that have
 * no date at all.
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

  const [items, before, hoursRes, machinesRes, role] = await Promise.all([
    calendar(loaded.from, loaded.to),
    calendar(lookbackRange(today.slice(0, 7)).from, shiftDay(today, -1)),
    farmId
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
    farmId ? effectiveFarmRole(farmId, profile) : Promise.resolve(null),
  ]);
  mustAll([hoursRes, machinesRes], "calendar:by-meter");
  const late = before.filter((i) => i.state === "overdue");

  // What the function answers in codes or not at all: a task's row, a job card's and a request's status, a trip's hour.
  const all = [...items, ...late];
  const idsOf = (kind: CalendarItem["kind"]) => [...new Set(all.filter((i) => i.kind === kind).map((i) => i.item_id))];
  const lookup = async (table: string, columns: string, ids: string[]) =>
    ids.length ? readAll(() => supabase.from(table).select(columns).in("id", ids)) : { data: [], error: null };
  const [taskRes, jobRes, requestRes, tripRes, peopleRes, memberRes, tripsAllowed, maps] = await Promise.all([
    lookup("calendar_tasks", TASK_COLUMNS, idsOf("task")),
    lookup("job_cards", "id, status", idsOf("job_card")),
    lookup("work_requests", "id, status", idsOf("work_request")),
    lookup("trips", "id, status, planned_start", idsOf("trip")),
    farmId
      ? supabase.from("users").select("id, name, email, role, farm_id").eq("active", true).is("deleted_at", null).order("name")
      : Promise.resolve({ data: [], error: null }),
    farmId
      ? supabase.from("user_farm_memberships").select("user_id, role").eq("farm_id", farmId).eq("active", true).is("deleted_at", null)
      : Promise.resolve({ data: [], error: null }),
    farmId ? farmAllows(farmId, "trips", profile) : Promise.resolve(false),
    mapsAvailable(farmId, profile),
  ]);
  mustAll([taskRes, jobRes, requestRes, tripRes, peopleRes, memberRes], "calendar:details");

  // Tasks and reminders (open request 47): who may give one to someone else, and to whom.
  const manager = role === "owner" || role === "manager" || role === "rr_admin";
  const memberRole = new Map(((memberRes.data as { user_id: string; role: string }[] | null) ?? []).map((m) => [m.user_id, m.role]));
  const people = ((peopleRes.data as { id: string; name: string | null; email: string | null; role: string; farm_id: string | null }[] | null) ?? [])
    .filter((p) => ["owner", "manager", "mechanic", "operator"].includes(memberRole.get(p.id) ?? (p.farm_id === farmId ? p.role : "")))
    .map((p) => ({ id: p.id, name: p.name || p.email || t("calendar.someoneElse", locale) }));

  const byId = <R extends { id: string }>(rows: unknown) => new Map(((rows as R[] | null) ?? []).map((r) => [r.id, r]));
  const statusById = (rows: unknown) => new Map([...byId<{ id: string; status: string }>(rows)].map(([id, r]) => [id, r.status]));
  const extras: BoardExtras = {
    tasks: byId<CalendarTask>(taskRes.data),
    jobStatus: statusById(jobRes.data),
    requestStatus: statusById(requestRes.data),
    trips: byId<{ id: string; status: string; planned_start: string | null }>(tripRes.data),
  };
  const reader = {
    locale,
    me: profile.id,
    nameOf: (id: string) => people.find((p) => p.id === id)?.name ?? t("calendar.someoneElse", locale),
    today,
    to: loaded.to,
  };

  const machineRows = (machinesRes.data as Machine[] | null) ?? [];
  const machineById = new Map(machineRows.map((m) => [m.id, m]));
  const working = (m: Machine | undefined): m is Machine => !!m && m.status !== "retired" && m.status !== "sold";
  const byMeter: MeterEntry[] = ((hoursRes.data as HoursLine[] | null) ?? [])
    .filter((l) => working(machineById.get(l.machine_id)))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "overdue" ? -1 : 1))
    .map((l) => {
      const m = machineById.get(l.machine_id)!;
      return {
        id: l.id,
        title: l.task,
        line: [m.name, l.next_due_reading != null ? t("calendar.dueAtReading", locale).replace("{reading}", meterReading(l.next_due_reading, m.meter_type, locale)) : null]
          .filter(Boolean).join(" · "),
        href: withTab(`/machines/${l.machine_id}`, "servicing"),
        state: l.status === "overdue" ? "overdue" : "due_soon",
      };
    });

  // An empty month says when the next thing is.
  const upcoming = items.some((i) => i.on_date.startsWith(month))
    ? null
    : firstUpcoming(await calendar(lookaheadRange(month).from, lookaheadRange(month).to));

  // Where a job card or a trip for the chosen day starts, for who may make one.
  const addJob = manager || role === "mechanic" ? "/jobcards?new=1" : null;
  const addTrip = (role === "owner" || role === "manager") && tripsAllowed ? (maps ? "/map/trips?new=1" : "/trips?new=1") : null;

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
          entries={boardEntries(items, extras, reader)}
          late={boardEntries(late, extras, { ...reader, to: today }).filter((e) => !e.ahead)}
          byMeter={byMeter}
          next={upcoming ? { day: upcoming.on_date, title: calendarItemTitle(upcoming, locale) } : null}
          me={profile.id}
          people={people}
          vehicles={machineRows.filter(working).map((m) => ({ id: m.id, name: m.name }))}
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
