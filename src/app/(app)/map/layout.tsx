import type { ReactNode } from "react";
import { notFound } from "next/navigation";

import { currentFarmId, requireProfile } from "@/lib/auth";
import { mapsAvailable } from "@/lib/features";
import { dateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import { lastSeen, routeSegments, type TrackedPoint } from "@/lib/map-data";
import { freshnessText, shortAge } from "@/lib/map-freshness";
import { createClient } from "@/lib/supabase/server";
import { mustAll } from "@/lib/supabase/must";
import type { LngLat } from "@/lib/routing/geometry";
import { PageContainer } from "@/components/ui/page-header";
import { MapStage, type HubLine, type HubPin } from "@/components/map/map-stage";

/**
 * The map's one page (27 Dec 2026, open request 45): this layout holds the map, and the panels under
 * /map (the buttons, Trips, a trip, Vehicles now, History, a drive) come and go in its sheet while the
 * map stays. What it draws when no panel asks for something else is the fleet: every vehicle where it
 * was last heard from, named, problems with a place, the trips still to drive as their planned routes
 * and the drives under way as driven so far.
 *
 * Reads go through the person's own client, so row security decides: an owner or a manager sees the
 * fleet, a driver what is theirs.
 */
export const dynamic = "force-dynamic";

type Position = { machine_id: string; lat: number; lng: number; recorded_at: string; session_id: string | null };
type Fault = { id: string; description: string | null; lat: number; lng: number; created_at: string; machine_id: string };
type Session = { id: string; machine_id: string; driver_id: string; started_at: string };
type Stop = { session_id: string; lat: number | null; lng: number | null; occurred_at: string };
type PlannedRoute = { trip_id: string; geometry: LngLat[] };
type Person = { id: string; name: string };

export default async function MapLayout({ children }: { children: ReactNode }) {
  const profile = await requireProfile();
  const farmId = await currentFarmId(profile);
  if (!(await mapsAvailable(farmId, profile))) notFound();
  const locale = profile.lang;
  const farm = farmId ?? "";
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const results = await Promise.all([
    supabase.from("asset_positions").select("machine_id, lat, lng, recorded_at, session_id").eq("farm_id", farm)
      .gte("recorded_at", since).order("recorded_at", { ascending: false }).limit(2000),
    supabase.from("faults").select("id, description, lat, lng, created_at, machine_id").eq("farm_id", farm)
      .not("lat", "is", null).is("deleted_at", null).neq("status", "resolved").order("created_at", { ascending: false }).limit(100),
    supabase.from("machines").select("id, name").eq("farm_id", farm).is("deleted_at", null).limit(2000),
    supabase.from("driving_sessions").select("id, machine_id, driver_id, started_at").eq("farm_id", farm)
      .is("ended_at", null).order("started_at", { ascending: false }).limit(50),
    supabase.from("driving_events").select("session_id, lat, lng, occurred_at").eq("farm_id", farm)
      .not("lat", "is", null).gte("occurred_at", since).order("occurred_at", { ascending: false }).limit(500),
    supabase.from("trips").select("id").eq("farm_id", farm).is("deleted_at", null).in("status", ["planned", "underway"])
      .order("created_at", { ascending: false }).limit(20),
  ]);
  mustAll(results, "map:layout");
  const [{ data: positionData }, { data: faultData }, { data: machineData }, { data: sessionData }, { data: stopData }, { data: tripData }] = results;
  const tripIds = ((tripData ?? []) as { id: string }[]).map((x) => x.id);
  const [people, planned] = await Promise.all([
    farm ? supabase.rpc("driving_people", { p_farm: farm }) : Promise.resolve({ data: [], error: null }),
    tripIds.length ? supabase.from("trip_routes").select("trip_id, geometry").in("trip_id", tripIds) : Promise.resolve({ data: [], error: null }),
  ]);
  mustAll([people, planned], "map:layout-more");

  const personName = new Map(((people.data ?? []) as Person[]).map((p) => [p.id, p.name]));
  const positions = (positionData ?? []) as Position[];
  const running = (sessionData ?? []) as Session[];
  const nameOf = new Map(((machineData ?? []) as { id: string; name: string }[]).map((m) => [m.id, m.name]));
  // A stop a driver saved counts as a sighting too, so a vehicle is on the map before any trail exists.
  const sessionMachine = new Map(running.map((s) => [s.id, s.machine_id]));
  const sightings: TrackedPoint[] = [
    ...positions.map((p) => ({ machineId: p.machine_id, lat: p.lat, lng: p.lng, at: p.recorded_at })),
    ...((stopData ?? []) as Stop[]).flatMap((s) => {
      const machineId = sessionMachine.get(s.session_id);
      return machineId && s.lat != null && s.lng != null ? [{ machineId, lat: s.lat, lng: s.lng, at: s.occurred_at }] : [];
    }),
  ];
  const driverOf = new Map(running.map((s) => [s.machine_id, s.driver_id]));
  const now = new Date();

  // The newest first, so Vehicles now reads in the order things last moved.
  const vehicles: HubPin[] = [...lastSeen(sightings)].sort((a, b) => b.at.localeCompare(a.at)).map((p) => {
    const fresh = freshnessText(p.at, now, locale);
    const driver = driverOf.get(p.machineId);
    return {
      id: p.machineId,
      lat: p.lat,
      lng: p.lng,
      label: nameOf.get(p.machineId) ?? "",
      detail: [driver ? personName.get(driver) : null, fresh.text].filter(Boolean).join(" · "),
      tone: fresh.recent ? (driver ? "live" : "seen") : "old",
      href: `/machines/${p.machineId}`,
      openLabel: t("map.openVehicle", locale),
      age: shortAge(p.at, now, locale),
    };
  });
  const problems: HubPin[] = ((faultData ?? []) as Fault[]).map((f) => ({
    id: `fault-${f.id}`, lat: f.lat, lng: f.lng, label: f.description || t("map.fault", locale),
    detail: `${nameOf.get(f.machine_id) ?? ""} · ${dateTime(f.created_at, locale)}`, tone: "fault", href: `/faults/${f.id}`, openLabel: t("map.openProblem", locale),
  }));
  const lines: HubLine[] = [
    ...((planned.data ?? []) as PlannedRoute[]).map((r) => ({ id: `planned-${r.trip_id}`, kind: "planned" as const, coords: r.geometry })),
    ...running.flatMap((s) =>
      routeSegments(positions.filter((p) => p.session_id === s.id).map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at })))
        .map((coords, i) => ({ id: `driving-${s.id}-${i}`, kind: "driven" as const, coords }))),
  ];

  return (
    <PageContainer size="wide">
      <MapStage
        pins={[...vehicles, ...problems]}
        lines={lines}
        labels={{
          open: t("map.hubOpen", locale),
          directions: t("driveHub.directions", locale),
          close: t("ui.close", locale),
          showAll: t("map.showAll", locale),
          myLocation: t("road.myLocation", locale),
          grow: t("map.sheetGrow", locale),
          shrink: t("map.sheetShrink", locale),
        }}
      >
        {children}
      </MapStage>
    </PageContainer>
  );
}
