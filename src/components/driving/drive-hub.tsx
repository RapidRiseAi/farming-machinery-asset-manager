import Link from "next/link";

import type { Profile } from "@/lib/auth";
import { effectiveFarmRole, farmAllows } from "@/lib/auth";
import { mapsAvailable } from "@/lib/features";
import { t, type Lang } from "@/lib/i18n";
import { moduleOn } from "@/lib/modules";
import { dateTime, lastReadingLine, num, sinceTime, minutesText } from "@/lib/format";
import { googleMapsLink, googleMapsToPlace, type Stop } from "@/lib/routing/links";
import { createClient } from "@/lib/supabase/server";
import { soft } from "@/lib/supabase/must";
import { buttonVariants } from "@/components/ui/button";
import { DialogForm } from "@/components/ui/dialog-form";
import { ArrowUpRightIcon, ChevronRightIcon, NavigateIcon, PlayIcon, RouteIcon, PlusIcon } from "@/components/ui/icons";
import { ManualDriveForm } from "@/components/manual-drive-form";
import { RouteLine } from "@/components/trips/route-line";
import { RouteRecorder } from "@/components/map/route-recorder";
import { recorderLabels } from "@/components/map/recorder-labels";
import { saveManualActivity } from "@/app/(app)/driver/activity/actions";
import { TripWorkDialog } from "@/components/trips/trip-work-dialog";
import { type DriveVehicle } from "@/lib/manual-driving";
import { cn } from "@/components/ui/cn";
import { keepWords } from "@/components/ui/keep-words";
import { timeBox } from "@/lib/days";
import { forgottenAfter, isStaleDrive, lastHeard } from "@/lib/drive";
import { fill } from "@/lib/fill";

/**
 * "Your driving" (26 Dec 2026, the founder: "the drivers' start driving workflow isn't intuitive"),
 * rebuilt as buttons only on 27 Dec 2026 (open request 45: "use buttons instead of text links ... easy
 * to start a route, start tracking"). One card, the same on the map, the driver's home and Driver
 * activity, that shows the one thing to do next:
 *
 *   driving now ......... where to; Directions (Google Maps); Record my route; I've arrived or I'm
 *                         leaving; Finish (the trip's own finish when the drive belongs to a trip)
 *   a trip for you ...... where it goes, A to B, how far and how long; Start trip, Directions, See the
 *                         route
 *   nothing ............. one big Start driving (recording the route starts with it)
 *
 * Read with the person's own session: row security decides what is theirs. Shown where driver
 * activity is on for the business; `hideIdle` hides the "nothing" card (Driver activity, for an owner).
 */
type Session = {
  id: string;
  machine_id: string;
  driver_id: string;
  started_at: string;
  destination: string | null;
  planned_stops: string[];
  plan_version: number;
};
type Trip = {
  id: string;
  number: number;
  status: "planned" | "underway";
  machine_id: string;
  origin: string | null;
  destination: string | null;
  planned_start: string | null;
  started_at: string | null;
  opening_reading: number | null;
  driving_session_id: string | null;
};
type TripRoute = { trip_id: string; waypoints: Stop[]; distance_m: number; duration_s: number | null };
type Person = { id: string; name: string };

export function tripDuration(seconds: number | null, locale: Lang): string | null {
  return seconds == null || seconds <= 0 ? null : minutesText(seconds / 60, locale);
}

