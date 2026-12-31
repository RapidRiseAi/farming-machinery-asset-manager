import Link from "next/link";
import { notFound } from "next/navigation";

import { effectiveFarmRole, farmAllows, requireProfile } from "@/lib/auth";
import { num, lastReadingLine } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { routeSegments, segmentsKm } from "@/lib/map-data";
import { shortAge } from "@/lib/map-freshness";
import { googleMapsLink, googleMapsToPlace, type Stop } from "@/lib/routing/links";
import type { LngLat } from "@/lib/routing/geometry";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { TRIP_STATUS_TONE } from "@/lib/trips";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ArrowUpRightIcon, ChevronRightIcon, NavigateIcon, RouteIcon } from "@/components/ui/icons";
import { RouteLine } from "@/components/trips/route-line";
import { TripWorkDialog } from "@/components/trips/trip-work-dialog";
import { tripDuration } from "@/components/driving/drive-hub";
import { RouteKey, SheetHeader } from "@/components/map/hub-ui";
import { SheetAt, ShowOnMap, type HubLine, type HubPin } from "@/components/map/map-stage";
import { tripVehicles } from "@/lib/trip-vehicles";
import { addPeopleOnRecord } from "@/lib/people";

/**
 * One trip, a panel of the map (27 Dec 2026, open request 45: "see a route, start a route"). The map
 * shows its route: planned (dashed) from the planner, driven (solid) from the phone that drove it,
 * its stops lettered A, B, C. Under it, A to B, how far and how long, and the buttons the person may
 * use: Start trip or Finish trip (the driver on it, or the office), Directions in Google Maps, Plan
 * the route when it has none, and the trip's own page for loads, money and the rest.
 */
export const dynamic = "force-dynamic";

type Trip = {
  id: string; farm_id: string; number: number; status: string; machine_id: string; driver_id: string | null;
  origin: string | null; destination: string | null; planned_start: string | null;
  started_at: string | null; ended_at: string | null; opening_reading: number | null;
};
type Route = { waypoints: Stop[]; geometry: LngLat[]; distance_m: number; duration_s: number | null };

