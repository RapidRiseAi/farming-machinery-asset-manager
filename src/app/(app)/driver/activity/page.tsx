import Link from "next/link";
import { redirect } from "next/navigation";
import { currentFarmId, requireFarmRole, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { COMPANY } from "@/lib/legal";
import { stopVisits, type DrivingEvent } from "@/lib/driving";
import { isStaleDrive, forgottenAfter, lastHeard } from "@/lib/drive";
import { num, dateTime, minutesText } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";
import { DialogForm } from "@/components/ui/dialog-form";
import { Disclosure } from "@/components/ui/disclosure";
import { ChevronRightIcon } from "@/components/ui/icons";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { RouteRecorder } from "@/components/map/route-recorder";
import { recorderLabels } from "@/components/map/recorder-labels";
import { mapsAvailable } from "@/lib/features";
import { saveManualActivity } from "./actions";
import { ManualDriveForm } from "@/components/manual-drive-form";
import { drivingDistance, type ManualDriveContext, type DriveVehicle } from "@/lib/manual-driving";
import { isUuid } from "@/lib/ids";
import { DriveHub } from "@/components/driving/drive-hub";
import { Flash } from "@/components/ui/flash";
import { addPeopleOnRecord } from "@/lib/people";
import { addVehiclesOnRecord } from "@/lib/trip-vehicles";
import { timeBox } from "@/lib/days";

/**
 * Drives (3 Dec 2026, rebuilt from the founder's "the driver or route page feels cluttered"):
 *   - Driving now: each running drive with what the person does next (record the route, arrive,
 *     leave, end), and a plain "still driving?" when nothing has been heard for three hours: a
 *     drive left open ran for three days on 30 November.
 *   - Past drives: one tappable row each, with the distance the route recorded and how long it
 *     took. Everything else (the map, the cost, stops and the full history) is on the drive's own
 *     page, /driver/activity/[id].
 * Times are South African; the note that said so lives behind the title's ⓘ.
 */

type Person = { id: string; name: string };
type Session = {
  id: string;
  machine_id: string;
  driver_id: string;
  started_at: string;
  ended_at: string | null;
  destination: string | null;
  planned_stops: string[];
  plan_version: number;
  start_km: number | null;
  end_km: number | null;
};
type Route = { session_id: string; points: number; km: number | string; first_at: string | null; last_at: string | null };

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ farm?: string; machine?: string; driver?: string; page?: string; error?: string; saved?: string }>;
}) {
  const raw = await searchParams;
  // Filters only when they are ids: a stale or hand-edited `?driver=` or `?machine=` shows
  // the unfiltered list, as it did before reads failed loudly on Postgres's refusal.
  const sp = {
    ...raw,
    driver: isUuid(raw.driver) ? raw.driver : undefined,
    machine: isUuid(raw.machine) ? raw.machine : undefined,
  };
  const profile = await requireProfile();
  const farm = sp.farm || (await currentFarmId(profile));
  if (!farm) redirect("/home");
  const { role } = await requireFarmRole(farm, ["owner", "manager", "mechanic", "operator"], undefined, profile);
  const manage = role === "owner" || role === "manager";
  const locale = profile.lang;
  const mapOn = await mapsAvailable(farm, profile);
  const db = await createClient();
  const page = Math.max(0, Math.min(10000, Number.parseInt(sp.page ?? "0", 10) || 0));
  const columns = "id,machine_id,driver_id,started_at,ended_at,destination,planned_stops,plan_version,start_km,end_km";
  let history = db.from("driving_sessions").select(columns).eq("farm_id", farm).not("ended_at", "is", null)
    .order("started_at", { ascending: false }).range(page * 30, page * 30 + 29);
  if (sp.driver) history = history.eq("driver_id", sp.driver);
  if (sp.machine) history = history.eq("machine_id", sp.machine);
  let activeQuery = db.from("driving_sessions").select(columns).eq("farm_id", farm).is("ended_at", null)
    .order("started_at", { ascending: false });
  if (sp.driver) activeQuery = activeQuery.eq("driver_id", sp.driver);
  if (sp.machine) activeQuery = activeQuery.eq("machine_id", sp.machine);
  const [vehicles, people, active, closed, connections] = await Promise.all([
    db.rpc("driving_vehicles", { p_farm: farm }),
    db.rpc("driving_people", { p_farm: farm }),
    activeQuery,
    history,
    manage ? db.from("driver_connections").select("id,name,kind,active").eq("farm_id", farm) : Promise.resolve({ data: [], error: null }),
  ]);
  if ([vehicles, people, active, closed, connections].some((r) => r.error)) throw new Error("Driver activity unavailable");
  const machines = (vehicles.data ?? []) as DriveVehicle[];
  const drivers = (people.data ?? []) as Person[];
  const running = (active.data ?? []) as Session[];
  const past = (closed.data ?? []) as Session[];
  const sessions = [...running, ...past];
  const ids = sessions.map((s) => s.id);

  const [eventResult, linked, routes] = await Promise.all([
    ids.length ? db.rpc("driving_session_details", { p_sessions: ids }) : Promise.resolve({ data: [], error: null }),
    // A drive started by a trip links back to it (20261111090000). Only trips this person may
    // see come back, so a driver sees links to their own trips and nobody else's.
    ids.length ? db.from("trips").select("id, number, driving_session_id").in("driving_session_id", ids) : Promise.resolve({ data: [], error: null }),
    // The distance each route recorded, summed in the database by the map's rules (20261203090000).
    ids.length ? db.rpc("driving_session_routes", { p_sessions: ids }) : Promise.resolve({ data: [], error: null }),
  ]);
  if (eventResult.error) throw new Error("Driver history unavailable");
  if (linked.error) throw new Error("Driver trips unavailable");
  if (routes.error) throw new Error("Driver routes unavailable");
  const tripOf = new Map(((linked.data ?? []) as { id: string; number: number; driving_session_id: string }[]).map((r) => [r.driving_session_id, r]));
  const routeOf = new Map(((routes.data ?? []) as Route[]).map((r) => [r.session_id, r]));
  const details = (eventResult.data ?? []) as { session_id: string; stop_events: DrivingEvent[]; recent_events: DrivingEvent[]; last_location: DrivingEvent | null }[];
  // A vehicle sold since, or a driver who has left, still has its name on the drive.
  const vehicleName = await addVehiclesOnRecord(farm, new Map(machines.map((v) => [v.id, v.name])), sessions.map((s) => s.machine_id));
  const driverName = await addPeopleOnRecord(db, new Map(drivers.map((p) => [p.id, p.name])), [...sessions.map((s) => s.driver_id), sp.driver]);

  const form = (kind: ManualDriveContext["kind"], session?: Session, variant: "primary" | "secondary" = kind === "start" ? "primary" : "secondary",
    /** The drive went quiet: ask when it was over, starting at where its route stops. */
    ended?: { at: string }) => {
    // On somebody else's drive the button says what they did ("Arrived"), not "I've arrived".
    const words = t(session && session.driver_id !== profile.id ? `driving.did.${kind}` : `driving.${kind}`, locale);
    return (
    <DialogForm
      key={`${kind}-${session?.id ?? "new"}`}
      trigger={words}
      title={words}
      closeLabel={t("ui.close", locale)}
      triggerVariant={variant}
      triggerFullWidth
    >
      <ManualDriveForm key={`${profile.id}:${farm}:${session?.id ?? "new"}:${kind}`}
        context={{ farm, kind, session: session?.id ?? null }} user={profile.id} locale={locale}
        manage={manage} vehicles={machines} drivers={drivers} mapOn={mapOn} save={saveManualActivity} askEnd={!!ended}
        initial={{ ...ended, machine: session?.machine_id ?? sp.machine ?? "", driver: session?.driver_id ?? sp.driver ?? profile.id,
          destination: session?.destination ?? "", stops: session?.planned_stops.join("\n") ?? "", planVersion: String(session?.plan_version ?? 0) }} />
    </DialogForm>
    );
  };

  /** Distance for a row: the recorded route when there is one, else the typed odometer readings. */
  const kmOf = (s: Session): string | null => {
    const r = routeOf.get(s.id);
    const recorded = r ? Number(r.km) : 0;
    if (recorded > 0) return `${num(Math.round(recorded * 10) / 10)} km`;
    const typed = drivingDistance(s.start_km, s.end_km);
    return typed != null ? `${num(typed)} km` : null;
  };
  const durationOf = (s: Session): string | null => {
    const r = routeOf.get(s.id);
    const from = r?.first_at ?? s.started_at;
    const to = r?.last_at ?? s.ended_at;
    if (!to) return null;
    const minutes = Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
    return minutes >= 0 ? minutesText(minutes, locale) : null;
  };

  // The Your driving card shows the person's own drive (or Start a drive) on the unfiltered page, so
  // the list under it holds everyone else's, and a driver, who sees only their own, needs no list.
  const ownCard = !sp.driver && !sp.machine;
  const others = ownCard ? running.filter((s) => s.driver_id !== profile.id) : running;
  const showRunning = manage || !ownCard;
  /** When a drive was last heard from, and whether that is too long ago. */
  const quietness = (s: Session) => {
    const detail = details.find((d) => d.session_id === s.id);
    const recordedTo = routeOf.get(s.id)?.last_at ?? null;
    const heard = lastHeard([recordedTo, ...(detail?.recent_events ?? []).map((e) => e.occurred_at), detail?.last_location?.occurred_at]);
    return { recordedTo, heard, stale: isStaleDrive(heard, s.started_at, new Date(), forgottenAfter(tripOf.has(s.id) ? {} : null)) };
  };

  return (
    <PageContainer>
      <PageHeader
        title={t("driving.title", locale)}
        lead={t("driving.lead", locale)}
        // One filled button: a drive that went quiet asks for its end first.
        actions={manage || !ownCard ? form("start", undefined, others.some((s) => quietness(s).stale) ? "secondary" : "primary") : undefined}
      />
      {/* Your own driving first, the same card as on the map and your home (26 Dec 2026). */}
      {!sp.driver && !sp.machine ? <DriveHub profile={profile} farmId={farm} back="/driver/activity" hideIdle={manage} /> : null}
      {sp.driver ? <p className="font-semibold">{t("driving.driver", locale)}: {driverName.get(sp.driver) ?? ""}</p> : null}
      <Flash tone="error" message={sp.error ? t("driving.error", locale) : undefined} />
      <Flash tone="success" message={sp.saved ? t("driving.saved", locale) : undefined} />

      {showRunning ? (
      <section aria-labelledby="driving-now" className="flex flex-col gap-3">
        <ListHeading id="driving-now" count={others.length > 0 ? others.length : undefined}>{t("driving.active", locale)}</ListHeading>
        {others.length === 0 ? <p className="text-sm text-ink-muted">{t(ownCard && running.length > 0 ? "driving.noOtherActive" : "driving.noActive", locale)}</p> : null}
        {others.map((s) => {
          const detail = details.find((d) => d.session_id === s.id);
          const stopEvents = detail?.stop_events ?? [];
          const last = stopEvents.filter((e) => e.kind === "arrive" || e.kind === "depart").at(-1);
          const { recordedTo, heard, stale } = quietness(s);
          const visits = stopVisits(stopEvents);
          const km = kmOf(s);
          return (
            <article key={s.id} className="flex flex-col gap-4 rounded-2xl border border-sand-200 bg-surface p-4 shadow-card">
              <Link href={`/driver/activity/${s.id}`} className="focus-ring -m-2 flex items-center justify-between gap-3 rounded-xl p-2 hover:bg-surface-hover">
                <span className="min-w-0">
                  {/* A live drive says so at a glance (5 Dec 2026): a beating green dot while it
                      hears from the phone, a still amber one once it has gone quiet. */}
                  <span className="flex min-w-0 items-center gap-2 text-lg font-semibold text-ink">
                    <span aria-hidden="true" className="relative flex size-2.5 shrink-0">
                      {!stale ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-ok opacity-60" /> : null}
                      <span className={`relative inline-flex size-2.5 rounded-full ${stale ? "bg-status-due" : "bg-status-ok"}`} />
                    </span>
                    <span className="min-w-0 break-words">{vehicleName.get(s.machine_id) ?? ""}</span>
                  </span>
                  <span className="mt-0.5 block text-sm text-ink-muted">
                    {driverName.get(s.driver_id) ?? ""} · {dateTime(s.started_at, locale)}
                  </span>
                  <span className="mt-1 block text-sm text-ink">
                    {t(last?.kind === "arrive" ? "driving.atLocation" : "driving.onJourney", locale)}
                    {last?.kind === "arrive" && visits.at(-1)?.location ? `: ${visits.at(-1)?.location}` : ""}
                    {km ? ` · ${km}` : ""}
                  </span>
                </span>
                <ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle" />
              </Link>
              {stale ? (
                <div role="alert" className="rounded-xl border border-callout-warn-edge bg-callout-warn-bg px-3.5 py-3 text-sm text-callout-warn-ink">
                  <p className="font-semibold">{t("drive.stale", locale).replace("{time}", dateTime(heard ?? s.started_at, locale))}</p>
                  <p>{t("drive.staleHint", locale)}</p>
                </div>
              ) : null}
              {mapOn && s.driver_id === profile.id ? (
                <RouteRecorder sessionId={s.id} ownerId={profile.id} labels={recorderLabels(locale)} />
              ) : null}
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {form(last?.kind === "arrive" ? "depart" : "arrive", s)}
                {form("end", s, stale ? "primary" : "secondary", stale ? { at: recordedTo ? timeBox(recordedTo) : "" } : undefined)}
                {mapOn ? (
                  <Link href={`/map/drives/${s.id}`} className={buttonVariants({ variant: "secondary", className: tripOf.get(s.id) ? undefined : "max-sm:col-span-2" })}>{t("driving.onMap", locale)}</Link>
                ) : null}
                {tripOf.get(s.id) ? (
                  <Link href={mapOn ? `/map/trips/${tripOf.get(s.id)?.id}` : `/trips/${tripOf.get(s.id)?.id}`} className={buttonVariants({ variant: "secondary", className: mapOn ? undefined : "max-sm:col-span-2" })}>
                    {t("routes.openTrip", locale).replace("{n}", String(tripOf.get(s.id)?.number ?? ""))}
                  </Link>
                ) : null}
              </div>
            </article>
          );
        })}
      </section>
      ) : null}

      {past.length > 0 ? (
        <section aria-labelledby="driving-past" className="flex flex-col gap-2">
          <ListHeading id="driving-past">{t("driving.past", locale)}</ListHeading>
          <RowList>
            {past.map((s) => {
              const km = kmOf(s);
              const took = durationOf(s);
              const trip = tripOf.get(s.id);
              return (
                <LinkRow
                  key={s.id}
                  href={`/driver/activity/${s.id}`}
                  title={vehicleName.get(s.machine_id) ?? ""}
                  figure={km ?? took ?? undefined}
                  figureNote={km && took ? took : undefined}
                  sub={[manage ? driverName.get(s.driver_id) : null, trip ? t("drive.tripNo", locale).replace("{n}", String(trip.number)) : null].filter(Boolean).join(" · ")}
                  meta={dateTime(s.started_at, locale)}
                />
              );
            })}
          </RowList>
        </section>
      ) : null}

      <nav aria-label={t("ui.pages", locale)} className="grid grid-cols-2 gap-2">
        {page > 0 ? (
          <Link className={buttonVariants({ variant: "secondary", fullWidth: true })} href={`?${new URLSearchParams({ farm, page: String(page - 1), ...(sp.driver ? { driver: sp.driver } : {}), ...(sp.machine ? { machine: sp.machine } : {}) })}`}>
            {t("driving.previous", locale)}
          </Link>
        ) : <span />}
        {past.length === 30 ? (
          <Link className={buttonVariants({ variant: "secondary", fullWidth: true })} href={`?${new URLSearchParams({ farm, page: String(page + 1), ...(sp.driver ? { driver: sp.driver } : {}), ...(sp.machine ? { machine: sp.machine } : {}) })}`}>
            {t("driving.older", locale)}
          </Link>
        ) : null}
      </nav>

      {manage ? (
        <Disclosure summary={t("driving.trackers", locale)}>
          <p className="text-sm text-ink-muted">{t("driving.integrationHint", locale)}</p>
          {(connections.data as { id: string; name: string; active: boolean }[] | null)?.map((c) => (
            <p className="mt-2 text-sm" key={c.id}>
              {c.name} · {t(c.active ? "driving.enabled" : "driving.awaiting", locale)}
            </p>
          ))}
          <a className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-3" })} href={`mailto:${COMPANY.email}?subject=${encodeURIComponent("FLEETWISE tracking integration quote")}`}>
            {t("driving.requestQuote", locale)}
          </a>
        </Disclosure>
      ) : null}
    </PageContainer>
  );
}
