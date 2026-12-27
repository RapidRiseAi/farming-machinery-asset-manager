import Link from "next/link";
import { redirect } from "next/navigation";
import { currentFarmId, requireFarmRole, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t, type Lang } from "@/lib/i18n";
import { COMPANY } from "@/lib/legal";
import { stopVisits, type DrivingEvent } from "@/lib/driving";
import { isStaleDrive } from "@/lib/drive";
import { num } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";
import { DialogForm } from "@/components/ui/dialog-form";
import { Disclosure } from "@/components/ui/disclosure";
import { ChevronRightIcon } from "@/components/ui/icons";
import { RouteRecorder } from "@/components/map/route-recorder";
import { recorderLabels } from "@/components/map/recorder-labels";
import { mapsAvailable } from "@/lib/features";
import { saveManualActivity } from "./actions";
import { ManualDriveForm } from "@/components/manual-drive-form";
import { drivingDistance, type ManualDriveContext } from "@/lib/manual-driving";
import { isUuid } from "@/lib/ids";
import { DriveHub } from "@/components/driving/drive-hub";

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

const dateTime = (value: string, locale: Lang) =>
  new Intl.DateTimeFormat(locale.startsWith("af") ? "af-ZA" : "en-ZA", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg",
  }).format(new Date(value));

