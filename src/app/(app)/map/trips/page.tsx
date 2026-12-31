import Link from "next/link";

import { currentFarmId, effectiveFarmRole, farmAllows, requireProfile } from "@/lib/auth";
import { num, shortDate } from "@/lib/format";
import { newOn } from "@/lib/days";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { TRAILER_TYPES, TRIP_STATUS_TONE, tripDistance } from "@/lib/trips";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { ChevronRightIcon, RouteIcon } from "@/components/ui/icons";
import { segmentClass, segmentCountClass, segmentedBarClass } from "@/components/ui/segmented";
import { RouteLine } from "@/components/trips/route-line";
import { NewTripDialog } from "@/components/trips/new-trip-dialog";
import { SheetHeader, hubRowClass } from "@/components/map/hub-ui";
import { SheetAt } from "@/components/map/map-stage";
import { tripVehicles } from "@/lib/trip-vehicles";
import { addPeopleOnRecord } from "@/lib/people";
import { keepWords } from "@/components/ui/keep-words";

/**
 * Trips, a panel of the map (27 Dec 2026, open request 45: "easy to ... see a route, start a route").
 * What is to drive and what was driven, as cards that read A to B; a tap opens the trip in its own
 * panel with its route on the map and Start, Directions. The office makes a New trip here, or plans
 * one on the map (Plan a route, Save as a trip). The full Trips page keeps the table and the reports.
 */
export const dynamic = "force-dynamic";

type Row = {
  id: string;
  number: number;
  status: string;
  machine_id: string;
  driver_id: string | null;
  origin: string | null;
  destination: string | null;
  planned_start: string | null;
  started_at: string | null;
  ended_at: string | null;
  opening_reading: number | null;
  closing_reading: number | null;
  created_at: string;
};

