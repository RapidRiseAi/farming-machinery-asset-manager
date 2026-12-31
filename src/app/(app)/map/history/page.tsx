import Link from "next/link";

import { currentFarmId, effectiveFarmRole, requireProfile } from "@/lib/auth";
import { num, minutesText } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { drivingDistance } from "@/lib/manual-driving";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { buttonVariants } from "@/components/ui/button";
import { ChevronRightIcon } from "@/components/ui/icons";
import { DayHeading, SheetHeader, hubRowClass } from "@/components/map/hub-ui";
import { SheetAt } from "@/components/map/map-stage";
import { addPeopleOnRecord } from "@/lib/people";
import { addVehiclesOnRecord } from "@/lib/trip-vehicles";
import { dateTag } from "@/lib/days";
import { keepWords } from "@/components/ui/keep-words";

/**
 * History, a panel of the map (27 Dec 2026, open request 45: "route histories"): the drives that have
 * ended, newest first, by day, each with the distance its route recorded (or the odometer, when no
 * route was recorded) and how long it took. A tap opens the drive with its route on the map. A driver
 * sees their own; the office sees everyone's (row security decides).
 */
export const dynamic = "force-dynamic";

const PAGE = 30;

type Session = { id: string; machine_id: string; driver_id: string; started_at: string; ended_at: string; start_km: number | null; end_km: number | null };
type Route = { session_id: string; km: number | string; first_at: string | null; last_at: string | null };
type Named = { id: string; name: string };

