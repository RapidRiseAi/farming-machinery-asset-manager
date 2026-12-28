import Link from "next/link";
import { notFound } from "next/navigation";
import { stopVisits, type DrivingEvent } from "@/lib/driving";
import { requireFarmRole, requireProfile } from "@/lib/auth";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { centsPerLitreFrom, driveCost, isStaleDrive, litresPerKmFrom, summariseDrive, thinSegments, upkeepCentsPerKmFrom } from "@/lib/drive";
import { mapsAvailable } from "@/lib/features";
import { num, todayLocal } from "@/lib/format";
import { rands } from "@/lib/money";
import { t, type Lang } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { must } from "@/lib/supabase/must";
import { readAll } from "@/lib/supabase/read-all";
import { createClient } from "@/lib/supabase/server";
import { addDaysYmd } from "@/lib/analytics";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogForm } from "@/components/ui/dialog-form";
import { Disclosure } from "@/components/ui/disclosure";
import { InfoTip } from "@/components/ui/info-tip";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { FleetMap, type MapLine, type MapMarker } from "@/components/map/fleet-map";
import { ManualDriveForm } from "@/components/manual-drive-form";
import { saveManualActivity } from "../actions";
import { cn } from "@/components/ui/cn";

/**
 * One drive, afterwards (3 Dec 2026): the route the phone recorded, how far and how long, and what
 * it cost to run the vehicle that far. The founder's 260 km drive of 30 November recorded every
 * position and was shown nowhere; the list only printed typed odometer readings.
 *
 * Positions are read whole (they pass a thousand within minutes) and thinned only for drawing;
 * distances are measured on all of them. The cost is shown only to people who may see costs.
 */
export const dynamic = "force-dynamic";

type Session = {
  id: string; farm_id: string; machine_id: string; driver_id: string; started_at: string; ended_at: string | null;
  destination: string | null; start_km: number | null; end_km: number | null; planned_stops: string[]; plan_version: number;
};
type Person = { id: string; name: string };

const dateTime = (value: string, locale: Lang) =>
  new Intl.DateTimeFormat(locale.startsWith("af") ? "af-ZA" : "en-ZA", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg",
  }).format(new Date(value));

/** "2026-11-30T05:59" in South African time, for a datetime-local field. */
const localInput = (value: string) => {
  const d = new Date(Date.parse(value) + 2 * 3600 * 1000);
  return d.toISOString().slice(0, 16);
};

function minutesText(minutes: number, locale: Lang): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? t("drive.hm", locale).replace("{h}", String(h)).replace("{m}", String(m)) : t("drive.m", locale).replace("{m}", String(m));
}