function minutesText(minutes: number, locale: Lang): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? t("drive.hm", locale).replace("{h}", String(h)).replace("{m}", String(m)) : t("drive.m", locale).replace("{m}", String(m));
}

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
  const machines = (vehicles.data ?? []) as Person[];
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
  const name = (list: Person[], id: string) => list.find((p) => p.id === id)?.name ?? "";

  const form = (kind: ManualDriveContext["kind"], session?: Session, variant: "primary" | "secondary" = kind === "start" ? "primary" : "secondary") => (
    <DialogForm
      key={`${kind}-${session?.id ?? "new"}`}
      trigger={t(`driving.${kind}`, locale)}
      title={t(`driving.${kind}`, locale)}
      closeLabel={t("ui.close", locale)}
      triggerVariant={variant}
    >
      <ManualDriveForm key={`${profile.id}:${farm}:${session?.id ?? "new"}:${kind}`}
        context={{ farm, kind, session: session?.id ?? null }} user={profile.id} locale={locale}
        manage={manage} vehicles={machines} drivers={drivers} mapOn={mapOn} save={saveManualActivity}
        initial={{ machine: session?.machine_id ?? sp.machine ?? "", driver: session?.driver_id ?? sp.driver ?? profile.id,
          destination: session?.destination ?? "", stops: session?.planned_stops.join("\n") ?? "", planVersion: String(session?.plan_version ?? 0) }} />
    </DialogForm>
  );

  /** Distance for a row: the recorded route when there is one, else the typed odometer readings. */
  const kmOf = (s: Session): string | null => {
    const r = routeOf.get(s.id);
    const recorded = r ? Number(r.km) : 0;
    if (recorded > 0) return `${num(Math.round(recorded * 10) / 10)} km`;
    const typed = drivingDistance(s.start_km, s.end_km);
    return typed != null ? `${typed}` : null;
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

  return (
    <PageContainer>
      <PageHeader
        title={t("driving.title", locale)}
        lead={<>{t("driving.lead", locale)} {t("driving.timezone", locale)}</>}
        actions={manage || !ownCard ? form("start") : undefined}
      />
      {/* Your own driving first, the same card as on the map and your home (26 Dec 2026). */}
      {!sp.driver && !sp.machine ? <DriveHub profile={profile} farmId={farm} back="/driver/activity" quiet={manage} /> : null}
      {sp.driver ? <p className="font-semibold">{t("driving.driver", locale)}: {name(drivers, sp.driver)}</p> : null}
      {sp.error ? <p role="alert" className="rounded-xl border border-status-overdue p-4">{t("driving.error", locale)}</p> : null}
      {sp.saved ? <p role="status" className="text-sm text-ink-muted">{t("driving.saved", locale)}</p> : null}

      {showRunning ? (
      <section aria-labelledby="driving-now" className="flex flex-col gap-3">
        <h2 id="driving-now" className="section-mark text-lg font-bold tracking-tight text-ink">{t("driving.active", locale)}</h2>
        {others.length === 0 ? <p className="text-sm text-ink-muted">{t(ownCard && running.length > 0 ? "driving.noOtherActive" : "driving.noActive", locale)}</p> : null}
        {others.map((s) => {
          const detail = details.find((d) => d.session_id === s.id);
          const stopEvents = detail?.stop_events ?? [];
          const last = stopEvents.filter((e) => e.kind === "arrive" || e.kind === "depart").at(-1);
          const heard = [routeOf.get(s.id)?.last_at, ...(detail?.recent_events ?? []).map((e) => e.occurred_at), detail?.last_location?.occurred_at]
            .filter((v): v is string => !!v).sort().at(-1) ?? null;
          const stale = isStaleDrive(heard, s.started_at);
          const visits = stopVisits(stopEvents);
          const km = kmOf(s);
          return (
            <article key={s.id} className="flex flex-col gap-4 rounded-2xl border border-sand-200 bg-surface p-4 shadow-card">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {/* A live drive says so at a glance (5 Dec 2026): a beating green dot while it
                      hears from the phone, a still amber one once it has gone quiet. */}
                  <h3 className="flex min-w-0 items-center gap-2 text-lg font-semibold text-ink">
                    <span aria-hidden="true" className="relative flex size-2.5 shrink-0">
                      {!stale ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-ok opacity-60" /> : null}
                      <span className={`relative inline-flex size-2.5 rounded-full ${stale ? "bg-status-due" : "bg-status-ok"}`} />
                    </span>
                    <span className="truncate">{name(machines, s.machine_id)}</span>
                  </h3>
                  <p className="text-sm text-ink-muted">
                    {name(drivers, s.driver_id)} · {dateTime(s.started_at, locale)}
                  </p>
                  <p className="mt-1 text-sm text-ink">
                    {t(last?.kind === "arrive" ? "driving.atLocation" : "driving.onJourney", locale)}
                    {last?.kind === "arrive" && visits.at(-1)?.location ? `: ${visits.at(-1)?.location}` : ""}
                    {km ? ` · ${km}` : ""}
                  </p>
                </div>
                <Link href={`/driver/activity/${s.id}`} className="focus-ring -m-2 inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-ink-muted hover:text-ink">
                  {t("drive.open", locale)} <ChevronRightIcon aria-hidden />
                </Link>
              </div>
              {stale ? (
                <div role="alert" className="rounded-xl border border-callout-warn-edge bg-callout-warn-bg px-3.5 py-3 text-sm text-callout-warn-ink">
                  <p className="font-semibold">{t("drive.stale", locale).replace("{time}", dateTime(heard ?? s.started_at, locale))}</p>
                  <p>{t("drive.staleHint", locale)}</p>
                </div>
              ) : null}
              {mapOn && s.driver_id === profile.id ? (
                <RouteRecorder sessionId={s.id} ownerId={profile.id} labels={recorderLabels(locale)} />
              ) : null}
              <div className="flex flex-wrap gap-2">
                {form(last?.kind === "arrive" ? "depart" : "arrive", s)}
                {form("end", s, stale ? "primary" : "secondary")}
              </div>
              {mapOn || tripOf.get(s.id) ? (
                <div className="grid grid-cols-2 gap-2">
                  {mapOn ? (
                    <Link href={`/map/drives/${s.id}`} className={buttonVariants({ variant: "secondary", fullWidth: true, className: tripOf.get(s.id) ? undefined : "col-span-2" })}>{t("driving.onMap", locale)}</Link>
                  ) : null}
                  {tripOf.get(s.id) ? (
                    <Link href={mapOn ? `/map/trips/${tripOf.get(s.id)?.id}` : `/trips/${tripOf.get(s.id)?.id}`} className={buttonVariants({ variant: "secondary", fullWidth: true, className: mapOn ? undefined : "col-span-2" })}>
                      {t("routes.openTrip", locale).replace("{n}", String(tripOf.get(s.id)?.number ?? ""))}
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </article>
          );
        })}
      </section>
      ) : null}

      {past.length > 0 ? (
        <section aria-labelledby="driving-past" className="flex flex-col gap-2">
          <h2 id="driving-past" className="section-mark text-lg font-bold tracking-tight text-ink">{t("driving.past", locale)}</h2>
          <ul className="flex flex-col divide-y divide-sand-200 overflow-hidden rounded-2xl border border-sand-200 bg-surface shadow-card">
            {past.map((s) => {
              const km = kmOf(s);
              const took = durationOf(s);
              const trip = tripOf.get(s.id);
              return (
                <li key={s.id}>
                  <Link href={`/driver/activity/${s.id}`} className="focus-ring flex min-h-[64px] items-center gap-3 px-4 py-3 hover:bg-surface-sunken">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink">{name(machines, s.machine_id)}</span>
                      <span className="block truncate text-sm text-ink-muted">
                        {name(drivers, s.driver_id)} · {dateTime(s.started_at, locale)}
                        {trip ? ` · ${t("drive.tripNo", locale).replace("{n}", String(trip.number))}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold tabular-nums text-ink">{km ?? "-"}</span>
                      {took ? <span className="block text-xs text-ink-muted">{took}</span> : null}
                    </span>
                    <ChevronRightIcon className="shrink-0 text-ink-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <nav className="grid grid-cols-2 gap-2">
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
        <Disclosure summary={t("driving.integrations", locale)}>
          <p className="text-sm text-ink-muted">{t("driving.integrationHint", locale)}</p>
          {(connections.data as { id: string; name: string; active: boolean }[] | null)?.map((c) => (
            <p className="mt-2 text-sm" key={c.id}>
              {c.name} · {t(c.active ? "driving.enabled" : "driving.awaiting", locale)}
            </p>
          ))}
          <a className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-3" })} href={`mailto:${COMPANY.email}?subject=${encodeURIComponent("Fleetwise tracking integration quote")}`}>
            {t("driving.requestQuote", locale)}
          </a>
        </Disclosure>
      ) : null}
    </PageContainer>
  );
}
