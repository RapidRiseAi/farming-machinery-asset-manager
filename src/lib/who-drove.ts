import type { SupabaseClient } from "@supabase/supabase-js";
import { shiftDay } from "@/lib/days";
import { localDay, todayLocal } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { must } from "@/lib/supabase/must";

/**
 * "Who was driving this vehicle on that day?" (AARTO, FR-13.1): asked when a fine arrives, weeks later, with a
 * deadline to name somebody. Until 29 Dec 2026 only the log of readings and fuel was asked, so a business whose
 * drivers press Start driving, or whose trips are planned here, was told nobody was known.
 *
 * Drives and trips first, with their times, because the notice has a time too; then whoever wrote down a reading or
 * fuel that day; then somebody who was out with it over that day; then the day before and the day after, named as
 * such (a vehicle logged out the evening before was usually the same person's).
 */
export type DriveRow = { driver_id: string | null; started_at: string | null; ended_at: string | null };
export type UsageRow = { driver_user_id: string | null; driver_name: string | null; occurred_on: string };
export type Drove = {
  userId: string | null;
  name: string | null;
  when: "drove" | "logged" | "out" | "before" | "after";
  /** The times of the drives on that day; an end that is missing had not come yet, or came on another day. */
  times: { from: string | null; to: string | null }[];
};
const ORDER: Drove["when"][] = ["drove", "logged", "out", "before", "after"];

/** Pure: the people, most likely first, each once. `today` is the day an unfinished drive runs up to. */
export function rankWhoDrove(day: string, drives: DriveRow[], usage: UsageRow[], today: string): Drove[] {
  const found = new Map<string, Drove>();
  const put = (person: { userId: string | null; name: string | null }, when: Drove["when"], time?: Drove["times"][number]) => {
    const key = person.userId ?? person.name?.trim().toLowerCase();
    if (!key) return;
    const known = found.get(key);
    if (!known || ORDER.indexOf(when) < ORDER.indexOf(known.when)) found.set(key, { ...person, when, times: time ? [time] : [] });
    else if (known.when === when && time) known.times.push(time);
  };
  const byStart = [...drives].sort((a, b) => (a.started_at ?? "").localeCompare(b.started_at ?? ""));
  for (const d of byStart) {
    if (!d.started_at) continue;
    const from = localDay(d.started_at), to = d.ended_at ? localDay(d.ended_at) : today;
    const person = { userId: d.driver_id, name: null };
    if (from === day || (d.ended_at && to === day)) {
      put(person, "drove", { from: from === day ? d.started_at : null, to: d.ended_at && to === day ? d.ended_at : null });
    } else if (from < day && to > day) put(person, "out");
    else if (!d.ended_at && from < day && to === day) put(person, "out");
    else if (to === shiftDay(day, -1)) put(person, "before");
    else if (from === shiftDay(day, 1)) put(person, "after");
  }
  for (const u of usage) {
    const when = u.occurred_on === day ? "logged" : u.occurred_on === shiftDay(day, -1) ? "before" : u.occurred_on === shiftDay(day, 1) ? "after" : null;
    if (when) put({ userId: u.driver_user_id, name: u.driver_name }, when);
  }
  return [...found.values()].sort((a, b) => ORDER.indexOf(a.when) - ORDER.indexOf(b.when));
}

