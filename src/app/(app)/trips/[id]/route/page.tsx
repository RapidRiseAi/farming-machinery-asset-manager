import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { notFound, redirect } from "next/navigation";

import { effectiveFarmRole, homePathFor, requireProfile } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { mapsAvailable } from "@/lib/features";
import { localeOf, t } from "@/lib/i18n";
import { routingConfig } from "@/lib/routing";
import { plannerLabels } from "@/lib/routing/planner-labels";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { Flash } from "@/components/ui/flash";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { MapScreenTitle } from "@/components/map/map-screen";
import { RoutePlanner, type PlannerStop } from "@/components/map/route-planner";
import { saveTripRoute } from "../../actions";

/**
 * Planning a trip's route: pins, stops, and a choice of routes. An owner or manager, while the
 * trip is still to happen or underway, and only where the map is on.
 */
export const dynamic = "force-dynamic";


export default async function TripRoutePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const profile = await requireProfile();
  if (profile.role === "workshop" || profile.role === "rr_admin") redirect(`${homePathFor(profile.role)}?denied=1`);
  const locale = profile.lang;

  const supabase = await createClient();
  const trip = must(
    await supabase.from("trips").select("id, farm_id, number, status, origin, destination").eq("id", id).is("deleted_at", null).maybeSingle(),
    "trip-route:row",
  ) as { id: string; farm_id: string; number: number; status: string; origin: string | null; destination: string | null } | null;
  if (!trip) notFound();

  const role = await effectiveFarmRole(trip.farm_id, profile);
  if (role !== "owner" && role !== "manager") redirect(`/trips/${id}`);
  if (!(await mapsAvailable(trip.farm_id, profile))) notFound();
  if (trip.status === "completed" || trip.status === "cancelled") redirect(`/trips/${id}?error=route-closed`);

  const saved = must(
    await supabase.from("trip_routes").select("waypoints, distance_m").eq("trip_id", id).maybeSingle(),
    "trip-route:saved",
  ) as { waypoints: PlannerStop[]; distance_m: number } | null;

  const { config } = routingConfig();
  const labels = plannerLabels(locale);

  return (
    <PageContainer size="wide">
      <div className="hidden lg:flex lg:flex-col lg:gap-6">
        <p>
          <Link href={`/trips/${id}`} className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2" })}>
            <ChevronLeftIcon aria-hidden /> {t("routes.backToTrip", locale)}
          </Link>
        </p>
        <PageHeader
          title={t("routes.planTitle", locale)}
          lead={t("routes.planLead", locale).replace("{n}", String(trip.number))}
        />
      </div>
      {/* A phone: the way back and what this is, in one slim row over the map screen. */}
      <div className="-mb-6 flex h-11 min-w-0 items-center gap-2 lg:hidden">
        <Link href={`/trips/${id}`} className="focus-ring inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg pr-2 text-sm font-medium text-brand-ink">
          <ChevronLeftIcon aria-hidden /> {t("routes.backToTrip", locale)}
        </Link>
        <MapScreenTitle variant="bar">{t("routes.planTitle", locale)}</MapScreenTitle>
      </div>
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      {!config ? <Flash tone="error" message={t("routes.errors.not_configured", locale)} /> : null}
      <RoutePlanner
        tripId={trip.id}
        initialStops={saved?.waypoints ?? []}
        origin={trip.origin ?? ""}
        destination={trip.destination ?? ""}
        savedDistanceM={saved?.distance_m ?? null}
        labels={labels}
        numberLocale={`${localeOf(locale)}-ZA`}
        saveAction={saveTripRoute}
        cancelHref={`/trips/${id}`}
        withBar
      />
    </PageContainer>
  );
}