export async function DriveHub({
  profile, farmId, back, hideIdle = false,
}: {
  profile: Profile;
  farmId: string | null;
  /** Where the card sits: start and finish come back here. */
  back: "/map" | "/driver" | "/driver/activity";
  hideIdle?: boolean;
}) {
  if (!farmId || profile.role === "workshop") return null;
  const locale = profile.lang;
  const supabase = await createClient();
  const settings = (soft(await supabase.from("farms").select("settings").eq("id", farmId).maybeSingle(), "drive-hub:settings") as
    { settings: Record<string, unknown> | null } | null)?.settings ?? null;
  if (!moduleOn(settings, "driver_activity")) return null;
  const role = await effectiveFarmRole(farmId, profile);
  if (role !== "owner" && role !== "manager" && role !== "mechanic" && role !== "operator") return null;
  const manage = role === "owner" || role === "manager";
  const [mapOn, tripsOn] = await Promise.all([mapsAvailable(farmId, profile), farmAllows(farmId, "trips", profile)]);

  const [sessionRes, tripRes, vehicleRes, peopleRes] = await Promise.all([
    supabase.from("driving_sessions").select("id,machine_id,driver_id,started_at,destination,planned_stops,plan_version")
      .eq("farm_id", farmId).eq("driver_id", profile.id).is("ended_at", null).order("started_at", { ascending: false }).limit(1),
    tripsOn
      ? supabase.from("trips").select("id,number,status,machine_id,origin,destination,planned_start,started_at,opening_reading,driving_session_id")
          .eq("farm_id", farmId).eq("driver_id", profile.id).in("status", ["planned", "underway"]).is("deleted_at", null)
          .order("planned_start", { ascending: true, nullsFirst: false }).limit(5)
      : Promise.resolve({ data: [], error: null }),
    supabase.rpc("driving_vehicles", { p_farm: farmId }),
    supabase.rpc("driving_people", { p_farm: farmId }),
  ]);
  // A card that cannot be read is left out rather than shown wrong; the page goes on.
  const session = ((soft(sessionRes, "drive-hub:session") as Session[] | null) ?? [])[0] ?? null;
  const trips = (soft(tripRes, "drive-hub:trips") as Trip[] | null) ?? [];
  const vehicles = (soft(vehicleRes, "drive-hub:vehicles") as DriveVehicle[] | null) ?? [];
  const drivers = (soft(peopleRes, "drive-hub:people") as Person[] | null) ?? [];
  const vehicleName = (id: string) => vehicles.find((v) => v.id === id)?.name ?? "";
  /** "Last: 312 320 km, 3 weeks ago", under the box that asks for the reading. */
  const lastReading = (id: string) => {
    const v = vehicles.find((x) => x.id === id);
    return v ? lastReadingLine(v.current_reading, v.meter_type, v.current_reading_date, locale) : null;
  };

  const tripIds = trips.map((x) => x.id);
  const routes = tripIds.length
    ? ((soft(await supabase.from("trip_routes").select("trip_id,waypoints,distance_m,duration_s").in("trip_id", tripIds), "drive-hub:routes") as TripRoute[] | null) ?? [])
    : [];
  const routeOf = new Map(routes.map((r) => [r.trip_id, r]));
  const directions = (trip: Trip | null, destination: string | null) => {
    const route = trip ? routeOf.get(trip.id) : undefined;
    return (route ? googleMapsLink(route.waypoints) : null) ?? googleMapsToPlace(trip?.destination ?? destination);
  };
  // Where a trip or a drive is looked at: its panel of the map, or its own page without the map.
  const tripHref = (id: string) => (mapOn ? `/map/trips/${id}` : `/trips/${id}`);
  const driveHref = (id: string) => (mapOn ? `/map/drives/${id}` : `/driver/activity/${id}`);

  // The drive you are on: where you stopped last, where you are most likely arriving next, and whether it went quiet.
  type Heard = { stop_events: { kind: string; location: string | null }[]; recent_events: { occurred_at: string }[]; last_location: { occurred_at: string } | null };
  const [detailRes, driveRouteRes] = session
    ? await Promise.all([
        supabase.rpc("driving_session_details", { p_sessions: [session.id] }),
        supabase.rpc("driving_session_routes", { p_sessions: [session.id] }),
      ])
    : [null, null];
  const detail = detailRes ? (soft(detailRes, "drive-hub:events") as Heard[] | null)?.[0] : undefined;
  const recordedTo = driveRouteRes ? (soft(driveRouteRes, "drive-hub:drive-route") as { last_at: string | null }[] | null)?.[0]?.last_at ?? null : null;
  const stops = (detail?.stop_events ?? []).filter((e) => e.kind === "arrive" || e.kind === "depart");
  const lastStop = stops.at(-1)?.kind ?? null;
  const onTrip = session ? trips.find((x) => x.driving_session_id === session.id) ?? null : null;
  const tripRoute = onTrip ? routeOf.get(onTrip.id) : undefined;
  const place = (value: string | null | undefined) => (value ?? "").trim();
  const reached = new Set(stops.filter((e) => e.kind === "arrive").map((e) => place(e.location).toLowerCase()));
  const nextPlace = session
    ? [...session.planned_stops, ...(tripRoute?.waypoints ?? []).slice(1).map((w) => w.label), onTrip?.destination ?? session.destination]
        .map(place).find((p) => p && !reached.has(p.toLowerCase())) ?? ""
    : "";
  const herePlace = lastStop === "arrive" ? place(stops.at(-1)?.location) : "";
  const heard = session ? lastHeard([session.started_at, recordedTo, detail?.last_location?.occurred_at, ...(detail?.recent_events ?? []).map((e) => e.occurred_at)]) : null;
  const quiet = !!session && isStaleDrive(heard, session.started_at, new Date(), forgottenAfter(onTrip ? { plannedSeconds: tripRoute?.duration_s } : null));

  const close = t("ui.close", locale);
  const driveForm = (kind: "start" | "arrive" | "depart" | "end", variant: "primary" | "secondary", label?: string, size: "md" | "lg" = "md") => (
    <DialogForm
      key={kind}
      trigger={label ?? t(`driving.${kind}`, locale)}
      triggerIcon={kind === "start" ? <PlayIcon /> : undefined}
      title={t(kind === "start" ? "road.startDriving" : `driving.${kind}`, locale)}
      closeLabel={close}
      triggerVariant={variant}
      triggerSize={size}
      triggerFullWidth
    >
      <ManualDriveForm
        key={`${profile.id}:${farmId}:${session?.id ?? "new"}:${kind}`}
        context={{ farm: farmId, kind, session: session?.id ?? null }} user={profile.id} locale={locale}
        manage={manage} vehicles={vehicles} drivers={drivers} mapOn={mapOn} save={saveManualActivity}
        askEnd={quiet}
        initial={{ machine: session?.machine_id ?? (vehicles.length === 1 ? vehicles[0].id : ""), driver: profile.id, destination: session?.destination ?? "",
          stops: session?.planned_stops.join("\n") ?? "", planVersion: String(session?.plan_version ?? 0),
          location: kind === "arrive" ? nextPlace.slice(0, 200) : kind === "depart" ? herePlace : "",
          // Where its route stops is when it was over, as far as anybody can tell. Without a route the person says.
          at: kind === "end" && quiet && recordedTo ? timeBox(recordedTo) : "" }}
      />
    </DialogForm>
  );
  const tripDialog = (trip: Trip, mode: "start" | "finish", variant: "primary" | "secondary" = "primary") => (
    <TripWorkDialog key={`${mode}-${trip.id}`} trip={trip} vehicle={vehicleName(trip.machine_id)} last={lastReading(trip.machine_id)} records={mapOn} mode={mode} back={back} locale={locale} variant={variant} />
  );
  const directionsButton = (href: string | null, variant: "primary" | "secondary") =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant, fullWidth: true })}>
        <NavigateIcon aria-hidden /> {t("driveHub.directions", locale)} <ArrowUpRightIcon aria-hidden />
      </a>
    ) : null;
  const openButton = (href: string, label: string) => (
    <Link href={href} className={buttonVariants({ variant: "ghost", fullWidth: true })}>
      {label} <ChevronRightIcon aria-hidden />
    </Link>
  );

  // == Driving now ==================================================================================
  if (session) {
    const trip = onTrip;
    const route = tripRoute;
    const where = trip?.destination ?? session.destination;
    const finish = (variant: "primary" | "secondary") =>
      trip && trip.status === "underway" ? tripDialog(trip, "finish", variant) : driveForm("end", variant, t("road.finish", locale));
    const heading = fill(t(quiet ? "driveHub.stillDriving" : "driveHub.drivingTitle", locale), { vehicle: vehicleName(session.machine_id) });
    return (
      <section aria-labelledby="drive-hub" className={cn("flex flex-col gap-3 rounded-2xl border-2 bg-surface p-4 shadow-card", quiet ? "border-callout-warn-edge" : "border-brand-600")} data-drive-hub={quiet ? "quiet" : "driving"}>
        <div className="flex items-start gap-3">
          <span aria-hidden className="relative mt-1.5 flex size-3 shrink-0">
            {quiet ? null : <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-ok opacity-60" />}
            <span className={cn("relative inline-flex size-3 rounded-full", quiet ? "bg-status-due" : "bg-status-ok")} />
          </span>
          <div className="min-w-0">
            <h2 id="drive-hub" className="break-words text-lg font-bold leading-tight text-ink">
              {heading}
            </h2>
            <p className="mt-0.5 text-sm text-ink-muted">
              {keepWords([
                fill(t("driveHub.since", locale), { time: sinceTime(session.started_at, locale) }),
                where ? fill(t("driveHub.to", locale), { place: where }) : null,
                trip ? t("trips.titleOne", locale).replace("{n}", String(trip.number)) : null,
                route ? `${num(route.distance_m / 1000)} km` : null,
              ].filter(Boolean).join(" · "))}
            </p>
          </div>
        </div>
        {quiet ? (
          <>
            <p role="status" className="rounded-xl bg-callout-warn-bg px-3.5 py-2.5 text-sm text-callout-warn-ink">
              {fill(t("driveHub.quiet", locale), { time: sinceTime(heard ?? session.started_at, locale) })}
            </p>
            {finish("primary")}
          </>
        ) : null}
        {directionsButton(directions(trip, session.destination), quiet ? "secondary" : "primary")}
        {mapOn ? <RouteRecorder sessionId={session.id} ownerId={profile.id} labels={recorderLabels(locale)} /> : null}
        <div className={quiet ? "grid" : "grid grid-cols-2 gap-2"}>
          {driveForm(lastStop === "arrive" ? "depart" : "arrive", "secondary",
            t(lastStop === "arrive" ? "road.leaving" : "road.arrived", locale))}
          {quiet ? null : finish("secondary")}
        </div>
        {openButton(trip ? tripHref(trip.id) : driveHref(session.id), t(trip ? "driveHub.openTrip" : "driveHub.openDrive", locale))}
      </section>
    );
  }

  // == A trip for you ===============================================================================
  if (trips.length > 0) {
    const trip = trips[0];
    const route = routeOf.get(trip.id);
    const href = directions(trip, null);
    return (
      <section aria-labelledby="drive-hub" className="flex flex-col gap-3 rounded-2xl border border-sand-200 bg-surface p-4 shadow-card" data-drive-hub="trip">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="flex items-center justify-between gap-2">
            <span id="drive-hub" className="text-base font-bold text-ink">
              {t(trips.length === 1 ? "driveHub.yourTrip" : "road.nextTrip", locale)}
            </span>
            {trips.length > 1 && mapOn ? (
              <span className="shrink-0 rounded-full bg-surface-sunken px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                {t("road.moreTrips", locale).replace("{n}", String(trips.length - 1))}
              </span>
            ) : null}
          </p>
          <p className="text-sm font-medium text-ink-muted">
            {keepWords([
              t("trips.titleOne", locale).replace("{n}", String(trip.number)),
              vehicleName(trip.machine_id),
              trip.planned_start ? t("driveHub.starts", locale).replace("{time}", dateTime(trip.planned_start, locale)) : null,
            ].filter(Boolean).join(" · "))}
          </p>
          {/* Where it goes first, A to B as the planner and the map show it. */}
          <RouteLine from={trip.origin} to={trip.destination} size="lg" labels={{ from: t("trips.from", locale), to: t("trips.to", locale) }} />
          {route ? (
            <p className="text-sm font-semibold text-brand-ink">
              {keepWords([`${num(route.distance_m / 1000)} km`, tripDuration(route.duration_s, locale)].filter(Boolean).join(" · "))}
            </p>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {/* Alone (no place to give directions to), Start takes the whole row. */}
          <div className={href ? undefined : "col-span-2"}>{trip.status === "planned" ? tripDialog(trip, "start") : tripDialog(trip, "finish")}</div>
          {href ? directionsButton(href, "secondary") : null}
        </div>
        {mapOn ? (
          <Link href={tripHref(trip.id)} className={buttonVariants({ variant: "secondary", fullWidth: true })}>
            <RouteIcon aria-hidden /> {t(route ? "driveHub.seeRoute" : "driveHub.openTrip", locale)}
          </Link>
        ) : (
          openButton(tripHref(trip.id), t("driveHub.openTrip", locale))
        )}
        {driveForm("start", "secondary", t("driveHub.startOther", locale))}
      </section>
    );
  }

  // == Nothing to drive yet =========================================================================
  if (hideIdle) return null;
  // Nothing to choose from: a list to start driving would open empty. The driver's home says so itself.
  if (vehicles.length === 0) {
    if (back === "/driver") return null;
    return manage ? (
      <Link href="/machines/new" className={buttonVariants({ variant: "primary", size: "lg", fullWidth: true })}>
        <PlusIcon aria-hidden /> {t("machines.needOneTitle", locale)}
      </Link>
    ) : (
      <p className="text-sm text-ink-muted">{t("machines.firstRunTitleOther", locale)}. {t("machines.firstRunHintOther", locale)}</p>
    );
  }
  return (
    <section aria-labelledby="drive-hub" className="flex flex-col gap-2" data-drive-hub="idle">
      <h2 id="drive-hub" className="sr-only">{t("driveHub.notDriving", locale)}</h2>
      {driveForm("start", "primary", t("road.startDriving", locale), "lg")}
    </section>
  );
}