export default async function MapTripPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const profile = await requireProfile();
  const locale = profile.lang;
  const supabase = await createClient();
  const trip = must(
    await supabase.from("trips")
      .select("id, farm_id, number, status, machine_id, driver_id, origin, destination, planned_start, started_at, ended_at, opening_reading")
      .eq("id", id).is("deleted_at", null).maybeSingle(),
    "map:trip",
  ) as Trip | null;
  if (!trip) notFound();

  const role = await effectiveFarmRole(trip.farm_id, profile);
  const manager = role === "owner" || role === "manager";
  const canWork = manager || trip.driver_id === profile.id;
  // Trip work is Professional and up (decision 16): below it a trip under way may still be finished.
  const tripsOn = await farmAllows(trip.farm_id, "trips", profile);

  const results = await Promise.all([
    supabase.from("trip_routes").select("waypoints, geometry, distance_m, duration_s").eq("trip_id", trip.id).maybeSingle(),
    supabase.rpc("driving_people", { p_farm: trip.farm_id }),
    supabase.from("trip_jobs").select("customer, status").eq("trip_id", trip.id).is("deleted_at", null),
    trip.started_at
      ? supabase.from("asset_positions").select("lat, lng, recorded_at").eq("machine_id", trip.machine_id)
          .gte("recorded_at", trip.started_at).lte("recorded_at", trip.ended_at ?? new Date().toISOString()).order("recorded_at").limit(5000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  mustAll(results, "map:trip-more");
  const [routeRes, peopleRes, jobsRes, trailRes] = results;
  const clock = (await tripVehicles(trip.farm_id, [trip])).get(trip.machine_id);
  const route = (routeRes.data as Route | null) ?? null;
  const vehicle = clock?.name ?? "";
  const last = clock ? lastReadingLine(clock.current_reading, clock.meter_type, clock.current_reading_date, locale) : null;
  const people = await addPeopleOnRecord(supabase, new Map(((peopleRes.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name])), [trip.driver_id]);
  const driver = trip.driver_id ? people.get(trip.driver_id) ?? null : null;
  const waiting = ((jobsRes.data ?? []) as { customer: string; status: string }[]).filter((j) => j.status === "pending").map((j) => j.customer);
  const trail = ((trailRes.data ?? []) as { lat: number; lng: number; recorded_at: string }[]).map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at }));
  const driven = routeSegments(trail);
  // To a tenth of a km, as it is shown: a vehicle that has barely moved has not "driven 0 km".
  const drivenKm = driven.length > 0 ? Math.round(segmentsKm(driven) * 10) / 10 : 0;

  // == The map: the route, its stops, and the vehicle at its newest point while it is on the road ====
  const pins: HubPin[] = [
    ...(route?.waypoints ?? []).map((w, i, all) => ({
      id: `stop-${i}`, lat: w.lat, lng: w.lng,
      label: String.fromCharCode(65 + Math.min(i, 25)),
      detail: w.label || (i === 0 ? t("trips.from", locale) : i === all.length - 1 ? t("trips.to", locale) : t("map.stop", locale)),
      tone: "stop" as const,
    })),
    ...(trip.status === "underway" && trail.length > 0
      ? [{ id: trip.machine_id, lat: trail[trail.length - 1].lat, lng: trail[trail.length - 1].lng, label: vehicle, detail: driver ?? "", tone: "live" as const, href: `/machines/${trip.machine_id}`, openLabel: t("map.openVehicle", locale), age: shortAge(trail[trail.length - 1].at, new Date(), locale) }]
      : []),
  ];
  const lines: HubLine[] = [
    ...(route ? [{ id: `planned-${trip.id}`, kind: "planned" as const, coords: route.geometry }] : []),
    ...driven.map((coords, i) => ({ id: `driven-${trip.id}-${i}`, kind: "driven" as const, coords })),
  ];

  const directions = (route ? googleMapsLink(route.waypoints) : null) ?? googleMapsToPlace(trip.destination);
  const plannedText = route
    ? `${t("road.plannedKm", locale).replace("{km}", num(Math.round(route.distance_m / 100) / 10))}${tripDuration(route.duration_s, locale) ? ` · ${tripDuration(route.duration_s, locale)}` : ""}`
    : null;
  const drivenText = drivenKm > 0 ? t("road.drivenKm", locale).replace("{km}", num(drivenKm)) : null;
  const canStart = canWork && tripsOn && trip.status === "planned";
  const canFinish = canWork && trip.status === "underway";
  const back = `/map/trips/${trip.id}`;

  return (
    <>
      <SheetAt size="peek" />
      {/* No route planned and nothing driven yet: the map keeps showing the fleet. */}
      {pins.length + lines.length > 0 ? <ShowOnMap pins={pins} lines={lines} /> : null}
      <SheetHeader
        title={t("trips.titleOne", locale).replace("{n}", String(trip.number))}
        sub={[vehicle, driver ?? t("trips.noDriver", locale)].filter(Boolean).join(" · ")}
        back={{ href: "/map/trips", label: t("road.back", locale) }}
        aside={<Badge tone={TRIP_STATUS_TONE[trip.status] ?? "neutral"}>{t(`trips.statusName.${trip.status}`, locale)}</Badge>}
      />
      <div className="flex flex-col gap-3">
        {sp.saved === "route" ? (
          <p role="status" className="rounded-xl bg-callout-ok-bg px-3.5 py-2.5 text-sm font-medium text-callout-ok-ink">{t("road.tripSaved", locale)}</p>
        ) : null}
        <RouteLine from={trip.origin} to={trip.destination} size="lg" labels={{ from: t("trips.from", locale), to: t("trips.to", locale) }} />
        <RouteKey planned={plannedText} driven={drivenText} />
        <div className="grid grid-cols-2 gap-2">
          {canStart ? <TripWorkDialog trip={trip} vehicle={vehicle} last={last} records={trip.driver_id === profile.id} mode="start" back={back} locale={locale} /> : null}
          {canFinish ? <TripWorkDialog trip={trip} vehicle={vehicle} last={last} mode="finish" back={back} locale={locale} waiting={waiting} /> : null}
          {directions ? (
            <a href={directions} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: canStart || canFinish ? "secondary" : "primary", fullWidth: true, className: canStart || canFinish ? undefined : "col-span-2" })}>
              <NavigateIcon aria-hidden /> {t("driveHub.directions", locale)} <ArrowUpRightIcon aria-hidden />
            </a>
          ) : null}
        </div>
        {manager && !route && trip.status === "planned" ? (
          <Link href={`/trips/${trip.id}/route`} className={buttonVariants({ variant: "secondary", fullWidth: true })}>
            <RouteIcon aria-hidden /> {t("road.planThisRoute", locale)}
          </Link>
        ) : null}
        <Link href={`/trips/${trip.id}`} className={buttonVariants({ variant: "ghost", fullWidth: true })}>
          {t("road.allDetails", locale)} <ChevronRightIcon aria-hidden />
        </Link>
      </div>
    </>
  );
}
