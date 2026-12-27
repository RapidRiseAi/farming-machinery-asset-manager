import Link from "next/link";
import { notFound } from "next/navigation";

import { currentFarmId, effectiveFarmRole, farmAllows, requireProfile } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { mapsAvailable } from "@/lib/features";
import { localeOf, t } from "@/lib/i18n";
import { routingConfig } from "@/lib/routing";
import { plannerLabels } from "@/lib/routing/planner-labels";
import { mustAll } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { Flash } from "@/components/ui/flash";
import { buttonVariants } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { RoutePlanner, type SaveAsTrip } from "@/components/map/route-planner";
import { MapScreenTitle } from "@/components/map/map-screen";
import { createTripWithRoute } from "../trips/actions";
import { TRAILER_TYPES } from "@/lib/trips";

/**
 * Plan a route (26 Dec 2026, the founder: "I kept struggling to find things like the route planner
 * I use to plan a route on the maps; I want that entire workflow rebuilt with a very easy and
 * familiar feel"). Until now a route could only be planned from inside a trip (Trips, a trip, Plan
 * the route). Here it is one tap from the menu, the map and Trips: from your location to where you
 * are going, stops between, the routes offered, Start in Google Maps or Waze, and, where trips are
 * on the plan, Save as a trip. The owner and managers, where the map is on (routes cost money past
 * the free allowance, so the routing endpoints refuse anyone else too).
 *
 * 27 Dec 2026 (open request 45): opened from the map's page (Plan a route is one of its buttons, no
 * longer a menu row), it rises over the screen as a pop-up page with a round Back to the map, and a
 * trip saved here opens in its panel there, its route drawn.
 */
export const dynamic = "force-dynamic";

export default async function PlanRoutePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const profile = await requireProfile();
  const farmId = await currentFarmId(profile);
  if (!farmId || profile.role === "workshop" || !(await mapsAvailable(farmId, profile))) notFound();
  const locale = profile.lang;
  const role = await effectiveFarmRole(farmId, profile);
  const manager = role === "owner" || role === "manager";

  let saveAsTrip: SaveAsTrip | null = null;
  if (manager && (await farmAllows(farmId, "trips", profile))) {
    const supabase = await createClient();
    // The same pickers as Trips, New trip.
    const [vehicleRes, driverRes] = await Promise.all([
      supabase.from("machines").select("id, name, type, profile").eq("farm_id", farmId).is("deleted_at", null).neq("status", "retired").order("name").limit(2000),
      supabase.from("users").select("id, name").eq("farm_id", farmId).eq("active", true).is("deleted_at", null).order("name").limit(1000),
    ]);
    mustAll([vehicleRes, driverRes], "routes:pickers");
    // As Trips, New trip: a trailer or support equipment does not make a trip of its own.
    const vehicles = ((vehicleRes.data ?? []) as { id: string; name: string; type: string; profile: string }[])
      .filter((m) => !TRAILER_TYPES.includes(m.type) && m.profile !== "equipment")
      .map(({ id, name }) => ({ id, name }));
    const drivers = (driverRes.data ?? []) as { id: string; name: string | null }[];
    saveAsTrip = {
      action: createTripWithRoute,
      vehicles,
      drivers: drivers.filter((d) => d.name).map((d) => ({ id: d.id, name: d.name as string })),
    };
  }

  const { config } = routingConfig();
  return (
    <PageContainer size="wide">
      {manager ? (
        <>
          <div className="hidden lg:block">
            <PageHeader title={t("routes.freeTitle", locale)} lead={t("routes.freeLead", locale)} />
          </div>
        </>
      ) : (
        <PageHeader title={t("routes.freeTitle", locale)} lead={t("routes.freeLead", locale)} />
      )}
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      {!config ? <Flash tone="error" message={t("routes.errors.not_configured", locale)} /> : null}
      {manager ? (
        <div className="fw-page-up">
        <RoutePlanner
          back={{ href: "/map", label: t("road.backToMap", locale) }}
          heading={<MapScreenTitle variant="pill">{t("routes.freeTitle", locale)}</MapScreenTitle>}
          initialStops={[]}
          origin=""
          destination=""
          savedDistanceM={null}
          labels={plannerLabels(locale)}
          numberLocale={`${localeOf(locale)}-ZA`}
          saveAsTrip={saveAsTrip}
        />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-sand-700">{t("routes.managersOnly", locale)}</p>
          <Link href="/map" className={buttonVariants({ variant: "primary", fullWidth: true, className: "sm:w-auto" })}>{t("road.backToMap", locale)}</Link>
        </div>
      )}
    </PageContainer>
  );
}
