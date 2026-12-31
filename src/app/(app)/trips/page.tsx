import Link from "next/link";
import { redirect } from "next/navigation";

import { checkEntitlement, currentFarmId, effectiveFarmRole, homePathFor, requireProfile } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { errorMessage } from "@/lib/errors";
import { num, shortDate, localDay, todayLocal } from "@/lib/format";
import { newOn } from "@/lib/days";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import { mapsAvailable } from "@/lib/features";
import { mustAll, must } from "@/lib/supabase/must";
import { TRAILER_TYPES, TRIP_STATUS_TONE, tripDistance } from "@/lib/trips";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Flash } from "@/components/ui/flash";
import { ChevronRightIcon, DocumentsIcon, HistoryIcon } from "@/components/ui/icons";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Table, Tbody, Td, Th, Thead, Tr } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { readTab } from "@/components/ui/tabs-url";
import { RouteLine } from "@/components/trips/route-line";
import { NewTripDialog } from "@/components/trips/new-trip-dialog";
import { tripVehicles } from "@/lib/trip-vehicles";
import { addPeopleOnRecord } from "@/lib/people";
import { NeedsVehicle } from "@/components/needs-vehicle";
import { keepWords } from "@/components/ui/keep-words";
import { forgottenAfter, isStaleDrive, lastHeard } from "@/lib/drive";
import { readByIds } from "@/lib/supabase/read-all";

export const dynamic = "force-dynamic";

type Row = {
  id: string;
  number: number;
  status: string;
  machine_id: string;
  driver_id: string | null;
  origin: string | null;
  destination: string | null;
  planned_start: string | null;
  started_at: string | null;
  opening_reading: number | null;
  closing_reading: number | null;
  driving_session_id: string | null;
  created_at: string;
};

