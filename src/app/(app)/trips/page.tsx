import Link from "next/link";
import { redirect } from "next/navigation";

import { checkEntitlement, currentFarmId, effectiveFarmRole, homePathFor, requireProfile } from "@/lib/auth";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { errorMessage } from "@/lib/errors";
import { num, shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { typeLabel } from "@/lib/machine-options";
import { createClient } from "@/lib/supabase/server";
import { mapsAvailable } from "@/lib/features";
import { mustAll } from "@/lib/supabase/must";
import { TRAILER_TYPES, TRIP_STATUS_TONE, tripDistance } from "@/lib/trips";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import { Card } from "@/components/ui/card";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { ChevronRightIcon, PlusIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Table, Tbody, Td, Th, Thead, Tr } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { readTab } from "@/components/ui/tabs-url";
import { RouteLine } from "@/components/trips/route-line";
import { Textarea } from "@/components/ui/textarea";
import { createTrip } from "./actions";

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
  created_at: string;
};

export default async function TripsPage({ searchParams }: { searchParams: Promise<{ error?: string; show?: string }> }) {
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
      .select("id, number, status, machine_id, driver_id, origin, destination, planned_start, started_at, opening_reading, closing_reading, created_at")
      .eq("farm_id", farmId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("machines").select("id, name, type, profile").eq("farm_id", farmId).is("deleted_at", null).neq("status", "retired").order("name").limit(2000),
    supabase.from("users").select("id, name").eq("farm_id", farmId).eq("active", true).is("deleted_at", null).order("name").limit(1000),
  ]);
  mustAll(results, "trips:page");
  const [{ data: tripData }, { data: machineData }, { data: peopleData }] = results;
  const trips = (tripData ?? []) as Row[];
  const machines = (machineData ?? []) as { id: string; name: string; type: string; profile: string }[];
  const people = (peopleData ?? []) as { id: string; name: string }[];
  const vehicleName = new Map(machines.map((m) => [m.id, m.name]));
  const personName = new Map(people.map((p) => [p.id, p.name]));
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

  const planRoute = canPlan && farmId !== "" && (await mapsAvailable(farmId, profile));
  const newTrip = canPlan ? (
    <DialogForm
      trigger={t("trips.new", locale)}
      triggerIcon={<PlusIcon />}
      triggerVariant="primary"
      title={t("trips.new", locale)}
      closeLabel={t("ui.close", locale)}
    >
      <form action={createTrip}>
        <DialogFields>
          <Field label={t("trips.vehicle", locale)} htmlFor="nt_machine" required>
            <Select id="nt_machine" name="machine_id" required defaultValue={vehicles[0]?.id}>
              {vehicles.map((m) => (
                <option key={m.id} value={m.id}>{m.name} ({typeLabel(m.type, locale)})</option>
              ))}
            </Select>
          </Field>
          <Field label={t("trips.driver", locale)} htmlFor="nt_driver">
            <Select id="nt_driver" name="driver_id" defaultValue="">
              <option value="">{t("trips.noDriver", locale)}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </Field>
          {trailers.length > 0 ? (
            <>
              <Field label={t("trips.trailer", locale)} htmlFor="nt_trailer">
                <Select id="nt_trailer" name="trailer_id" defaultValue="">
                  <option value="">{t("trips.noTrailer", locale)}</option>
                  {trailers.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t("trips.secondTrailer", locale)} htmlFor="nt_trailer2">
                <Select id="nt_trailer2" name="second_trailer_id" defaultValue="">
                  <option value="">{t("trips.noTrailer", locale)}</option>
                  {trailers.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </Select>
              </Field>
            </>
          ) : null}
          <Field label={t("trips.from", locale)} htmlFor="nt_from">
            <Input id="nt_from" name="origin" maxLength={200} />
          </Field>
          <Field label={t("trips.to", locale)} htmlFor="nt_to">
            <Input id="nt_to" name="destination" maxLength={200} />
          </Field>
          <Field label={t("trips.plannedStart", locale)} htmlFor="nt_when">
            <Input id="nt_when" name="planned_start" type="datetime-local" />
          </Field>
          <div className="sm:col-span-2">
            <Field label={t("trips.notes", locale)} htmlFor="nt_notes">
              <Textarea id="nt_notes" name="notes" rows={2} maxLength={2000} />
            </Field>
          </div>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("trips.create", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  ) : null;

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
            const km = tripDistance(x);
            const when = x.started_at ?? x.planned_start ?? x.created_at;
            return (
              <li key={x.id}>
                <Link href={`/trips/${x.id}`} className="focus-ring flex min-h-[48px] items-center gap-3 rounded-2xl border border-sand-200 bg-surface px-4 py-3 shadow-card hover:bg-sand-50">
                  <span className="flex min-w-0 flex-1 flex-col gap-2">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-words font-semibold text-ink">
                        {t("trips.number", locale)} {x.number} · {vehicleName.get(x.machine_id) ?? "-"}
                      </span>
                      <Badge tone={TRIP_STATUS_TONE[x.status] ?? "neutral"} className="shrink-0">{t(`trips.statusName.${x.status}`, locale)}</Badge>
                    </span>
                    <RouteLine from={x.origin} to={x.destination} labels={routeLabels} />
                    <span className="block text-xs text-sand-500">
                      {[shortDate(when, locale), x.driver_id ? personName.get(x.driver_id) : t("trips.noDriver", locale), km == null ? null : `${num(km)} km`].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <ChevronRightIcon aria-hidden className="shrink-0 text-sand-400" />
                </Link>
              </li>
            );
          })}
        </ul>
        <Card flush className="hidden lg:block">
          <div className="overflow-x-auto">
            <Table>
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
                  const km = tripDistance(x);
                  const when = x.started_at ?? x.planned_start ?? x.created_at;
                  return (
                    <Tr key={x.id}>
                      <Td><Link href={`/trips/${x.id}`} className="font-medium underline">{x.number}</Link></Td>
                      <Td>{vehicleName.get(x.machine_id) ?? "-"}</Td>
                      <Td>{x.driver_id ? (personName.get(x.driver_id) ?? "-") : "-"}</Td>
                      <Td>{routeText(x) || "-"}</Td>
                      <Td>{shortDate(when, locale)}</Td>
                      <Td className="tnum">{km == null ? "-" : num(km)}</Td>
                      <Td><Badge tone={TRIP_STATUS_TONE[x.status] ?? "neutral"}>{t(`trips.statusName.${x.status}`, locale)}</Badge></Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          </div>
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
            <span className="flex flex-wrap items-center gap-2">
              {/* Planning a route on its own, beside the trip it may become (26 Dec 2026). */}
              <Link href="/routes" className={buttonVariants({ variant: "secondary" })}>{t("nav.planRoute", locale)}</Link>
              {newTrip}
            </span>
          ) : newTrip
        }
        menu={
          <ActionMenu title={t("trips.title", locale)} label={t("nav.more", locale)} closeLabel={t("ui.close", locale)} trigger={t("nav.more", locale)}>
            <Link href="/trips/hours" className={menuItemClass()}>{t("trips.hoursLink", locale)}</Link>
            {canPlan ? <Link href="/trips/report" className={menuItemClass()}>{t("trips.reportLink", locale)}</Link> : null}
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

      {trips.length === 0 ? (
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
