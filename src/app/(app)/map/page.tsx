import Link from "next/link";
import { notFound } from "next/navigation";

import { currentFarmId, effectiveFarmRole, requireProfile } from "@/lib/auth";
import { mapsAvailable } from "@/lib/features";
import { dateTime, num, relativeDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { lastSeen, positionFreshness, routeSegments, segmentsKm, type TrackedPoint } from "@/lib/map-data";
import { POSITION_RECENT_MS } from "@/lib/limits";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FleetMap, type MapLine, type MapMarker } from "@/components/map/fleet-map";
import type { LngLat } from "@/lib/routing/geometry";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

/**
 * Where the fleet is, as far as anything has recorded. In testing: see /admin/features.
 *
 * Reads go through the person's own client, so RLS decides what appears: an owner or manager
 * sees the fleet, a driver only their own trips.
 */
export const dynamic = "force-dynamic";

type Position = { machine_id: string; lat: number; lng: number; recorded_at: string; session_id: string | null };
type Fault = { id: string; description: string | null; lat: number; lng: number; created_at: string; machine_id: string };
type Machine = { id: string; name: string };
type Session = { id: string; machine_id: string; started_at: string; ended_at: string | null };
type Stop = { id: string; session_id: string; lat: number | null; lng: number | null; location: string | null; occurred_at: string; kind: string };
type TripRow = { id: string; number: number; machine_id: string; status: string; started_at: string | null; ended_at: string | null; driving_session_id: string | null };
type PlannedRoute = { trip_id: string; waypoints: { lat: number; lng: number; label?: string }[]; geometry: LngLat[]; distance_m: number };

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
  const results = await Promise.all([
    supabase
      .from("asset_positions")
      .select("machine_id, lat, lng, recorded_at, session_id")
      .eq("farm_id", farmId ?? "")
      .gte("recorded_at", since)
      .order("recorded_at", { ascending: false })
      .limit(2000),
    supabase
      .from("faults")
      .select("id, description, lat, lng, created_at, machine_id")
      .eq("farm_id", farmId ?? "")
      .not("lat", "is", null)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("machines").select("id, name").eq("farm_id", farmId ?? "").is("deleted_at", null).limit(2000),
    supabase
      .from("driving_sessions")
      .select("id, machine_id, started_at, ended_at")
      .eq("farm_id", farmId ?? "")
      .order("started_at", { ascending: false })
      .limit(30),
    supabase
      .from("driving_events")
      .select("id, session_id, lat, lng, location, occurred_at, kind")
      .eq("farm_id", farmId ?? "")
      .not("lat", "is", null)
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: false })
      .limit(500),
    supabase
      .from("trips")
      .select("id, number, machine_id, status, started_at, ended_at, driving_session_id")
      .eq("farm_id", farmId ?? "")
      .is("deleted_at", null)
      .in("status", ["planned", "underway", "completed"])
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  mustAll(results, "map:page");
  const [{ data: positionData }, { data: faultData }, { data: machineData }, { data: sessionData }, { data: stopData }, { data: tripData }] = results;
  const trips = (tripData ?? []) as TripRow[];
  const tripOfSession = new Map(trips.filter((tr) => tr.driving_session_id).map((tr) => [tr.driving_session_id as string, tr]));

  // One trip: the route planned and the route driven, from any phone or tracker on that vehicle.
  let trip = chosenTrip ? (trips.find((tr) => tr.id === chosenTrip) ?? null) : null;
  if (chosenTrip && !trip) {
    // An older trip, opened from its own page: read it on its own.
    const older = await supabase
      .from("trips")
      .select("id, number, machine_id, status, started_at, ended_at, driving_session_id")
      .eq("id", chosenTrip)
      .eq("farm_id", farmId ?? "")
      .is("deleted_at", null)
      .maybeSingle();
    mustAll([older], "map:trip-row");
    trip = (older.data as TripRow | null) ?? null;
  }
  let planned: PlannedRoute | null = null;
  let tripDriven: LngLat[][] = [];
  if (trip) {
    const [routeRes, trailRes] = await Promise.all([
      supabase.from("trip_routes").select("trip_id, waypoints, geometry, distance_m").eq("trip_id", trip.id).maybeSingle(),
      trip.started_at
        ? supabase
            .from("asset_positions")
            .select("lat, lng, recorded_at")
            .eq("machine_id", trip.machine_id)
            .gte("recorded_at", trip.started_at)
            .lte("recorded_at", trip.ended_at ?? new Date().toISOString())
            .order("recorded_at")
            .limit(5000)
        : Promise.resolve({ data: [], error: null }),
    ]);
    mustAll([routeRes, trailRes], "map:trip");
    planned = (routeRes.data as PlannedRoute | null) ?? null;
    tripDriven = routeSegments(((trailRes.data ?? []) as { lat: number; lng: number; recorded_at: string }[]).map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at })));
  }

  const positions = (positionData ?? []) as Position[];
  const faults = (faultData ?? []) as Fault[];
  const sessions = (sessionData ?? []) as Session[];
  const stops = (stopData ?? []) as Stop[];
  const nameOf = new Map(((machineData ?? []) as Machine[]).map((m) => [m.id, m.name]));
  const machineOfSession = new Map(sessions.map((s) => [s.id, s.machine_id]));

  // A stop a driver saved counts as a sighting too, so this is useful before any trail exists.
  const sightings: TrackedPoint[] = [
    ...positions.map((p) => ({ machineId: p.machine_id, lat: p.lat, lng: p.lng, at: p.recorded_at })),
    ...stops.flatMap((s) => {
      const machineId = machineOfSession.get(s.session_id);
      return machineId && s.lat != null && s.lng != null ? [{ machineId, lat: s.lat, lng: s.lng, at: s.occurred_at }] : [];
    }),
  ];

  const seen = lastSeen(sightings);
  // Never "live": a phone stops sending when its screen locks and a tracker when it loses
  // signal. Each vehicle's newest point says how old it is, and an old one says it is only
  // the last known position (BRIEF section 8, POSITION_RECENT_MS).
  const now = new Date();
  const seenLabel = (at: string) => {
    const { recent, ageMs } = positionFreshness(at, now, POSITION_RECENT_MS);
    const minutes = Math.floor(ageMs / 60_000);
    const when = minutes < 1
      ? t("map.justNow", locale)
      : minutes < 60
        ? t("map.minutesAgo", locale).replace("{n}", String(minutes))
        : minutes < 24 * 60
          ? t("map.hoursAgo", locale).replace("{n}", String(Math.floor(minutes / 60)))
          : relativeDate(at, locale);
    return t(recent ? "map.reportedAgo" : "map.lastKnownAgo", locale).replace("{when}", when);
  };
  const markers: MapMarker[] = trip
    ? (planned?.waypoints ?? []).map((w, i) => ({
        id: `stop-${i}`,
        lat: w.lat,
        lng: w.lng,
        title: w.label || String.fromCharCode(65 + i),
        detail: t("map.stop", locale),
        kind: "stop" as const,
      }))
    : chosen
    ? stops
        .filter((s) => s.session_id === chosen && s.lat != null && s.lng != null)
        .map((s) => ({
          id: s.id,
          lat: s.lat as number,
          lng: s.lng as number,
          title: s.location ?? t("map.stop", locale),
          detail: dateTime(s.occurred_at, locale),
          kind: "stop" as const,
        }))
    : [
        ...seen.map((p) => ({
          id: p.machineId,
          lat: p.lat,
          lng: p.lng,
          title: nameOf.get(p.machineId) ?? "",
          detail: `${seenLabel(p.at)} · ${dateTime(p.at, locale)}`,
          kind: "vehicle" as const,
        })),
        ...faults.map((f) => ({
          id: f.id,
          lat: f.lat,
          lng: f.lng,
          title: f.description || t("map.fault", locale),
          detail: `${nameOf.get(f.machine_id) ?? ""} · ${dateTime(f.created_at, locale)}`,
          kind: "fault" as const,
        })),
      ];

  const lines: MapLine[] = trip
    ? [
        ...(planned ? [{ id: "planned", kind: "planned" as const, coords: planned.geometry }] : []),
        ...tripDriven.map((coords, i) => ({ id: `driven-${i}`, kind: "driven" as const, coords })),
      ]
    : [];
  // One drive's route in pieces: a gap in the recording is left blank, never joined (B6).
  const route = chosen && !trip
    ? routeSegments(positions.filter((p) => p.session_id === chosen).map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at })))
    : [];
  const allLines = [...lines, ...route.map((coords, i) => ({ id: `route-${i}`, kind: "driven" as const, coords }))];

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("map.title", locale)}
        lead={t("map.lead", locale)}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            {/* Planning a route starts from the map too (26 Dec 2026). */}
            {manager ? <Link href="/routes" className={buttonVariants({ variant: "primary", size: "sm" })}>{t("nav.planRoute", locale)}</Link> : null}
            <Badge tone="warning">{t("map.testing", locale)}</Badge>
          </span>
        }
      />

      {markers.length === 0 && route.length === 0 && lines.length === 0 ? (
        <EmptyState title={t("map.emptyTitle", locale)} hint={t("map.emptyHint", locale)} />
      ) : null}

      <FleetMap markers={markers} lines={allLines} />

      {trip ? (
        <p className="text-sm text-sand-600">
          {t("map.tripSummary", locale)
            .replace("{n}", String(trip.number))
            .replace("{planned}", planned ? num(planned.distance_m / 1000) : "-")
            .replace("{driven}", tripDriven.length > 0 ? num(segmentsKm(tripDriven)) : "-")}{" "}
          {tripDriven.length > 1 ? `${t("routes.gaps", locale).replace("{n}", String(tripDriven.length - 1))} ` : null}
          <Link href={`/trips/${trip.id}`} className="underline">{t("map.openTrip", locale)}</Link>{" "}
          <Link href="/map" className="underline">{t("map.backToFleet", locale)}</Link>
        </p>
      ) : null}

      {chosen && !trip ? (
        <p className="text-sm text-sand-600">
          {route.length > 0 ? t("map.routeKm", locale).replace("{km}", () => num(segmentsKm(route))) : t("map.noRoute", locale)}{" "}
          {route.length > 1 ? `${t("routes.gaps", locale).replace("{n}", String(route.length - 1))} ` : null}
          <Link href="/map" className="underline">{t("map.backToFleet", locale)}</Link>
        </p>
      ) : null}

      {!trip && !chosen && seen.length > 0 ? (
        <Card>
          <CardHeader><CardTitle as="h3">{t("map.lastSeenTitle", locale)}</CardTitle></CardHeader>
          <p className="mb-2 text-sm text-sand-600">{t("map.lastSeenHint", locale)}</p>
          <ul className="flex flex-col divide-y divide-sand-100">
            {[...seen].sort((a, b) => b.at.localeCompare(a.at)).map((p) => {
              const recent = positionFreshness(p.at, now, POSITION_RECENT_MS).recent;
              return (
                <li key={p.machineId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="min-w-0 break-words font-medium text-sand-900">{nameOf.get(p.machineId) ?? ""}</span>
                  <Badge tone={recent ? "ok" : "warning"}>{seenLabel(p.at)}</Badge>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      {trips.length > 0 ? (
        <Card>
          <CardHeader><CardTitle as="h3">{t("map.recentTrips", locale)}</CardTitle></CardHeader>
          <ul className="flex flex-col divide-y divide-sand-100">
            {trips.map((tr) => (
              <li key={tr.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-sand-900">
                    {t("trips.titleOne", locale).replace("{n}", String(tr.number))} · {nameOf.get(tr.machine_id) ?? ""}
                  </span>
                  <span className="block text-sm text-sand-500">
                    {t(`trips.statusName.${tr.status}`, locale)}{tr.started_at ? ` · ${relativeDate(tr.started_at, locale)}` : ""}
                  </span>
                </span>
                <Link href={`/map?trip=${tr.id}`} className="shrink-0 text-sm font-medium underline">{t("map.seeRoute", locale)}</Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card>
        <CardHeader><CardTitle as="h3">{t("map.drivingRecords", locale)}</CardTitle></CardHeader>
        {sessions.length === 0 ? (
          <p className="text-sm text-sand-500">{t("map.noTrips", locale)}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-sand-100">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-sand-900">{nameOf.get(s.machine_id) ?? ""}</span>
                  <span className="block text-sm text-sand-500">{relativeDate(s.started_at, locale)}</span>
                </span>
                <Link
                  href={tripOfSession.has(s.id) ? `/map?trip=${tripOfSession.get(s.id)?.id}` : `/map?session=${s.id}`}
                  className="shrink-0 text-sm font-medium underline"
                >
                  {t("map.seeRoute", locale)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageContainer>
  );
}