/** The same, read with the asker's own session: row security decides which drives they may see. */
export async function whoDrove(supabase: SupabaseClient, machineId: string, day: string): Promise<Drove[]> {
  const from = `${shiftDay(day, -1)}T00:00:00+02:00`, until = `${shiftDay(day, 2)}T00:00:00+02:00`;
  const overlaps = `ended_at.is.null,ended_at.gte.${from}`;
  // Not soft: "nobody" is an answer somebody is nominated from.
  const [sessions, trips, usage] = await Promise.all([
    supabase.from("driving_sessions").select("driver_id, started_at, ended_at")
      .eq("machine_id", machineId).lt("started_at", until).or(overlaps).order("started_at", { ascending: false }).limit(100),
    // A trip that opened a drive is that drive; only one that could not open its own is counted here.
    supabase.from("trips").select("driver_id, started_at, ended_at")
      .eq("machine_id", machineId).is("deleted_at", null).is("driving_session_id", null).not("driver_id", "is", null)
      .lt("started_at", until).or(overlaps).order("started_at", { ascending: false }).limit(100),
    supabase.from("usage_logs").select("driver_user_id, driver_name, occurred_on")
      .eq("machine_id", machineId).is("deleted_at", null).gte("occurred_on", shiftDay(day, -1)).lte("occurred_on", shiftDay(day, 1))
      .order("created_at", { ascending: false }).limit(200),
  ]);
  return rankWhoDrove(
    day,
    [...((must(sessions, "who-drove:sessions") as DriveRow[] | null) ?? []), ...((must(trips, "who-drove:trips") as DriveRow[] | null) ?? [])],
    (must(usage, "who-drove:usage") as UsageRow[] | null) ?? [],
    todayLocal(),
  );
}

const clock = (at: string) =>
  new Date(at).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Johannesburg" });

/** "On a drive, 08:10 to 09:40", for a list of who had the vehicle. */
export function onDriveText(startedAt: string, endedAt: string | null, locale: Lang): string {
  return endedAt
    ? t("whoDrove.onDriveTimes", locale).replace("{from}", clock(startedAt)).replace("{to}", clock(endedAt))
    : t("whoDrove.onDriveNow", locale);
}

/** One line of who had a vehicle: a drive, or a reading or fuel somebody wrote down that day. */
export type HadIt = { key: string; day: string; name: string; how: string; reading: number | null };
/** The days one person had it until somebody else did: its first and last day, on how many of them, and the readings it began and ended with. */
type HadItStretch = { key: string; name: string; from: string; to: string; days: number; how: string; opened: number | null; closed: number | null };

/** Pure: neighbours in the list (newest first) that name the same person are one stretch. */
export function hadItStretches(rows: HadIt[]): HadItStretch[] {
  const person = (name: string) => name.trim().toLowerCase();
  const out: { stretch: HadItStretch; days: Set<string> }[] = [];
  for (const r of rows) {
    const last = out.at(-1);
    if (!last || person(last.stretch.name) !== person(r.name)) {
      out.push({ stretch: { key: r.key, name: r.name, from: r.day, to: r.day, days: 1, how: r.how, opened: r.reading, closed: r.reading }, days: new Set([r.day]) });
      continue;
    }
    last.days.add(r.day);
    last.stretch.from = r.day;
    last.stretch.days = last.days.size;
    if (r.reading != null) {
      last.stretch.opened = r.reading;
      last.stretch.closed ??= r.reading;
    }
  }
  return out.map((o) => o.stretch);
}

/**
 * The people found as lines of text, each name once: whoever typed "Thabo Khumalo" beside a reading that day is the
 * Thabo Khumalo whose drive is already in the list.
 */
export function droveLines(found: Drove[], nameOf: (d: Drove) => string, locale: Lang): string[] {
  const seen = new Set<string>();
  return found.flatMap((d) => {
    const name = nameOf(d), key = name.trim().toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [droveText(d, name, locale)];
  });
}

/** "Thabo Khumalo (drove it 08:10 to 09:40)": the person and how it is known, for a line of text. */
export function droveText(d: Drove, name: string, locale: Lang): string {
  const said = (() => {
    if (d.when === "logged") return "";
    if (d.when === "before") return t("fines.dayBefore", locale);
    if (d.when === "after") return t("fines.dayAfter", locale);
    if (d.when === "out") return t("whoDrove.out", locale);
    return d.times.slice(0, 3).map((x) =>
      t(x.from && x.to ? "whoDrove.fromTo" : x.from ? "whoDrove.from" : "whoDrove.until", locale)
        .replace("{from}", x.from ? clock(x.from) : "").replace("{to}", x.to ? clock(x.to) : "")).join(", ");
  })();
  return said ? `${name} (${said})` : name;
}