const sastDay = (value: string) => new Date(value).toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
const clock = (value: string, locale: Lang) =>
  new Intl.DateTimeFormat(dateTag(locale), { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" }).format(new Date(value));
const dayName = (value: string, locale: Lang) =>
  new Intl.DateTimeFormat(dateTag(locale), { weekday: "short", day: "numeric", month: "short", timeZone: "Africa/Johannesburg" }).format(new Date(value));

export default async function MapHistoryPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const profile = await requireProfile();
  const locale = profile.lang;
  const farmId = (await currentFarmId(profile)) ?? "";
  const role = farmId ? await effectiveFarmRole(farmId, profile) : null;
  const manager = role === "owner" || role === "manager";
  const page = Math.max(0, Math.min(1000, Number.parseInt(sp.page ?? "0", 10) || 0));
  const supabase = await createClient();

  const results = await Promise.all([
    supabase.from("driving_sessions").select("id, machine_id, driver_id, started_at, ended_at, start_km, end_km").eq("farm_id", farmId)
      .not("ended_at", "is", null).order("started_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1),
    supabase.rpc("driving_vehicles", { p_farm: farmId }),
    supabase.rpc("driving_people", { p_farm: farmId }),
  ]);
  mustAll(results, "map:history");
  const [{ data: sessionData }, { data: vehicleData }, { data: peopleData }] = results;
  const drives = (sessionData ?? []) as Session[];
  const ids = drives.map((d) => d.id);
  const more = await Promise.all([
    ids.length ? supabase.rpc("driving_session_routes", { p_sessions: ids }) : Promise.resolve({ data: [], error: null }),
    ids.length ? supabase.from("trips").select("number, driving_session_id").in("driving_session_id", ids) : Promise.resolve({ data: [], error: null }),
  ]);
  mustAll(more, "map:history-routes");
  const routeOf = new Map(((more[0].data ?? []) as Route[]).map((r) => [r.session_id, r]));
  const tripOf = new Map(((more[1].data ?? []) as { number: number; driving_session_id: string }[]).map((r) => [r.driving_session_id, r.number]));
  // A vehicle sold since, or a driver who has left, still has its name on the drive.
  const vehicle = await addVehiclesOnRecord(farmId, new Map(((vehicleData ?? []) as Named[]).map((v) => [v.id, v.name])), drives.map((d) => d.machine_id));
  const person = await addPeopleOnRecord(supabase, new Map(((peopleData ?? []) as Named[]).map((p) => [p.id, p.name])), drives.map((d) => d.driver_id));

  const today = sastDay(new Date().toISOString());
  const yesterday = sastDay(new Date(Date.now() - 86_400_000).toISOString());
  const days: { key: string; title: string; drives: Session[] }[] = [];
  for (const d of drives) {
    const key = sastDay(d.started_at);
    let day = days.find((x) => x.key === key);
    if (!day) {
      day = { key, title: key === today ? t("road.today", locale) : key === yesterday ? t("road.yesterday", locale) : dayName(d.started_at, locale), drives: [] };
      days.push(day);
    }
    day.drives.push(d);
  }

  const kmOf = (d: Session): string | null => {
    const recorded = Number(routeOf.get(d.id)?.km ?? 0);
    if (recorded > 0) return `${num(Math.round(recorded * 10) / 10)} km`;
    const typed = drivingDistance(d.start_km, d.end_km);
    return typed != null ? `${num(typed)} km` : null;
  };
  const tookOf = (d: Session): string | null => {
    const r = routeOf.get(d.id);
    const minutes = Math.round((Date.parse(r?.last_at ?? d.ended_at) - Date.parse(r?.first_at ?? d.started_at)) / 60_000);
    return minutes >= 0 ? minutesText(minutes, locale) : null;
  };

  return (
    <>
      <SheetAt size="half" />
      <SheetHeader title={t("road.history", locale)} back={{ href: "/map", label: t("road.back", locale) }} />
      <div className="flex flex-col gap-2">
        {drives.length === 0 ? (
          <p className="rounded-2xl bg-surface-sunken p-4 text-sm text-ink-muted">{t(page > 0 ? "road.noOlderDrives" : "road.noDrivesHint", locale)}</p>
        ) : (
          days.map((day) => (
            <section key={day.key} className="flex flex-col gap-2">
              <DayHeading>{day.title}</DayHeading>
              <ul className="flex flex-col gap-2">
                {day.drives.map((d) => {
                  const km = kmOf(d);
                  const took = tookOf(d);
                  const trip = tripOf.get(d.id);
                  return (
                    <li key={d.id}>
                      <Link href={`/map/drives/${d.id}`} className={hubRowClass}>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-semibold leading-snug text-ink">{vehicle.get(d.machine_id) ?? "-"}</span>
                          <span className="mt-0.5 line-clamp-2 text-sm text-ink-muted">
                            {keepWords([person.get(d.driver_id), t("road.timeRange", locale).replace("{from}", clock(d.started_at, locale)).replace("{to}", clock(d.ended_at, locale)), trip ? t("drive.tripNo", locale).replace("{n}", String(trip)) : null].filter(Boolean).join(" · "))}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block font-semibold tabular-nums text-ink">{km ?? took}</span>
                          {km && took ? <span className="block text-xs text-ink-muted">{took}</span> : null}
                        </span>
                        <ChevronRightIcon aria-hidden className="shrink-0 text-sand-400" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
        {page > 0 || drives.length === PAGE ? (
          <div className="grid grid-cols-2 gap-2 pt-1">
            {page > 0 ? (
              <Link href={page === 1 ? "/map/history" : `/map/history?page=${page - 1}`} className={buttonVariants({ variant: "secondary", fullWidth: true })}>{t("road.newer", locale)}</Link>
            ) : <span />}
            {drives.length === PAGE ? (
              <Link href={`/map/history?page=${page + 1}`} className={buttonVariants({ variant: "secondary", fullWidth: true })}>{t("road.older", locale)}</Link>
            ) : null}
          </div>
        ) : null}
        {manager ? (
          <Link href="/driver/activity" className={buttonVariants({ variant: "ghost", fullWidth: true })}>
            {t("nav.driverActivity", locale)} <ChevronRightIcon aria-hidden />
          </Link>
        ) : null}
      </div>
    </>
  );
}
