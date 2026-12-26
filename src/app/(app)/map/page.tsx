import Link from "next/link";
import { notFound } from "next/navigation";

import { currentFarmId, effectiveFarmRole, requireProfile } from "@/lib/auth";
import { mapsAvailable } from "@/lib/features";
import { dateTime, num, relativeDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { lastSeen, positionFreshness, routeSegments, segmentsKm, type TrackedPoint } from "@/lib/map-data";
import { POSITION_RECENT_MS } from "@/lib/limits";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { MapHub, type HubGroup, type HubLine, type HubPin } from "@/components/map/map-hub";
import { DriveHub } from "@/components/driving/drive-hub";
import type { LngLat } from "@/lib/routing/geometry";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

/**
 * The map: everything map-related in one place (rebuilt 26 Dec 2026, the founder: "the map page
 * should also have the ability to see the drivers' current locations, routes etc, and a plan button
 * to plan the routes; anything map related they'll try and go to the map").
 *
 *   - Your driving (DriveHub): the drive you are on, or the trip waiting for you, with Start and
 *     Directions; or Start a drive.
 *   - The live map (MapHub): every vehicle where it was last heard from, named, with who drives it;
 *     today's trips as planned (dashed) and as driven (solid); problems with a place.
 *   - Under it: driving now, the trips, where everything is, each a tap from the map.
 *   - Plan a route and New trip for the owner and managers.
 *
 * `?trip=` and `?session=` open one trip's or one drive's route, as their own pages link here.
 * Reads go through the person's own client, so row security decides: an owner or a manager sees the
 * fleet, a driver what is theirs.
 */
export const dynamic = "force-dynamic";

type Position = { machine_id: string; lat: number; lng: number; recorded_at: string; session_id: string | null };
type Fault = { id: string; description: string | null; lat: number; lng: number; created_at: string; machine_id: string };
type Machine = { id: string; name: string };
type Session = { id: string; machine_id: string; driver_id: string; started_at: string; ended_at: string | null; destination: string | null };
type Stop = { id: string; session_id: string; lat: number | null; lng: number | null; location: string | null; occurred_at: string; kind: string };
type TripRow = {
  id: string; number: number; machine_id: string; driver_id: string | null; status: string; destination: string | null;
  started_at: string | null; ended_at: string | null; driving_session_id: string | null;
};
type PlannedRoute = { trip_id: string; waypoints: { lat: number; lng: number; label?: string }[]; geometry: LngLat[]; distance_m: number };
type Person = { id: string; name: string };

const clock = (value: string, locale: Lang) =>
  new Intl.DateTimeFormat(locale.startsWith("af") ? "af-ZA" : "en-ZA", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" })
    .format(new Date(value));

export default async function MapPage({ searchParams }: { searchParams: Promise<{ session?: string; trip?: string }> }) {
  const profile = await requireProfile();
  const farmId = await currentFarmId(profile);
  if (!(await mapsAvailable(farmId, profile))) notFound();
  const sp = await searchParams;
  const locale = profile.lang;
  const chosen = isUuid(sp.session) ? sp.session : null;
  const chosenTrip = isUuid(sp.trip) ? sp.trip : null;
  const farmRole = farmId ? await effectiveFarmRole(farmId, profile) : null;
  const manager = farmRole === "owner" || farmRole === "manager";

  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const farm = farmId ?? "";
  const results = await Promise.all([
    supabase.from("asset_positions").select("machine_id, lat, lng, recorded_at, session_id").eq("farm_id", farm)
      .gte("recorded_at", since).order("recorded_at", { ascending: false }).limit(2000),
    supabase.from("faults").select("id, description, lat, lng, created_at, machine_id").eq("farm_id", farm)
      .not("lat", "is", null).is("deleted_at", null).neq("status", "resolved").order("created_at", { ascending: false }).limit(100),
    supabase.from("machines").select("id, name").eq("farm_id", farm).is("deleted_at", null).limit(2000),
    supabase.from("driving_sessions").select("id, machine_id, driver_id, started_at, ended_at, destination").eq("farm_id", farm)
      .order("started_at", { ascending: false }).limit(30),
    supabase.from("driving_events").select("id, session_id, lat, lng, location, occurred_at, kind").eq("farm_id", farm)
      .not("lat", "is", null).gte("occurred_at", since).order("occurred_at", { ascending: false }).limit(500),
    supabase.from("trips").select("id, number, machine_id, driver_id, status, destination, started_at, ended_at, driving_session_id")
      .eq("farm_id", farm).is("deleted_at", null).in("status", ["planned", "underway", "completed"])
      .order("created_at", { ascending: false }).limit(20),
  ]);
  mustAll(results, "map:page");
  const [{ data: positionData }, { data: faultData }, { data: machineData }, { data: sessionData }, { data: stopData }, { data: tripData }] = results;
  const people = farm ? await supabase.rpc("driving_people", { p_farm: farm }) : { data: [], error: null };
  mustAll([people], "map:people");
  const personName = new Map(((people.data ?? []) as Person[]).map((p) => [p.id, p.name]));

  const trips = (tripData ?? []) as TripRow[];
  const positions = (positionData ?? []) as Position[];
  const faults = (faultData ?? []) as Fault[];
  const sessions = (sessionData ?? []) as Session[];
  const stops = (stopData ?? []) as Stop[];
  const nameOf = new Map(((machineData ?? []) as Machine[]).map((m) => [m.id, m.name]));
  const machineOfSession = new Map(sessions.map((s) => [s.id, s.machine_id]));
  const running = sessions.filter((s) => !s.ended_at);
  const driverOfMachine = new Map(running.map((s) => [s.machine_id, s.driver_id]));

  // One trip opened from its own page: the route planned and the route driven.
  let trip = chosenTrip ? (trips.find((tr) => tr.id === chosenTrip) ?? null) : null;
  if (chosenTrip && !trip) {
    const older = await supabase.from("trips").select("id, number, machine_id, driver_id, status, destination, started_at, ended_at, driving_session_id")
      .eq("id", chosenTrip).eq("farm_id", farm).is("deleted_at", null).maybeSingle();
    mustAll([older], "map:trip-row");
    trip = (older.data as TripRow | null) ?? null;
  }
  // The trips still to drive and being driven: their planned routes go on the map.
  const activeTrips = trips.filter((tr) => tr.status === "planned" || tr.status === "underway");
  const routeIds = [...new Set([...activeTrips.map((tr) => tr.id), ...(trip ? [trip.id] : [])])];
  const routeRes = routeIds.length
    ? await supabase.from("trip_routes").select("trip_id, waypoints, geometry, distance_m").in("trip_id", routeIds)
    : { data: [], error: null };
  mustAll([routeRes], "map:routes");
  const plannedOf = new Map(((routeRes.data ?? []) as PlannedRoute[]).map((r) => [r.trip_id, r]));

  let tripDriven: LngLat[][] = [];
  if (trip?.started_at) {
    const trail = await supabase.from("asset_positions").select("lat, lng, recorded_at").eq("machine_id", trip.machine_id)
      .gte("recorded_at", trip.started_at).lte("recorded_at", trip.ended_at ?? new Date().toISOString()).order("recorded_at").limit(5000);
    mustAll([trail], "map:trip");
    tripDriven = routeSegments(((trail.data ?? []) as { lat: number; lng: number; recorded_at: string }[]).map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at })));
  }

  // A stop a driver saved counts as a sighting too, so this is useful before any trail exists.
  const sightings: TrackedPoint[] = [
    ...positions.map((p) => ({ machineId: p.machine_id, lat: p.lat, lng: p.lng, at: p.recorded_at })),
    ...stops.flatMap((s) => {
      const machineId = machineOfSession.get(s.session_id);
      return machineId && s.lat != null && s.lng != null ? [{ machineId, lat: s.lat, lng: s.lng, at: s.occurred_at }] : [];
    }),
  ];
  const seen = lastSeen(sightings);
  const seenOf = new Map(seen.map((p) => [p.machineId, p]));
  // Never "live" in words: a phone stops sending when its screen locks. Each vehicle's newest point
  // says how old it is (POSITION_RECENT_MS).
  const now = new Date();
  const ago = (at: string) => {
    const { recent, ageMs } = positionFreshness(at, now, POSITION_RECENT_MS);
    const minutes = Math.floor(ageMs / 60_000);
    const when = minutes < 1
      ? t("map.justNow", locale)
      : minutes < 60
        ? t("map.minutesAgo", locale).replace("{n}", String(minutes))
        : minutes < 24 * 60
          ? t("map.hoursAgo", locale).replace("{n}", String(Math.floor(minutes / 60)))
          : relativeDate(at, locale);
    return { recent, text: t(recent ? "map.reportedAgo" : "map.lastKnownAgo", locale).replace("{when}", when) };
  };
  const tripTitle = (tr: TripRow) => t("trips.titleOne", locale).replace("{n}", String(tr.number));

  // == What goes on the map =========================================================================
  let pins: HubPin[];
  let lines: HubLine[];
  let focus: string | null = null;
  if (trip) {
    const planned = plannedOf.get(trip.id);
    const vehicle = seenOf.get(trip.machine_id);
    pins = [
      ...(planned?.waypoints ?? []).map((w, i) => ({
        id: `stop-${i}`, lat: w.lat, lng: w.lng, label: w.label || String.fromCharCode(65 + i), detail: t("map.stop", locale), tone: "stop" as const,
      })),
      ...(vehicle ? [{ id: trip.machine_id, lat: vehicle.lat, lng: vehicle.lng, label: nameOf.get(trip.machine_id) ?? "", detail: ago(vehicle.at).text, tone: (ago(vehicle.at).recent ? "live" : "old") as HubPin["tone"] }] : []),
    ];
    lines = [
      ...(planned ? [{ id: "planned", kind: "planned" as const, coords: planned.geometry }] : []),
      ...tripDriven.map((coords, i) => ({ id: `driven-${i}`, kind: "driven" as const, coords })),
    ];
  } else if (chosen) {
    pins = stops.filter((s) => s.session_id === chosen && s.lat != null && s.lng != null).map((s) => ({
      id: s.id, lat: s.lat as number, lng: s.lng as number, label: s.location ?? t("map.stop", locale), detail: dateTime(s.occurred_at, locale), tone: "stop" as const,
    }));
    lines = routeSegments(positions.filter((p) => p.session_id === chosen).map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at })))
      .map((coords, i) => ({ id: `route-${i}`, kind: "driven" as const, coords }));
  } else {
    pins = [
      ...seen.map((p) => {
        const fresh = ago(p.at);
        const driver = driverOfMachine.get(p.machineId);
        return {
          id: p.machineId, lat: p.lat, lng: p.lng, label: nameOf.get(p.machineId) ?? "",
          detail: [driver ? personName.get(driver) : null, fresh.text].filter(Boolean).join(" · "),
          tone: (fresh.recent ? (driver ? "live" : "seen") : "old") as HubPin["tone"],
          href: `/machines/${p.machineId}`,
        };
      }),
      ...faults.map((f) => ({
        id: `fault-${f.id}`, lat: f.lat, lng: f.lng, label: f.description || t("map.fault", locale),
        detail: `${nameOf.get(f.machine_id) ?? ""} · ${dateTime(f.created_at, locale)}`, tone: "fault" as const, href: `/faults/${f.id}`,
      })),
    ];
    // Trips still to drive show where they will go; drives under way show where they went today.
    lines = [
      ...activeTrips.flatMap((tr) => {
        const planned = plannedOf.get(tr.id);
        return planned ? [{ id: `planned-${tr.id}`, kind: "planned" as const, coords: planned.geometry }] : [];
      }),
      ...running.flatMap((s) =>
        routeSegments(positions.filter((p) => p.session_id === s.id).map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at })))
          .map((coords, i) => ({ id: `driving-${s.id}-${i}`, kind: "driven" as const, coords }))),
    ];
  }
  if (trip) focus = seenOf.has(trip.machine_id) ? trip.machine_id : null;

  // == The same things as lists =====================================================================
  const groups: HubGroup[] = trip || chosen ? [] : [
    {
      key: "driving",
      title: t("map.hubDrivingNow", locale),
      empty: t("map.hubDrivingNowEmpty", locale),
      items: running.map((s) => {
        const heard = seenOf.get(s.machine_id);
        const fresh = heard ? ago(heard.at) : null;
        return {
          id: s.id,
          title: nameOf.get(s.machine_id) ?? "",
          detail: [personName.get(s.driver_id), t("driveHub.since", locale).replace("{time}", clock(s.started_at, locale)),
            s.destination ? t("driveHub.to", locale).replace("{place}", s.destination) : null, fresh?.text].filter(Boolean).join(" · "),
          badge: fresh?.recent ? { text: t("map.hubLiveBadge", locale), tone: "ok" as const } : { text: t("map.hubQuietBadge", locale), tone: "warn" as const },
          pinId: heard ? s.machine_id : undefined,
          href: `/driver/activity/${s.id}`,
        };
      }),
    },
    {
      key: "trips",
      title: t("map.hubTrips", locale),
      empty: t("map.hubTripsEmpty", locale),
      items: trips.filter((tr) => tr.status !== "completed" || (tr.ended_at && now.getTime() - Date.parse(tr.ended_at) < 86_400_000)).map((tr) => {
        const planned = plannedOf.get(tr.id);
        return {
          id: tr.id,
          title: `${tripTitle(tr)} · ${nameOf.get(tr.machine_id) ?? ""}`,
          detail: [tr.destination ? t("driveHub.to", locale).replace("{place}", tr.destination) : null,
            tr.driver_id ? personName.get(tr.driver_id) : t("map.hubNoDriver", locale),
            planned ? `${num(planned.distance_m / 1000)} km` : null].filter(Boolean).join(" · "),
          badge: { text: t(`trips.statusName.${tr.status}`, locale), tone: (tr.status === "underway" ? "ok" : "muted") as "ok" | "muted" },
          pinId: seenOf.has(tr.machine_id) ? tr.machine_id : undefined,
          href: planned ? `/map?trip=${tr.id}` : `/trips/${tr.id}`,
        };
      }),
    },
    {
      key: "where",
      title: t("map.hubWhere", locale),
      empty: t("map.hubWhereEmpty", locale),
      items: [...seen].sort((a, b) => b.at.localeCompare(a.at)).map((p) => {
        const fresh = ago(p.at);
        const driver = driverOfMachine.get(p.machineId);
        return {
          id: `where-${p.machineId}`,
          title: nameOf.get(p.machineId) ?? "",
          detail: [driver ? personName.get(driver) : null, fresh.text].filter(Boolean).join(" · "),
          badge: fresh.recent ? { text: t("map.hubLiveBadge", locale), tone: "ok" as const } : { text: t("map.hubQuietBadge", locale), tone: "muted" as const },
          pinId: p.machineId,
          href: `/machines/${p.machineId}`,
        };
      }),
    },
  ];

  const planned = trip ? plannedOf.get(trip.id) : undefined;
  const chosenKm = chosen && !trip ? segmentsKm(lines.map((l) => l.coords)) : 0;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("map.title", locale)}
        lead={t("map.hubLead", locale)}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            {manager ? <Link href="/routes" className={buttonVariants({ variant: "primary" })}>{t("nav.planRoute", locale)}</Link> : null}
            {manager ? <Link href="/trips" className={buttonVariants({ variant: "secondary" })}>{t("map.hubTripsLink", locale)}</Link> : null}
            <Badge tone="warning">{t("map.testing", locale)}</Badge>
          </span>
        }
      />

      {!trip && !chosen ? <DriveHub profile={profile} farmId={farmId} back="/map" quiet={manager} /> : null}

      {trip ? (
        <p className="text-sm text-sand-700">
          {t("map.tripSummary", locale)
            .replace("{n}", String(trip.number))
            .replace("{planned}", planned ? num(planned.distance_m / 1000) : "-")
            .replace("{driven}", tripDriven.length > 0 ? num(segmentsKm(tripDriven)) : "-")}{" "}
          {tripDriven.length > 1 ? `${t("routes.gaps", locale).replace("{n}", String(tripDriven.length - 1))} ` : null}
          <Link href={`/trips/${trip.id}`} className="font-medium underline">{t("map.openTrip", locale)}</Link>{" · "}
          <Link href="/map" className="font-medium underline">{t("map.backToFleet", locale)}</Link>
        </p>
      ) : null}
      {chosen && !trip ? (
        <p className="text-sm text-sand-700">
          {lines.length > 0 ? t("map.routeKm", locale).replace("{km}", () => num(chosenKm)) : t("map.noRoute", locale)}{" "}
          {lines.length > 1 ? `${t("routes.gaps", locale).replace("{n}", String(lines.length - 1))} ` : null}
          <Link href="/map" className="font-medium underline">{t("map.backToFleet", locale)}</Link>
        </p>
      ) : null}

      {pins.length === 0 && lines.length === 0 ? (
        <EmptyState title={t("map.emptyTitle", locale)} hint={t("map.emptyHint", locale)} />
      ) : null}

      <MapHub
        pins={pins}
        lines={lines}
        groups={groups}
        focus={focus}
        labels={{
          problems: t("map.hubProblems", locale),
          live: t("map.hubLive", locale),
          quiet: t("map.hubQuiet", locale),
          planned: t("map.hubPlanned", locale),
          driven: t("map.hubDriven", locale),
          open: t("map.hubOpen", locale),
          showOnMap: t("map.hubShowOnMap", locale),
          updated: t("map.hubUpdated", locale),
        }}
      />
    </PageContainer>
  );
}