export default async function MapTripsPage({ searchParams }: { searchParams: Promise<{ show?: string; new?: string; on?: string }> }) {
  const sp = await searchParams;
  const profile = await requireProfile();
  const locale = profile.lang;
  const farmId = (await currentFarmId(profile)) ?? "";
  const role = farmId ? await effectiveFarmRole(farmId, profile) : null;
  const canPlan = (role === "owner" || role === "manager") && (await farmAllows(farmId, "trips", profile));

  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("trips")
      .select("id, number, status, machine_id, driver_id, origin, destination, planned_start, started_at, ended_at, opening_reading, closing_reading, created_at")
      .eq("farm_id", farmId).is("deleted_at", null).order("created_at", { ascending: false }).limit(100),
    supabase.from("machines").select("id, name, type, profile, meter_type").eq("farm_id", farmId).is("deleted_at", null).neq("status", "retired").order("name").limit(2000),
    supabase.rpc("driving_people", { p_farm: farmId }),
  ]);
  mustAll(results, "map:trips");
  const [{ data: tripData }, { data: machineData }, { data: peopleData }] = results;
  const trips = (tripData ?? []) as Row[];
  const machines = (machineData ?? []) as { id: string; name: string; type: string; profile: string; meter_type: string | null }[];
  const people = (peopleData ?? []) as { id: string; name: string }[];
  const vehicleName = new Map(machines.map((m) => [m.id, m.name]));
  // Hours on an hour clock are not kilometres.
  const hourClock = new Set(machines.filter((m) => m.meter_type === "hours").map((m) => m.id));
  // A driver's trip on a vehicle that is not assigned to them, or an old trip of a retired one.
  for (const v of (await tripVehicles(farmId, trips.filter((x) => !vehicleName.has(x.machine_id)).map((x) => ({ machine_id: x.machine_id })))).values()) {
    vehicleName.set(v.id, v.name);
    if (v.meter_type === "hours") hourClock.add(v.id);
  }
  const personName = await addPeopleOnRecord(supabase, new Map(people.map((p) => [p.id, p.name])), trips.map((x) => x.driver_id));
  /** Who drives it; a driver's own list does not say their name on every row. */
  const driverOf = (x: Row) => (!x.driver_id ? t("trips.noDriver", locale) : x.driver_id === profile.id && role === "operator" ? null : personName.get(x.driver_id));

  // Still to drive (under way first, then the next to start) and done (finished or called off).
  const open = trips
    .filter((x) => x.status === "underway" || x.status === "planned")
    .sort((a, b) => (a.status === b.status ? (a.planned_start ?? a.created_at).localeCompare(b.planned_start ?? b.created_at) : a.status === "underway" ? -1 : 1));
  const done = trips.filter((x) => x.status !== "underway" && x.status !== "planned");
  const show = sp.show === "done" || (sp.show !== "open" && open.length === 0 && done.length > 0) ? "done" : "open";
  const rows = show === "done" ? done : open;

  // The planned distance, where the trip has a route, for the cards still to drive.
  const routeIds = open.map((x) => x.id);
  const routeRes = routeIds.length
    ? await supabase.from("trip_routes").select("trip_id, distance_m").in("trip_id", routeIds)
    : { data: [], error: null };
  mustAll([routeRes], "map:trips-routes");
  const plannedKm = new Map(((routeRes.data ?? []) as { trip_id: string; distance_m: number }[]).map((r) => [r.trip_id, r.distance_m / 1000]));
  const routeLabels = { from: t("trips.from", locale), to: t("trips.to", locale) };

  const newTrip = canPlan ? (
    <NewTripDialog
      locale={locale}
      size="sm"
      back="map"
      day={newOn(sp)}
      vehicles={machines.filter((m) => !TRAILER_TYPES.includes(m.type) && m.profile !== "equipment")}
      trailers={machines.filter((m) => TRAILER_TYPES.includes(m.type))}
      people={people}
    />
  ) : null;

  return (
    <>
      <SheetAt size="half" />
      <SheetHeader title={t("nav.trips", locale)} back={{ href: "/map", label: t("road.back", locale) }} aside={newTrip} />
      <div className="flex flex-col gap-3">
        <nav aria-label={t("nav.trips", locale)} className={segmentedBarClass()}>
          {(["open", "done"] as const).map((key) => (
            <Link
              key={key}
              href={key === "open" ? "/map/trips?show=open" : "/map/trips?show=done"}
              replace
              aria-current={show === key ? "page" : undefined}
              className={segmentClass(show === key)}
            >
              {t(key === "open" ? "trips.tabOpen" : "trips.tabDone", locale)}
              <span className={segmentCountClass(show === key)}>{num((key === "open" ? open : done).length)}</span>
            </Link>
          ))}
        </nav>

        {rows.length === 0 ? (
          <div className="flex flex-col gap-3 rounded-2xl bg-surface-sunken p-4">
            <p className="text-sm text-ink-muted">{t(show === "done" ? "trips.noneDone" : canPlan ? "road.noTripsPlan" : "trips.noneOpen", locale)}</p>
            {show === "open" && canPlan ? (
              <Link href="/routes" className={buttonVariants({ variant: "secondary", fullWidth: true })}>
                <RouteIcon aria-hidden /> {t("nav.planRoute", locale)}
              </Link>
            ) : null}
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((x) => {
              // The planned road is kilometres; what the clock counted is in the vehicle's own unit.
              const planned = plannedKm.get(x.id);
              const n = planned ?? tripDistance(x);
              const far = n == null ? null : `${num(Math.round(n * 10) / 10)} ${t(planned == null && hourClock.has(x.machine_id) ? "machine.hrs" : "machine.kmShort", locale)}`;
              const when = x.started_at ?? x.planned_start ?? x.created_at;
              return (
                <li key={x.id}>
                  <Link href={`/map/trips/${x.id}`} className={cn(hubRowClass, "items-start")}>
                    <span className="flex min-w-0 flex-1 flex-col gap-2">
                      <span className="flex items-start justify-between gap-2">
                        <span className="min-w-0 break-words font-semibold text-ink">
                          {t("trips.titleOne", locale).replace("{n}", String(x.number))} · {vehicleName.get(x.machine_id) ?? "-"}
                        </span>
                        <Badge tone={TRIP_STATUS_TONE[x.status] ?? "neutral"} className="shrink-0">{t(`trips.statusName.${x.status}`, locale)}</Badge>
                      </span>
                      <RouteLine from={x.origin} to={x.destination} labels={routeLabels} />
                      <span className="block text-xs text-ink-muted">
                        {keepWords([shortDate(when, locale), driverOf(x), far].filter(Boolean).join(" · "))}
                      </span>
                    </span>
                    <ChevronRightIcon aria-hidden className="mt-1 shrink-0 text-sand-400" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {canPlan ? (
          <Link href="/trips" className={buttonVariants({ variant: "ghost", fullWidth: true })}>
            {t("road.allTrips", locale)} <ChevronRightIcon aria-hidden />
          </Link>
        ) : null}
      </div>
    </>
  );
}
