import { requireProfile } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { SheetHeader } from "@/components/map/hub-ui";
import { VehicleList } from "@/components/map/hub-client";
import { SheetAt } from "@/components/map/map-stage";

/**
 * Vehicles now, a panel of the map (27 Dec 2026, open request 45: "see current locations"): where
 * every vehicle is, the ones reporting now first. A tap flies the map to it and shows its card with
 * Open and Directions. The list is the map's own (VehicleList), so it asks the server for nothing more.
 */
export const dynamic = "force-dynamic";

export default async function MapVehiclesPage() {
  const profile = await requireProfile();
  const locale = profile.lang;
  return (
    <>
      <SheetAt size="half" />
      <SheetHeader title={t("road.vehiclesNow", locale)} back={{ href: "/map", label: t("road.back", locale) }} />
      <VehicleList
        labels={{
          reporting: t("road.reportingNow", locale),
          lastKnown: t("road.lastKnown", locale),
          none: t("road.noVehiclesHint", locale),
          showOnMap: t("map.hubShowOnMap", locale),
        }}
      />
    </>
  );
}
