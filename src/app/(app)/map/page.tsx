import { redirect } from "next/navigation";

import { currentFarmId, effectiveFarmRole, farmAllows, requireProfile } from "@/lib/auth";
import { relativeDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { moduleOn } from "@/lib/modules";
import { createClient } from "@/lib/supabase/server";
import { soft } from "@/lib/supabase/must";
import { DriveHub } from "@/components/driving/drive-hub";
import { HubTile, SheetHeader } from "@/components/map/hub-ui";
import { VehicleCount } from "@/components/map/hub-client";
import { SheetAt } from "@/components/map/map-stage";
import { HistoryIcon, PinIcon, RouteIcon, WorkIcon } from "@/components/ui/icons";

/**
 * The map's page, its first panel (27 Dec 2026, open request 45, the founder: "only have one page with
 * buttons to access what you want ... easy to plan a route, see a route, start a route, start tracking
 * and see current locations and route histories"). The map fills the screen (layout.tsx); the sheet
 * under it holds what to do, all buttons:
 *
 *   Your driving ...... Start driving, or the drive you are on, or the trip waiting for you (DriveHub)
 *   Plan a route ...... the planner, from A to B (owner and managers: routes cost money past the free
 *                       allowance)
 *   Trips ............. what is to drive and what was driven, each with its route on the map
 *   Vehicles now ...... where every vehicle is, a tap away on the map
 *   History ........... earlier drives, each with the route it recorded
 *
 * `?trip=` and `?session=` were the old way in (trip pages, drive pages, notifications): they open the
 * trip's or the drive's own panel now.
 */
export const dynamic = "force-dynamic";

export default async function MapPage({ searchParams }: { searchParams: Promise<{ session?: string; trip?: string }> }) {
  const sp = await searchParams;
  if (isUuid(sp.trip)) redirect(`/map/trips/${sp.trip}`);
  if (isUuid(sp.session)) redirect(`/map/drives/${sp.session}`);

  const profile = await requireProfile();
  const farmId = (await currentFarmId(profile)) ?? "";
  const locale = profile.lang;
  const role = farmId ? await effectiveFarmRole(farmId, profile) : null;
  const manager = role === "owner" || role === "manager";
  const driving = role === "owner" || role === "manager" || role === "mechanic" || role === "operator";
  const supabase = await createClient();

  const settings = farmId
    ? ((soft(await supabase.from("farms").select("settings").eq("id", farmId).maybeSingle(), "map:settings") as
        { settings: Record<string, unknown> | null } | null) ?? null)
    : null;
  const drivesOn = driving && moduleOn(settings?.settings ?? null, "driver_activity");
  const tripsPlan = driving && (await farmAllows(farmId, "trips", profile));

  // One short line under each button: what is there now.
  const [anyTrips, toDrive, lastDrive, mine] = await Promise.all([
    tripsPlan
      ? supabase.from("trips").select("id", { count: "exact", head: true }).eq("farm_id", farmId).is("deleted_at", null)
      : Promise.resolve({ count: 0, error: null }),
    tripsPlan
      ? supabase.from("trips").select("id", { count: "exact", head: true }).eq("farm_id", farmId).is("deleted_at", null).in("status", ["planned", "underway"])
      : Promise.resolve({ count: 0, error: null }),
    drivesOn
      ? supabase.from("driving_sessions").select("ended_at").eq("farm_id", farmId).not("ended_at", "is", null).order("ended_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
    drivesOn
      ? supabase.from("driving_sessions").select("id").eq("farm_id", farmId).eq("driver_id", profile.id).is("ended_at", null).limit(1)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const tripCount = toDrive.error ? null : (toDrive.count ?? 0);
  // Trips start switched off for a farm (lib/modules.ts), but one that has made trips (Plan a route,
  // Save as a trip) sees them: hiding the button would hide its own trips.
  const tripsOn = tripsPlan && (moduleOn(settings?.settings ?? null, "trips", profile.company) || (anyTrips.count ?? 0) > 0);
  const last = ((soft(lastDrive, "map:last-drive") as { ended_at: string }[] | null) ?? [])[0]?.ended_at ?? null;
  const drivingNow = ((soft(mine, "map:mine") as { id: string }[] | null) ?? []).length > 0;

  const tiles = [
    manager ? { key: "plan", href: "/routes", icon: <RouteIcon />, label: t("nav.planRoute", locale), hint: t("road.planHint", locale) } : null,
    tripsOn ? {
      key: "trips", href: "/map/trips", icon: <WorkIcon />, label: t("nav.trips", locale),
      hint: tripCount == null ? t("road.tripsHint", locale) : tripCount === 0 ? t("road.noneToDrive", locale) : t("road.toDrive", locale).replace("{n}", String(tripCount)),
    } : null,
    {
      key: "vehicles", href: "/map/vehicles", icon: <PinIcon />, label: t("road.vehiclesNow", locale),
      hint: <VehicleCount labels={{ live: t("road.reportingNowCount", locale), seen: t("road.onTheMap", locale), none: t("road.noneOnMap", locale) }} />,
    },
    drivesOn ? {
      key: "history", href: "/map/history", icon: <HistoryIcon />, label: t("road.history", locale),
      hint: last ? t("road.lastDrive", locale).replace("{when}", relativeDate(last, locale)) : t("road.noDrivesYet", locale),
    } : null,
  ].filter((tile): tile is NonNullable<typeof tile> => tile !== null);

  return (
    <>
      <SheetAt size={drivingNow ? "half" : "peek"} />
      <SheetHeader title={t("map.title", locale)} srOnlyOnPhone />
      <div className="flex flex-col gap-3">
        {drivesOn ? <DriveHub profile={profile} farmId={farmId} back="/map" /> : null}
        <nav aria-label={t("road.whatToDo", locale)} className="grid grid-cols-2 gap-2">
          {tiles.map((tile, i) => (
            <HubTile
              key={tile.key}
              href={tile.href}
              icon={tile.icon}
              label={tile.label}
              hint={tile.hint}
              // An odd last button takes the whole row, so the grid never ends on a gap.
              className={tiles.length % 2 === 1 && i === tiles.length - 1 ? "col-span-2" : undefined}
            />
          ))}
        </nav>
      </div>
    </>
  );
}
