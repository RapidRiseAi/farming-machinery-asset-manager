import Link from "next/link";

import type { Profile } from "@/lib/auth";
import { effectiveFarmRole, farmAllows } from "@/lib/auth";
import { mapsAvailable } from "@/lib/features";
import { t, type Lang } from "@/lib/i18n";
import { moduleOn } from "@/lib/modules";
import { num } from "@/lib/format";
import { googleMapsLink, googleMapsToPlace, type Stop } from "@/lib/routing/links";
import { createClient } from "@/lib/supabase/server";
import { soft } from "@/lib/supabase/must";
import { buttonVariants } from "@/components/ui/button";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { ArrowUpRightIcon, PinIcon } from "@/components/ui/icons";
import { ManualDriveForm } from "@/components/manual-drive-form";
import { RouteRecorder } from "@/components/map/route-recorder";
import { recorderLabels } from "@/components/map/recorder-labels";
import { saveManualActivity } from "@/app/(app)/driver/activity/actions";
import { finishTrip, startTrip } from "@/app/(app)/trips/actions";

/**
 * "Your driving" (26 Dec 2026, the founder: "the drivers' start driving workflow isn't intuitive and
 * it's hard to understand how to use it and what it's for and how to choose a trip or start one or
 * get the route"). One card, the same on the map, the driver's home and Driver activity, that shows
 * the one thing to do next:
 *
 *   driving now ......... where to, Directions (Google Maps), record the route, Arrived or Leaving,
 *                         and Finish (the trip's own finish when the drive belongs to a trip)
 *   a trip for you ...... where it goes, how far and how long, Start (one tap, the odometer if you
 *                         have it) and Directions
 *   nothing ............. what a drive is for, and Start a drive
 *
 * Read with the person's own session: row security decides what is theirs. Shown where driver
 * activity is on for the business; `quiet` hides the "nothing" card (the map, for an owner who is
 * not driving).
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
  opening_reading: number | null;
  driving_session_id: string | null;
};
type TripRoute = { trip_id: string; waypoints: Stop[]; distance_m: number; duration_s: number | null };
type Person = { id: string; name: string };

const time = (value: string, locale: Lang) =>
  new Intl.DateTimeFormat(locale.startsWith("af") ? "af-ZA" : "en-ZA", {
    weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg",
  }).format(new Date(value));

function duration(seconds: number | null, locale: Lang): string | null {
  if (seconds == null || seconds <= 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h > 0 ? t("routes.hoursMinutes", locale).replace("{h}", String(h)).replace("{m}", String(m)) : t("routes.minutes", locale).replace("{m}", String(m));
}

export async function DriveHub({
  profile, farmId, back, quiet = false,
}: {
  profile: Profile;
  farmId: string | null;
  /** Where the card sits: start and finish come back here. */
  back: "/map" | "/driver" | "/driver/activity";
  quiet?: boolean;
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
      ? supabase.from("trips").select("id,number,status,machine_id,origin,destination,planned_start,opening_reading,driving_session_id")
          .eq("farm_id", farmId).eq("driver_id", profile.id).in("status", ["planned", "underway"]).is("deleted_at", null)
          .order("planned_start", { ascending: true, nullsFirst: false }).limit(5)
      : Promise.resolve({ data: [], error: null }),
    supabase.rpc("driving_vehicles", { p_farm: farmId }),
    supabase.rpc("driving_people", { p_farm: farmId }),
  ]);
  // A card that cannot be read is left out rather than shown wrong; the page goes on.
  const session = ((soft(sessionRes, "drive-hub:session") as Session[] | null) ?? [])[0] ?? null;
  const trips = (soft(tripRes, "drive-hub:trips") as Trip[] | null) ?? [];
  const vehicles = (soft(vehicleRes, "drive-hub:vehicles") as Person[] | null) ?? [];
  const drivers = (soft(peopleRes, "drive-hub:people") as Person[] | null) ?? [];
  const vehicleName = (id: string) => vehicles.find((v) => v.id === id)?.name ?? "";

  const tripIds = trips.map((x) => x.id);
  const routes = tripIds.length
    ? ((soft(await supabase.from("trip_routes").select("trip_id,waypoints,distance_m,duration_s").in("trip_id", tripIds), "drive-hub:routes") as TripRoute[] | null) ?? [])
    : [];
  const routeOf = new Map(routes.map((r) => [r.trip_id, r]));
  const directions = (trip: Trip | null, destination: string | null) => {
    const route = trip ? routeOf.get(trip.id) : undefined;
    return (route ? googleMapsLink(route.waypoints) : null) ?? googleMapsToPlace(trip?.destination ?? destination);
  };

  let lastStop: "arrive" | "depart" | null = null;
  if (session) {
    const detail = soft(await supabase.rpc("driving_session_details", { p_sessions: [session.id] }), "drive-hub:events") as
      { stop_events: { kind: string }[] }[] | null;
    const kinds = (detail?.[0]?.stop_events ?? []).map((e) => e.kind).filter((k) => k === "arrive" || k === "depart");
    lastStop = (kinds.at(-1) as "arrive" | "depart" | undefined) ?? null;
  }

  const close = t("ui.close", locale);
  const cancel = t("common.cancel", locale);
  const driveForm = (kind: "start" | "arrive" | "depart" | "end", variant: "primary" | "secondary", label?: string) => (
    <DialogForm
      key={kind}
      trigger={label ?? t(`driving.${kind}`, locale)}
      title={t(`driving.${kind}`, locale)}
      closeLabel={close}
      triggerVariant={variant}
      triggerFullWidth
    >
      <ManualDriveForm
        key={`${profile.id}:${farmId}:${session?.id ?? "new"}:${kind}`}
        context={{ farm: farmId, kind, session: session?.id ?? null }} user={profile.id} locale={locale}
        manage={manage} vehicles={vehicles} drivers={drivers} mapOn={mapOn} save={saveManualActivity}
        initial={{ machine: session?.machine_id ?? "", driver: profile.id, destination: session?.destination ?? "",
          stops: session?.planned_stops.join("\n") ?? "", planVersion: String(session?.plan_version ?? 0) }}
      />
    </DialogForm>
  );
  const tripDialog = (trip: Trip, mode: "start" | "finish") => (
    <DialogForm
      key={`${mode}-${trip.id}`}
      trigger={t(mode === "start" ? "trips.start" : "trips.finish", locale)}
      triggerVariant="primary"
      triggerFullWidth
      title={t(mode === "start" ? "trips.start" : "trips.finish", locale)}
      description={`${t("trips.titleOne", locale).replace("{n}", String(trip.number))} · ${vehicleName(trip.machine_id)}`}
      closeLabel={close}
      size="md"
    >
      <form action={mode === "start" ? startTrip : finishTrip}>
        <input type="hidden" name="id" value={trip.id} />
        <input type="hidden" name="back" value={back} />
        <DialogFields columns={1}>
          {mode === "start" ? <p className="text-sm text-sand-700">{t("driveHub.startExplain", locale)}</p> : null}
          <Field
            label={t(mode === "start" ? "trips.openingReading" : "trips.closingReading", locale)}
            htmlFor={`dh_${mode}_${trip.id}`}
            required={mode === "finish" && trip.opening_reading != null}
            hint={t(mode === "start" ? "driveHub.readingOptional" : "trips.closingReadingHint", locale)}
          >
            <Input id={`dh_${mode}_${trip.id}`} name="reading" inputMode="decimal" required={mode === "finish" && trip.opening_reading != null} />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={cancel}>
          <SubmitButton variant="primary">{t(mode === "start" ? "trips.start" : "trips.finish", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
  const directionsButton = (href: string | null) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "primary", size: "lg", fullWidth: true })}>
        <PinIcon aria-hidden /> {t("driveHub.directions", locale)} <ArrowUpRightIcon aria-hidden />
      </a>
    ) : null;

  // == Driving now ==================================================================================
  if (session) {
    const trip = trips.find((x) => x.driving_session_id === session.id) ?? null;
    const route = trip ? routeOf.get(trip.id) : undefined;
    const where = trip?.destination ?? session.destination;
    return (
      <section aria-labelledby="drive-hub" className="flex flex-col gap-3 rounded-2xl border-2 border-brand-600 bg-surface p-4 shadow-card">
        <div className="flex items-start gap-3">
          <span aria-hidden className="relative mt-1.5 flex size-3 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-ok opacity-60" />
            <span className="relative inline-flex size-3 rounded-full bg-status-ok" />
          </span>
          <div className="min-w-0">
            <h2 id="drive-hub" className="text-lg font-bold text-ink">
              {t("driveHub.drivingTitle", locale).replace("{vehicle}", vehicleName(session.machine_id))}
            </h2>
            <p className="text-sm text-ink-muted">
              {[
                t("driveHub.since", locale).replace("{time}", time(session.started_at, locale)),
                where ? t("driveHub.to", locale).replace("{place}", where) : null,
                trip ? t("trips.titleOne", locale).replace("{n}", String(trip.number)) : null,
                route ? `${num(route.distance_m / 1000)} km` : null,
              ].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        {directionsButton(directions(trip, session.destination))}
        {mapOn ? <RouteRecorder sessionId={session.id} ownerId={profile.id} labels={recorderLabels(locale)} /> : null}
        <div className="grid grid-cols-2 gap-2">
          {driveForm(lastStop === "arrive" ? "depart" : "arrive", "secondary",
            t(lastStop === "arrive" ? "driveHub.leaving" : "driveHub.arrived", locale))}
          {trip && trip.status === "underway" ? tripDialog(trip, "finish") : driveForm("end", "secondary")}
        </div>
        <p className="text-xs text-ink-muted">{t("driveHub.drivingHint", locale)}</p>
        <Link href={trip ? `/trips/${trip.id}` : `/driver/activity/${session.id}`} className="text-sm font-medium text-brand-ink underline">
          {t(trip ? "driveHub.openTrip" : "driveHub.openDrive", locale)}
        </Link>
      </section>
    );
  }

  // == A trip for you ===============================================================================
  if (trips.length > 0) {
    return (
      <section aria-labelledby="drive-hub" className="flex flex-col gap-3">
        <h2 id="drive-hub" className="section-mark text-lg font-bold tracking-tight text-ink">
          {t(trips.length === 1 ? "driveHub.yourTrip" : "driveHub.yourTrips", locale)}
        </h2>
        {trips.map((trip) => {
          const route = routeOf.get(trip.id);
          return (
            <article key={trip.id} className="flex flex-col gap-3 rounded-2xl border border-sand-200 bg-surface p-4 shadow-card">
              <div className="min-w-0">
                <p className="text-lg font-semibold text-ink">
                  {trip.destination
                    ? t("driveHub.to", locale).replace("{place}", trip.destination)
                    : t("trips.titleOne", locale).replace("{n}", String(trip.number))}
                </p>
                <p className="text-sm text-ink-muted">
                  {[
                    t("trips.titleOne", locale).replace("{n}", String(trip.number)),
                    vehicleName(trip.machine_id),
                    trip.origin ? t("driveHub.from", locale).replace("{place}", trip.origin) : null,
                    trip.planned_start ? t("driveHub.starts", locale).replace("{time}", time(trip.planned_start, locale)) : null,
                  ].filter(Boolean).join(" · ")}
                </p>
                {route ? (
                  <p className="mt-1 text-sm font-medium text-ink">
                    {[`${num(route.distance_m / 1000)} km`, duration(route.duration_s, locale)].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {trip.status === "planned" ? tripDialog(trip, "start") : tripDialog(trip, "finish")}
                {(() => {
                  const href = directions(trip, null);
                  return href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "secondary", size: "lg", fullWidth: true })}>
                      {t("driveHub.directions", locale)}
                    </a>
                  ) : null;
                })()}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {mapOn && route ? <Link href={`/map?trip=${trip.id}`} className="font-medium text-brand-ink underline">{t("driveHub.seeRoute", locale)}</Link> : null}
                <Link href={`/trips/${trip.id}`} className="font-medium text-brand-ink underline">{t("driveHub.openTrip", locale)}</Link>
              </div>
            </article>
          );
        })}
        <p className="text-xs text-ink-muted">{t("driveHub.noTripHint", locale)}</p>
        <div className="max-w-xs">{driveForm("start", "secondary", t("driveHub.startOther", locale))}</div>
      </section>
    );
  }

  // == Nothing to drive yet =========================================================================
  if (quiet) return null;
  return (
    <section aria-labelledby="drive-hub" className="flex flex-col gap-2 rounded-2xl border border-sand-200 bg-surface p-4 shadow-card">
      <h2 id="drive-hub" className="text-lg font-bold text-ink">{t("driveHub.notDriving", locale)}</h2>
      <p className="text-sm text-ink-muted">{t("driveHub.whatFor", locale)}</p>
      {driveForm("start", "primary", t("driveHub.startDrive", locale))}
      {tripsOn ? <p className="text-xs text-ink-muted">{t("driveHub.tripsAppearHere", locale)}</p> : null}
    </section>
  );
}