export default async function DrivePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const profile = await requireProfile();
  const locale = profile.lang;
  const db = await createClient();

  const session = must(
    await db.from("driving_sessions")
      .select("id, farm_id, machine_id, driver_id, started_at, ended_at, destination, start_km, end_km, planned_stops, plan_version")
      .eq("id", id).maybeSingle(),
    "drive:session",
  ) as Session | null;
  if (!session) notFound();
  const farm = session.farm_id;
  const { role } = await requireFarmRole(farm, ["owner", "manager", "mechanic", "operator"], undefined, profile);
  // Who may see this drive at all is the row rules' answer (the read above); a person who may see
  // the drive but not where it went gets no positions back, and so no route.
  const manage = role === "owner" || role === "manager";

  const [mapOn, costsVisible, vehicles, people, trip, positions, machine, details] = await Promise.all([
    mapsAvailable(farm, profile),
    canViewFarmCosts(db, farm),
    db.rpc("driving_vehicles", { p_farm: farm }),
    db.rpc("driving_people", { p_farm: farm }),
    db.from("trips").select("id, number").eq("driving_session_id", id).maybeSingle(),
    readAll<{ id: string; lat: number; lng: number; recorded_at: string; speed_kmh: number | null }>(
      () => db.from("asset_positions").select("id, lat, lng, recorded_at, speed_kmh").eq("session_id", id).order("recorded_at"),
    ),
    db.from("machines").select("id, name, meter_type").eq("id", session.machine_id).maybeSingle(),
    db.rpc("driving_session_details", { p_sessions: [id] }),
  ]);
  const detail = ((must(details, "drive:details") ?? []) as { session_id: string; stop_events: DrivingEvent[]; recent_events: DrivingEvent[] }[])[0];
  const visits = stopVisits(detail?.stop_events ?? []);
  const timeline = detail?.recent_events ?? [];
  const machines = (must(vehicles, "drive:vehicles") ?? []) as Person[];
  const drivers = (must(people, "drive:people") ?? []) as Person[];
  const linked = must(trip, "drive:trip") as { id: string; number: number } | null;
  const vehicle = must(machine, "drive:machine") as { id: string; name: string; meter_type: string } | null;
  const points = (must(positions, "drive:positions") ?? []).map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at, speed: p.speed_kmh }));
  const summary = summariseDrive(points);

  // What a km cost this vehicle, from its own records. Only for people who may see money.
  let cost: ReturnType<typeof driveCost> | null = null;
  if (costsVisible && vehicle && summary.km != null) {
    const since = addDaysYmd(todayLocal(), -365);
    const [fuel, costs, readings] = await Promise.all([
      db.from("fuel_issues_visible").select("id, date, litres, meter_reading, cost_cents").eq("machine_id", vehicle.id).is("deleted_at", null).order("date", { ascending: false }).limit(200),
      readAll<{ id: string; type: string; amount_cents: number | null; occurred_on: string | null }>(
        () => db.from("cost_entries").select("id, type, amount_cents, occurred_on").eq("machine_id", vehicle.id).is("deleted_at", null).gte("occurred_on", since),
      ),
      db.from("meter_readings").select("reading, reading_date").eq("machine_id", vehicle.id).is("deleted_at", null).gte("reading_date", since).order("reading_date").limit(1000),
    ]);
    const fills = (must(fuel, "drive:fuel") ?? []) as { id: string; date: string; litres: number | null; meter_reading: number | null; cost_cents: number | null }[];
    cost = driveCost(summary.km, {
      litresPerKm: litresPerKmFrom(fills, vehicle.meter_type),
      centsPerLitre: centsPerLitreFrom(fills),
      upkeepCentsPerKm: vehicle.meter_type === "km"
        ? upkeepCentsPerKmFrom(must(costs, "drive:costs") ?? [], (must(readings, "drive:readings") ?? []) as { reading: number; reading_date: string }[], since)
        : null,
    });
  }

  const name = (list: Person[], who: string) => list.find((p) => p.id === who)?.name ?? "";
  const lastHeard = summary.lastAt ?? session.started_at;
  const stale = !session.ended_at && isStaleDrive(lastHeard, session.started_at);
  const elapsedMin = summary.firstAt && summary.lastAt ? Math.round((Date.parse(summary.lastAt) - Date.parse(summary.firstAt)) / 60_000) : null;

  const drawn = thinSegments(summary.segments);
  const lines: MapLine[] = drawn.map((coords, i) => ({ id: `driven-${i}`, kind: "driven", coords }));
  const ends: MapMarker[] = [];
  const first = drawn[0]?.[0];
  const last = drawn.at(-1)?.at(-1);
  if (first) ends.push({ id: "start", lat: first[1], lng: first[0], title: t("routes.start", locale), detail: summary.firstAt ? dateTime(summary.firstAt, locale) : "", kind: "stop" });
  if (last) ends.push({ id: "end", lat: last[1], lng: last[0], title: t("routes.end", locale), detail: summary.lastAt ? dateTime(summary.lastAt, locale) : "", kind: "stop" });

  const endForm = !session.ended_at ? (
    <DialogForm trigger={t("driving.end", locale)} title={t("driving.end", locale)} closeLabel={t("ui.close", locale)} triggerVariant={stale ? "primary" : "secondary"}>
      <ManualDriveForm
        key={`${profile.id}:${farm}:${session.id}:end`}
        context={{ farm, kind: "end", session: session.id }}
        user={profile.id} locale={locale} manage={manage} vehicles={machines} drivers={drivers} mapOn={mapOn} save={saveManualActivity}
        initial={{
          machine: session.machine_id, driver: session.driver_id, destination: session.destination ?? "",
          stops: session.planned_stops.join("\n"), planVersion: String(session.plan_version ?? 0),
          // A forgotten drive ends when it last moved, not three days later.
          ...(stale && manage ? { at: localInput(lastHeard) } : {}),
        }}
      />
    </DialogForm>
  ) : null;

  // Figures stand on the card itself (5 Dec 2026), as a workout summary does: the two that
  // answer "how far and how long" large, the rest small under a hairline. Each sat in its own
  // filled box inside the card, six boxes in a box.
  const stat = (label: string, value: string, tip?: string, hero = false) => (
    <div key={label} className="min-w-0">
      <dt className="flex items-center gap-1 text-xs font-medium text-ink-muted">
        {label}
        {tip ? <InfoTip>{tip}</InfoTip> : null}
      </dt>
      <dd className={hero ? "mt-0.5 text-3xl font-semibold tabular-nums tracking-tight text-ink" : "mt-0.5 text-base font-semibold tabular-nums text-ink"}>{value}</dd>
    </div>
  );

  // Only what was recorded: a drive without a tracked route showed six dashes (28 Dec 2026).
  const heroStats = [
    summary.km != null ? stat(t("drive.distance", locale), `${num(Math.round(summary.km * 10) / 10)} km`, t("drive.distanceTip", locale), true) : null,
    elapsedMin != null ? stat(t("drive.time", locale), minutesText(elapsedMin, locale), undefined, true) : null,
  ].filter((x) => x !== null);
  const smallStats = [
    summary.points > 1 ? stat(t("drive.moving", locale), minutesText(summary.movingMinutes, locale)) : null,
    summary.avgKmh != null ? stat(t("drive.avgSpeed", locale), `${Math.round(summary.avgKmh)} km/h`) : null,
    summary.maxKmh != null ? stat(t("drive.topSpeed", locale), `${Math.round(summary.maxKmh)} km/h`) : null,
    session.start_km != null && session.end_km != null
      ? stat(t("drive.odometer", locale), `${num(session.end_km - session.start_km)} km`, t("drive.odometerTip", locale))
      : null,
  ].filter((x) => x !== null);

  return (
    <PageContainer>
      <PageHeader
        back={{ href: "/driver/activity", label: t("drive.back", locale) }}
        title={`${vehicle?.name ?? name(machines, session.machine_id)}`}
        meta={`${name(drivers, session.driver_id)} · ${dateTime(session.started_at, locale)}${session.ended_at ? "" : ` · ${t("drive.running", locale)}`}`}
        lead={t("drive.about", locale)}
      />

      {stale ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-callout-warn-edge bg-callout-warn-bg p-4 text-callout-warn-ink">
          <p className="font-semibold">{t("drive.stale", locale).replace("{time}", dateTime(lastHeard, locale))}</p>
          <p className="text-sm">{t("drive.staleHint", locale)}</p>
          <div>{endForm}</div>
        </div>
      ) : null}

      <Card>
        {summary.km != null && mapOn ? (
          <>
            <FleetMap markers={ends} lines={lines} size="card" twoFingers={t("map.twoFingers", locale)} ctrlScroll={t("map.ctrlScroll", locale)} />
            {/* The whole screen for this drive, laid out as the map is (27 Dec 2026). */}
            <Link href={`/map/drives/${session.id}`} className={buttonVariants({ variant: "secondary", fullWidth: true, className: "mt-3" })}>
              {t("drive.fullMap", locale)}
            </Link>
          </>
        ) : summary.km == null ? (
          <div className="flex flex-col gap-1">
            <p className="font-medium text-ink">{t("drive.noRoute", locale)}</p>
            <p className="text-sm text-ink-muted">{t("drive.noRouteHint", locale)}</p>
          </div>
        ) : null}
        {heroStats.length > 0 ? <dl className="mt-4 grid grid-cols-2 gap-4">{heroStats}</dl> : null}
        {smallStats.length > 0 ? (
          <dl className={cn("mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4", heroStats.length > 0 && "border-t border-edge-soft pt-4")}>{smallStats}</dl>
        ) : null}
        {summary.gaps > 0 ? <p className="mt-2 text-sm text-ink-muted">{t("drive.gaps", locale).replace("{n}", String(summary.gaps))}</p> : null}
      </Card>

      {costsVisible ? (
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="flex items-center gap-1">
              {t("drive.cost", locale)}
              <InfoTip>{t("drive.costTip", locale)}</InfoTip>
            </CardTitle>
          </CardHeader>
          {cost?.totalCents != null ? (
            <dl className="flex flex-col divide-y divide-edge-soft">
              <div className="flex items-baseline justify-between py-2">
                <dt className="font-semibold text-ink">{t("drive.total", locale)}</dt>
                <dd className="text-xl font-bold tabular-nums text-ink">≈ {rands(cost.totalCents)}</dd>
              </div>
              {cost.fuelCents != null ? (
                <div className="flex items-baseline justify-between py-2 text-sm">
                  <dt className="text-ink-muted">{t("drive.fuel", locale)}</dt>
                  <dd className="tabular-nums text-ink">{rands(cost.fuelCents)} · {num(Math.round((cost.fuelLitres ?? 0) * 10) / 10)} L</dd>
                </div>
              ) : null}
              {cost.upkeepCents != null ? (
                <div className="flex items-baseline justify-between py-2 text-sm">
                  <dt className="text-ink-muted">{t("drive.upkeep", locale)}</dt>
                  <dd className="tabular-nums text-ink">{rands(cost.upkeepCents)}</dd>
                </div>
              ) : null}
            </dl>
          ) : (
            <p className="text-sm text-ink-muted">{summary.km == null ? t("drive.costNoRoute", locale) : t("drive.costNone", locale)}</p>
          )}
        </Card>
      ) : null}

      {visits.length > 0 ? (
        <Card>
          <CardHeader><CardTitle as="h2">{t("drive.stops", locale)}</CardTitle></CardHeader>
          <ol className="flex flex-col divide-y divide-edge-soft">
            {visits.map((v, i) => (
              <li key={i} className="py-2">
                <p className="font-medium text-ink">{v.location}</p>
                <p className="text-sm text-ink-muted">
                  {dateTime(v.arrived, locale)} → {v.departed ? dateTime(v.departed, locale) : t("driving.stillHere", locale)} · {v.minutes} {t("driving.minutes", locale)}
                </p>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
      {timeline.length > 0 ? (
        <Disclosure summary={t("driving.history", locale)}>
          <ol className="flex flex-col gap-3">
            {timeline.map((e) => (
              <li key={e.id} className="border-l-2 border-sand-200 pl-3">
                <p className="font-medium">
                  {t(`driving.${e.kind}`, locale)} · {dateTime(e.occurred_at, locale)}{e.location ? ` · ${e.location}` : ""}
                </p>
                <p className="text-sm text-ink-muted">
                  {t(`driving.source.${e.source}`, locale)}{e.recorded_by ? ` · ${name(drivers, e.recorded_by)}` : ""} · {t("driving.recorded", locale)} {dateTime(e.recorded_at, locale)}
                </p>
                {e.notes ? <p>{e.notes}</p> : null}
                {e.odometer_km != null ? <p>{t("manualDrive.km", locale)}: {e.odometer_km}</p> : null}
              </li>
            ))}
          </ol>
        </Disclosure>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {linked ? (
          <Link href={mapOn ? `/map/trips/${linked.id}` : `/trips/${linked.id}`} className={buttonVariants({ variant: "secondary" })}>
            {t("routes.openTrip", locale).replace("{n}", String(linked.number))}
          </Link>
        ) : null}
        {!stale ? endForm : null}
      </div>
    </PageContainer>
  );
}