export default async function TripsPage({ searchParams }: { searchParams: Promise<{ error?: string; show?: string; new?: string; on?: string }> }) {
  const profile = await requireProfile();
  if (profile.role === "workshop" || profile.role === "rr_admin") redirect(`${homePathFor(profile.role)}?denied=1`);
  const sp = await searchParams;
  const locale = profile.lang;
  const farmId = (await currentFarmId(profile)) ?? "";
  const role = await effectiveFarmRole(farmId, profile);
  // Trip scheduling and trip finance are Professional and up (decision 16); the database
  // refuses a new trip on a lower plan too (20261114090200). Saved trips stay readable.
  const tripsGate = await checkEntitlement("trips", profile);
  const canPlan = (role === "owner" || role === "manager") && tripsGate.allowed;

  const supabase = await createClient();
  const results = await Promise.all([
    supabase
      .from("trips")
      .select("id, number, status, machine_id, driver_id, origin, destination, planned_start, started_at, opening_reading, closing_reading, driving_session_id, created_at")
      .eq("farm_id", farmId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("machines").select("id, name, type, profile, meter_type").eq("farm_id", farmId).is("deleted_at", null).neq("status", "retired").order("name").limit(2000),
    supabase.rpc("driving_people", { p_farm: farmId }),
  ]);
  mustAll(results, "trips:page");
  const [{ data: tripData }, { data: machineData }, { data: peopleData }] = results;
  const trips = (tripData ?? []) as Row[];
  const machines = (machineData ?? []) as { id: string; name: string; type: string; profile: string; meter_type: string | null }[];
  const people = (peopleData ?? []) as { id: string; name: string }[];
  const vehicleName = new Map(machines.map((m) => [m.id, m.name]));
  // Hours on an hour clock are not kilometres.
  const hourClock = new Set(machines.filter((m) => m.meter_type === "hours").map((m) => m.id));
  // A driver's trip on a vehicle that is not assigned to them, or an old trip of a retired one.
  for (const v of (await tripVehicles(farmId, trips.filter((x) => !vehicleName.has(x.machine_id)).map((x) => ({ machine_id: x.machine_id })))).values()) {
    vehicleName.set(v.id, v.name);
    if (v.meter_type === "hours") hourClock.add(v.id);
  }
  const personName = await addPeopleOnRecord(supabase, new Map(people.map((p) => [p.id, p.name])), trips.map((x) => x.driver_id));
  /** Who drives it; a driver's own list does not say their name on every row. */
  const driverOf = (x: Row) => (!x.driver_id ? t("trips.noDriver", locale) : x.driver_id === profile.id && role === "operator" ? null : personName.get(x.driver_id));
  // A trailer on the equipment profile can still be named on a vehicle's trip (decision 32);
  // other support equipment never goes on a trip, and only a full vehicle has trips.
  const trailers = machines.filter((m) => TRAILER_TYPES.includes(m.type));
  const vehicles = machines.filter((m) => !TRAILER_TYPES.includes(m.type) && m.profile !== "equipment");

  // Still to drive (under way first, then the next to start) and done (finished or called off).
  const open = trips
    .filter((x) => x.status === "underway" || x.status === "planned")
    .sort((a, b) => (a.status === b.status ? (a.planned_start ?? a.created_at).localeCompare(b.planned_start ?? b.created_at) : a.status === "underway" ? -1 : 1));
  const done = trips.filter((x) => x.status !== "underway" && x.status !== "planned");
  const routeText = (x: Row) =>
    x.origin && x.destination
      ? t("trips.routeFromTo", locale).replace("{from}", () => x.origin as string).replace("{to}", () => x.destination as string)
      : (x.origin ?? x.destination ?? "");
  const routeLabels = { from: t("trips.from", locale), to: t("trips.to", locale) };
  // What the phone recorded, for a trip whose readings do not say (the map shows it, so the list does too).
  const drives = trips.map((x) => x.driving_session_id).filter((id): id is string => !!id);
  const recorded = new Map((must(
    await readByIds<{ session_id: string; km: number | null; last_at: string | null }>(drives, (chunk) => supabase.rpc("driving_session_routes", { p_sessions: chunk }), { key: "session_id" }),
    "trips:recorded",
  ) ?? []).map((r) => [r.session_id, r]));
  const distance = (x: Row) => {
    const n = tripDistance(x);
    const km = x.driving_session_id ? Number(recorded.get(x.driving_session_id)?.km ?? 0) : 0;
    if (n == null) return km >= 0.05 ? `${num(Math.round(km * 10) / 10)} ${t("machine.kmShort", locale)}` : null;
    return `${num(n)} ${t(hourClock.has(x.machine_id) ? "machine.hrs" : "machine.kmShort", locale)}`;
  };
  // A planned trip whose day has passed, and one that went quiet long ago, need somebody: their chip says so.
  const today = todayLocal();
  const badge = (x: Row) => {
    const heard = lastHeard([x.started_at, x.driving_session_id ? recorded.get(x.driving_session_id)?.last_at : null]);
    if (x.status === "planned" && x.planned_start && localDay(x.planned_start) < today) return <Badge tone="warning" className="shrink-0">{t("trips.standing.late", locale)}</Badge>;
    if (x.status === "underway" && x.started_at && isStaleDrive(heard, x.started_at, new Date(), forgottenAfter({}))) return <Badge tone="warning" className="shrink-0">{t("trips.standing.quiet", locale)}</Badge>;
    return <Badge tone={TRIP_STATUS_TONE[x.status] ?? "neutral"} className="shrink-0">{t(`trips.statusName.${x.status}`, locale)}</Badge>;
  };

  const planRoute = canPlan && farmId !== "" && (await mapsAvailable(farmId, profile));
  const newTrip = canPlan && vehicles.length > 0 ? <NewTripDialog locale={locale} vehicles={vehicles} trailers={trailers} people={people} day={newOn(sp)} /> : null;

  const tripList = (rows: Row[], empty: string) =>
    rows.length === 0 ? (
      <p className="py-4 text-sm text-ink-muted">{empty}</p>
    ) : (
      <>
        {/* A phone gets one tappable card per trip (7 Dec 2026): the seven-column table
            scrolled sideways with the number as a tiny "3" link, and the route, date and
            status off-screen to the right. From `lg` it is the table. 27 Dec 2026: the route
            reads A to B, as the planner and the map show it. */}
        <ul className="flex flex-col gap-2 lg:hidden">
          {rows.map((x) => {
            const when = x.started_at ?? x.planned_start ?? x.created_at;
            return (
              <li key={x.id}>
                <Link href={`/trips/${x.id}`} className="focus-ring flex min-h-[48px] items-center gap-3 rounded-2xl border border-sand-200 bg-surface px-4 py-3 shadow-card hover:bg-sand-50">
                  <span className="flex min-w-0 flex-1 flex-col gap-2">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-words font-semibold text-ink">
                        {t("trips.titleOne", locale).replace("{n}", String(x.number))} · {vehicleName.get(x.machine_id) ?? "-"}
                      </span>
                      {badge(x)}
                    </span>
                    <RouteLine from={x.origin} to={x.destination} labels={routeLabels} />
                    <span className="block text-xs text-sand-500">
                      {keepWords([shortDate(when, locale), driverOf(x), distance(x)].filter(Boolean).join(" · "))}
                    </span>
                  </span>
                  <ChevronRightIcon aria-hidden className="shrink-0 text-sand-400" />
                </Link>
              </li>
            );
          })}
        </ul>
        <Card flush className="hidden lg:block">
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("trips.number", locale)}</Th>
                <Th>{t("trips.vehicle", locale)}</Th>
                <Th>{t("trips.driver", locale)}</Th>
                <Th>{t("trips.route", locale)}</Th>
                <Th>{t("trips.when", locale)}</Th>
                <Th>{t("trips.distance", locale)}</Th>
                <Th>{t("trips.status", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {rows.map((x) => {
                const when = x.started_at ?? x.planned_start ?? x.created_at;
                return (
                  <Tr key={x.id}>
                    <Td label={t("trips.number", locale)}><Link href={`/trips/${x.id}`} className="font-medium underline">{x.number}</Link></Td>
                    <Td label={t("trips.vehicle", locale)}>{vehicleName.get(x.machine_id) ?? "-"}</Td>
                    <Td label={t("trips.driver", locale)}>{x.driver_id ? (personName.get(x.driver_id) ?? "-") : "-"}</Td>
                    <Td label={t("trips.route", locale)}>{routeText(x) || "-"}</Td>
                    <Td label={t("trips.when", locale)}>{shortDate(when, locale)}</Td>
                    <Td label={t("trips.distance", locale)} className="tnum">{distance(x) ?? "-"}</Td>
                    <Td label={t("trips.status", locale)}>{badge(x)}</Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        </Card>
      </>
    );

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("trips.title", locale)}
        lead={t("trips.lead", locale)}
        // One action on the page; the two reports sit in "More" on the title row (3 Dec 2026:
        // three buttons over two lines made the reports look like the thing to do first).
        actions={
          planRoute ? (
            <>
              {newTrip}
              {/* Planning a route on its own, beside the trip it may become (26 Dec 2026). */}
              <Link href="/routes" className={buttonVariants({ variant: "secondary" })}>{t("nav.planRoute", locale)}</Link>
            </>
          ) : newTrip
        }
        menu={
          <ActionMenu title={t("trips.title", locale)} label={t("nav.more", locale)} closeLabel={t("ui.close", locale)}>
            <Link href="/trips/hours" className={menuItemClass()}><HistoryIcon />{t("trips.hoursLink", locale)}</Link>
            {canPlan ? <Link href="/trips/report" className={menuItemClass()}><DocumentsIcon />{t("trips.reportLink", locale)}</Link> : null}
          </ActionMenu>
        }
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      {!tripsGate.allowed ? (
        <UpgradeNotice
          feature="trips"
          requiredPlan={tripsGate.requiredPlan}
          currentPlan={tripsGate.plan}
          locale={locale}
          compact
          canUpgrade={role === "owner"}
        />
      ) : null}

      {trips.length === 0 && vehicles.length === 0 && tripsGate.allowed ? (
        <NeedsVehicle hint={t("trips.needsVehicleHint", locale)} canAdd={canPlan} locale={locale} />
      ) : trips.length === 0 ? (
        <EmptyState title={t("trips.emptyTitle", locale)} hint={canPlan ? t("trips.emptyHint", locale) : t("trips.emptyHintDriver", locale)} />
      ) : (
        <Tabs
          param="show"
          defaultTab={readTab(sp.show, ["open", "done"]) ?? (open.length === 0 && done.length > 0 ? "done" : "open")}
          tabs={[
            { key: "open", label: `${t("trips.tabOpen", locale)} ${num(open.length)}`, content: tripList(open, t("trips.noneOpen", locale)) },
            { key: "done", label: `${t("trips.tabDone", locale)} ${num(done.length)}`, content: tripList(done, t("trips.noneDone", locale)) },
          ]}
        />
      )}
    </PageContainer>
  );
}
