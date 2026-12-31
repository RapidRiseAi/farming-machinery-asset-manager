import Link from "next/link";
import { notFound } from "next/navigation";

import { requireFarmRole, requireProfile } from "@/lib/auth";
import { summariseDrive, thinSegments } from "@/lib/drive";
import { stopVisits, type DrivingEvent } from "@/lib/driving";
import { num, minutesText } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { drivingDistance } from "@/lib/manual-driving";
import { shortAge } from "@/lib/map-freshness";
import { must, mustAll } from "@/lib/supabase/must";
import { readAll } from "@/lib/supabase/read-all";
import { createClient } from "@/lib/supabase/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ArrowUpRightIcon, ChevronRightIcon, NavigateIcon, WorkIcon } from "@/components/ui/icons";
import { RouteKey, SheetHeader } from "@/components/map/hub-ui";
import { SheetAt, ShowOnMap, directionsTo, type HubLine, type HubPin } from "@/components/map/map-stage";
import { addPeopleOnRecord } from "@/lib/people";
import { addVehiclesOnRecord } from "@/lib/trip-vehicles";
import { dateTag } from "@/lib/days";
import { keepWords } from "@/components/ui/keep-words";

/**
 * One drive, a panel of the map (27 Dec 2026, open request 45: "route histories"): the route the
 * phone recorded, drawn on the map from A (where it started) to B (where it ended, or where the
 * vehicle is now while it still drives), how far and how long, the stops, and the drive's own page
 * for its cost and every event. Who may see the drive at all is the row rules' answer.
 */
export const dynamic = "force-dynamic";

type Session = { id: string; farm_id: string; machine_id: string; driver_id: string; started_at: string; ended_at: string | null; start_km: number | null; end_km: number | null };
type Named = { id: string; name: string };

const clock = (value: string, locale: Lang) =>
  new Intl.DateTimeFormat(dateTag(locale), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" }).format(new Date(value));

export default async function MapDrivePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const profile = await requireProfile();
  const locale = profile.lang;
  const db = await createClient();
  const session = must(
    await db.from("driving_sessions").select("id, farm_id, machine_id, driver_id, started_at, ended_at, start_km, end_km").eq("id", id).maybeSingle(),
    "map:drive",
  ) as Session | null;
  if (!session) notFound();
  await requireFarmRole(session.farm_id, ["owner", "manager", "mechanic", "operator"], undefined, profile);

  const results = await Promise.all([
    db.rpc("driving_vehicles", { p_farm: session.farm_id }),
    db.rpc("driving_people", { p_farm: session.farm_id }),
    db.from("trips").select("id, number").eq("driving_session_id", id).maybeSingle(),
    db.rpc("driving_session_details", { p_sessions: [id] }),
  ]);
  mustAll(results, "map:drive-more");
  const [vehicleRes, peopleRes, tripRes, detailRes] = results;
  const positions = must(
    await readAll<{ lat: number; lng: number; recorded_at: string; speed_kmh: number | null }>(
      () => db.from("asset_positions").select("lat, lng, recorded_at, speed_kmh").eq("session_id", id).order("recorded_at"),
    ),
    "map:drive-positions",
  ) ?? [];
  // A vehicle sold since, or a driver who has left, still has its name on the drive.
  const vehicle = (await addVehiclesOnRecord(session.farm_id, new Map(((vehicleRes.data ?? []) as Named[]).map((v) => [v.id, v.name])), [session.machine_id])).get(session.machine_id) ?? "";
  const driver = (await addPeopleOnRecord(db, new Map(((peopleRes.data ?? []) as Named[]).map((p) => [p.id, p.name])), [session.driver_id])).get(session.driver_id) ?? "";
  const trip = (tripRes.data as { id: string; number: number } | null) ?? null;
  const detail = ((detailRes.data ?? []) as { stop_events: DrivingEvent[] }[])[0];
  const visits = stopVisits(detail?.stop_events ?? []);

  const summary = summariseDrive(positions.map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at, speed: p.speed_kmh })));
  const drawn = thinSegments(summary.segments);
  const running = !session.ended_at;
  // Nothing recorded on this drive: the map shows where this vehicle was last seen, not the routes of the others.
  const seen = drawn.length > 0 ? null : must(
    await db.from("asset_positions").select("lat, lng, recorded_at").eq("machine_id", session.machine_id).order("recorded_at", { ascending: false }).limit(1).maybeSingle(),
    "map:drive-last-seen",
  ) as { lat: number; lng: number; recorded_at: string } | null;
  const first = drawn[0]?.[0];
  const last = drawn.at(-1)?.at(-1);

  // == The map: the route as driven, where it started and where it ended (or where it is now) =======
  const pins: HubPin[] = [
    ...(seen ? [{ id: session.machine_id, lat: seen.lat, lng: seen.lng, label: vehicle, detail: driver, tone: "old" as const, href: `/machines/${session.machine_id}`, openLabel: t("map.openVehicle", locale), age: shortAge(seen.recorded_at, new Date(), locale) }] : []),
    ...(first ? [{ id: "drive-start", lat: first[1], lng: first[0], label: "A", detail: t("routes.start", locale), tone: "stop" as const }] : []),
    ...(last && running
      ? [{ id: session.machine_id, lat: last[1], lng: last[0], label: vehicle, detail: driver, tone: "live" as const, href: `/machines/${session.machine_id}`, openLabel: t("map.openVehicle", locale), age: summary.lastAt ? shortAge(summary.lastAt, new Date(), locale) : undefined }]
      : last ? [{ id: "drive-end", lat: last[1], lng: last[0], label: "B", detail: t("routes.end", locale), tone: "stop" as const }] : []),
  ];
  const lines: HubLine[] = drawn.map((coords, i) => ({ id: `drive-${id}-${i}`, kind: "driven" as const, coords }));

  const km = summary.km != null && summary.km > 0 ? summary.km : drivingDistance(session.start_km, session.end_km);
  const minutes = summary.firstAt && summary.lastAt
    ? Math.round((Date.parse(summary.lastAt) - Date.parse(summary.firstAt)) / 60_000)
    : session.ended_at ? Math.round((Date.parse(session.ended_at) - Date.parse(session.started_at)) / 60_000) : null;
  const drivenText = km != null
    ? `${t("road.drivenKm", locale).replace("{km}", num(Math.round(km * 10) / 10))}${minutes != null && minutes >= 0 ? ` · ${minutesText(minutes, locale)}` : ""}`
    : null;
  const mine = session.driver_id === profile.id;
  const buttons = [
    // Your own drive is driven from your driving card (Directions, Record my route, Arrived, Finish).
    running && mine ? (
      <Link key="yours" href="/map" className={buttonVariants({ variant: "primary", fullWidth: true })}>{t("road.yourDriving", locale)}</Link>
    ) : running && last ? (
      <a key="to" href={directionsTo({ lat: last[1], lng: last[0] })} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "primary", fullWidth: true })}>
        <NavigateIcon aria-hidden /> {t("driveHub.directions", locale)} <ArrowUpRightIcon aria-hidden />
      </a>
    ) : null,
    trip ? (
      <Link key="trip" href={`/map/trips/${trip.id}`} className={buttonVariants({ variant: "secondary", fullWidth: true })}>
        <WorkIcon aria-hidden /> {t("drive.tripNo", locale).replace("{n}", String(trip.number))}
      </Link>
    ) : null,
  ].filter(Boolean);

  return (
    <>
      <SheetAt size="peek" />
      {/* A vehicle never seen anywhere: the map keeps showing the fleet rather than going blank. */}
      {pins.length + lines.length > 0 ? <ShowOnMap pins={pins} lines={lines} /> : null}
      <SheetHeader
        title={vehicle || t("road.drive", locale)}
        sub={driver || undefined}
        back={{ href: running ? "/map" : "/map/history", label: t("road.back", locale) }}
        aside={running ? <Badge tone="ok">{t("road.drivingNowBadge", locale)}</Badge> : null}
      />
      <div className="flex flex-col gap-3">
        {drawn.length > 0 ? (
          <RouteKey driven={drivenText} />
        ) : (
          <p className="rounded-xl bg-surface-sunken px-3.5 py-2.5 text-sm text-ink-muted">
            {drivenText ? `${drivenText}. ` : ""}{t("road.noRouteRecorded", locale)}
          </p>
        )}
        <p className="text-sm text-ink-muted">
          {keepWords([
            t("road.started", locale).replace("{time}", clock(session.started_at, locale)),
            session.ended_at ? t("road.ended", locale).replace("{time}", clock(session.ended_at, locale)) : t("road.stillDriving", locale),
            visits.length > 0 ? t(visits.length === 1 ? "road.oneStop" : "road.stops", locale).replace("{n}", String(visits.length)) : null,
          ].filter(Boolean).join(" · "))}
        </p>
        {buttons.length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            {buttons.map((button, i) => (
              // One button takes the whole row; two share it.
              <div key={i} className={buttons.length === 1 ? "col-span-2" : undefined}>{button}</div>
            ))}
          </div>
        ) : null}
        <Link href={`/driver/activity/${session.id}`} className={buttonVariants({ variant: "ghost", fullWidth: true })}>
          {t("road.allDetails", locale)} <ChevronRightIcon aria-hidden />
        </Link>
      </div>
    </>
  );
}
