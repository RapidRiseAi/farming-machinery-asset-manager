import Link from "next/link";
import { errorMessage } from "@/lib/errors";
import { checkEntitlement, currentFarmId, effectiveFarmRole } from "@/lib/auth";
import { profileRefuses } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { rands } from "@/lib/money";
import { t } from "@/lib/i18n";
import { UpgradeNotice } from "@/components/entitlement/upgrade-notice";
import { SavedRecords } from "@/components/entitlement/saved-records";
import { Table, Tbody, Td, Th, Thead, Tr } from "@/components/ui/table";
import {
  fuelActivitiesFor,
  FUEL_FARM_LEVEL,
  activityLabel,
  computeConsumption,
  formatConsumption,
  fuelLitres,
  highFillOf,
  latestInterval,
  type FuelIssueRow,
} from "@/lib/fuel";
import { FUEL_RECORD_KINDS, matchingRecords, mergeRecords, type FuelRecordKind } from "@/lib/fuel-activity";
import { tankStanding, type TankBalanceRow } from "@/lib/fuel-tanks";
import { addTanksOnRecord } from "@/lib/tanks-on-record";
import { tripVehicles } from "@/lib/trip-vehicles";
import { addFuelTank, addFuelDelivery, addFuelIssue, addFuelDip, addFuelTransfer, removeFuelTank, updateFuelTank } from "./actions";
import { ActionMenu } from "@/components/ui/action-menu";
import { ActionBar, GoToLinks } from "@/components/ui/action-bar";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { must, soft } from "@/lib/supabase/must";
import { FuelTrend } from "@/components/fuel-trend";
import { FuelActivityRows, type FuelEntry } from "@/components/fuel/fuel-activity";
import { FuelDrawMachineFields, type FuelDrawMachine } from "@/components/fuel/fuel-draw-machine-fields";
import { measuredLine, TankCard } from "@/components/fuel/tank-card";
import { TankLitresFields } from "@/components/fuel/tank-litres-fields";
import { Stat, StatGrid } from "@/components/ui/stat";
import { StatusBadge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState, hrefWithParams, type FilterGroup } from "@/components/ui/filter-state";
import { Flash } from "@/components/ui/flash";
import { EmptyState, GetStarted, NoMatches } from "@/components/ui/empty-state";
import { Fact, FactList } from "@/components/ui/facts";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Pager } from "@/components/ui/pager";
import { CardIcon, EditIcon, FuelIcon, InTrayIcon, OutTrayIcon, PlusIcon, RulerIcon, SwapIcon, TrashIcon } from "@/components/ui/icons";
import { ActionTileBody, actionTileClass } from "@/components/ui/action-tile";
import { buttonVariants } from "@/components/ui/button";
import { DialogActions, DialogFields, DialogForm, DialogSection } from "@/components/ui/dialog-form";
import { countLabel, meterReading, num, shortDate, todayLocal, lastReadingLine } from "@/lib/format";
import { pageNumber } from "@/lib/paging";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { MoveDieselFields } from "@/components/fuel/move-diesel-fields";
import { Tabs } from "@/components/ui/tabs";
import { readTab } from "@/components/ui/tabs-url";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { addPeopleOnRecord } from "@/lib/people";
import { drivingNow } from "@/lib/driving-now";
import { teamOf } from "@/lib/team";

export const dynamic = "force-dynamic";

type Tank = { id: string; name: string; capacity_l: number | null };
type Machine = {
  id: string; name: string; meter_type: string; status: string; profile: string | null;
  current_reading: number | null; current_reading_date: string | null;
};
type Delivery = {
  id: string; tank_id: string; date: string; litres: number | null; price_per_l_cents: number | null; cost_cents: number | null;
  supplier: string | null; invoice_no: string | null; by_user: string | null; created_at: string;
};
/** A draw from one of the business's own tanks, or a fill bought on a card (`vehicle_fuel`, 20261229130000). */
type Issue = {
  id: string; tank_id: string | null; machine_id: string | null; date: string; litres: number | null;
  meter_reading: number | null; cost_cents: number | null; cost_estimated?: boolean | null; activity: string | null;
  anomaly_notified_at: string | null; driver_name: string | null; by_user: string | null; source: "tank" | "card"; place: string | null;
  created_at: string;
};
type Transfer = { id: string; from_tank_id: string; to_tank_id: string; date: string; litres: number; note: string | null; by_user: string | null; created_at: string };
type Dip = { id: string; tank_id: string; dipped_on: string; litres: number; note: string | null; by_user: string | null; created_at: string };
type Op = { id: string; name: string };

/** Saved records shown after a downgrade, of each kind: the newest; the export holds all. */
const HISTORY_ROWS = 200;

/** The newest of each kind, for this month's figures, consumption and the list of activity. */
const ROWS = { deliveries: 400, issues: 600, transfers: 300, dips: 300 };

/** Lines on one page of the activity. */
const ACTIVITY_PAGE = 30;

export default async function FuelPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string; saved?: string; measured?: string; machine?: string; view?: string;
    kind?: string; tank?: string; q?: string; page?: string;
  }>;
}) {
  // Fuel is a Professional+ feature (FR-19.2 mapping). Deny server-side for under-plan
  // farms, fuel data is never fetched; an upgrade prompt shows instead.
  const gate = await checkEntitlement("fuel");
  const profile = gate.profile;
  const locale = profile.lang;
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const litres = (n: number | null | undefined) => fuelLitres(n, locale);
  if (!gate.allowed) {
    // After a downgrade the saved diesel records stay readable (decision 37): the newest
    // draws and deliveries, as they were recorded, through the person's own session. No
    // balances, consumption or anomaly analysis is worked out, and nothing can be added.
    const historyFarm = await currentFarmId(profile);
    const historyRole = historyFarm ? await effectiveFarmRole(historyFarm, profile) : null;
    const db = await createClient();
    const [savedIssues, savedDeliveries, savedTanks, savedMachines] = historyFarm
      ? await Promise.all([
          db.from("fuel_issues_visible").select("id, tank_id, machine_id, date, litres, meter_reading").eq("farm_id", historyFarm).is("deleted_at", null).order("date", { ascending: false }).limit(HISTORY_ROWS),
          db.from("fuel_deliveries_visible").select("id, tank_id, date, litres, supplier, invoice_no").eq("farm_id", historyFarm).is("deleted_at", null).order("date", { ascending: false }).limit(HISTORY_ROWS),
          db.from("fuel_tanks").select("id, name").eq("farm_id", historyFarm),
          db.from("machines").select("id, name").eq("farm_id", historyFarm).limit(5000),
        ])
      : [null, null, null, null];
    if (savedIssues?.error || savedDeliveries?.error || savedTanks?.error || savedMachines?.error) {
      throw new Error("Saved fuel records are temporarily unavailable.");
    }
    const draws = (savedIssues?.data ?? []) as { id: string; tank_id: string; machine_id: string | null; date: string; litres: number | null; meter_reading: number | null }[];
    const drops = (savedDeliveries?.data ?? []) as { id: string; tank_id: string; date: string; litres: number | null; supplier: string | null; invoice_no: string | null }[];
    const tankLabel = new Map(((savedTanks?.data ?? []) as { id: string; name: string }[]).map((r) => [r.id, r.name]));
    const machineLabel = new Map(((savedMachines?.data ?? []) as { id: string; name: string }[]).map((r) => [r.id, r.name]));
    return (
      <PageContainer size="wide">
        <PageHeader title={t("nav.fuel", locale)} infoKey="fuel" locale={locale} />
        <UpgradeNotice
          feature="fuel"
          requiredPlan={gate.requiredPlan}
          currentPlan={gate.plan}
          locale={locale}
          compact={draws.length + drops.length > 0}
          canUpgrade={historyRole === "owner"}
        />
        {draws.length + drops.length > 0 ? (
          <SavedRecords
            locale={locale}
            feature="fuel"
            farmId={historyFarm}
            canExport={historyRole === "owner" || historyRole === "manager"}
            shown={HISTORY_ROWS}
          >
            <Table stacked>
              <Thead>
                <Tr>
                  <Th>{t("fuel.date", locale)}</Th>
                  <Th>{t("savedRecords.what", locale)}</Th>
                  <Th>{t("fuel.tank", locale)}</Th>
                  <Th>{t("fuel.litres", locale)}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {[
                  ...draws.map((d) => ({ key: `i${d.id}`, date: d.date, what: machineLabel.get(d.machine_id ?? "") ?? t("savedRecords.fuelDraw", locale), tank: d.tank_id, litres: d.litres })),
                  ...drops.map((d) => ({ key: `d${d.id}`, date: d.date, what: [t("savedRecords.fuelDelivery", locale), d.supplier, d.invoice_no].filter(Boolean).join(" · "), tank: d.tank_id, litres: d.litres })),
                ]
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((row) => (
                    <Tr key={row.key}>
                      <Td label={t("fuel.date", locale)}>{shortDate(row.date, locale)}</Td>
                      <Td label={t("savedRecords.what", locale)}>{row.what}</Td>
                      <Td label={t("fuel.tank", locale)}>{tankLabel.get(row.tank) ?? "-"}</Td>
                      <Td label={t("fuel.litres", locale)} className="tnum">{litres(row.litres)}</Td>
                    </Tr>
                  ))}
              </Tbody>
            </Table>
          </SavedRecords>
        ) : null}
      </PageContainer>
    );
  }
  const sp = await searchParams;
  const supabase = await createClient();
  const farmId = await currentFarmId(profile);
  const resourceRole = farmId ? await effectiveFarmRole(farmId, profile) : null;
  const canManage = resourceRole === "owner" || resourceRole === "manager";
  const canDraw = resourceRole != null && ["owner", "manager", "mechanic", "operator"].includes(resourceRole);
  const costsVisible = farmId ? await canViewFarmCosts(supabase, farmId) : profile.role === "rr_admin";
  const byFarm = <Q,>(q: Q): Q => farmId ? (q as { eq(c: string, v: string): Q }).eq("farm_id", farmId) : q;

  const [tankRes, machineRes, delRes, issRes, opRes, balRes, moveRes, dipRes, farmRes] = await Promise.all([
    byFarm(supabase.from("fuel_tanks").select("id, name, capacity_l").is("deleted_at", null).order("name")),
    byFarm(supabase.from("machines").select("id, name, meter_type, status, profile, current_reading, current_reading_date").is("deleted_at", null).order("name")),
    byFarm(supabase.from("fuel_deliveries_visible").select("id, tank_id, date, litres, price_per_l_cents, cost_cents, supplier, invoice_no, by_user, created_at").is("deleted_at", null)
      .order("date", { ascending: false }).order("created_at", { ascending: false }).limit(ROWS.deliveries)),
    byFarm(supabase.from("vehicle_fuel").select("id, tank_id, machine_id, date, litres, meter_reading, cost_cents, cost_estimated, activity, anomaly_notified_at, driver_name, by_user, source, place, created_at")
      .order("date", { ascending: false }).order("created_at", { ascending: false }).limit(ROWS.issues)),
    teamOf(supabase, farmId),
    // The tank cards, counted in the database from every delivery and draw (20261005122000), on from the last time each
    // tank was measured (20261230090000). The lists here are capped, and for an operator the draws are only their own
    // machines', so a level summed from them was short of rows or simply wrong.
    supabase.rpc("fuel_tank_balances", { p_farm: farmId }),
    byFarm(supabase.from("fuel_transfers").select("id, from_tank_id, to_tank_id, date, litres, note, by_user, created_at").is("deleted_at", null)
      .order("date", { ascending: false }).order("created_at", { ascending: false }).limit(ROWS.transfers)),
    byFarm(supabase.from("fuel_dips").select("id, tank_id, dipped_on, litres, note, by_user, created_at").is("deleted_at", null)
      .order("dipped_on", { ascending: false }).order("created_at", { ascending: false }).limit(ROWS.dips)),
    farmId ? supabase.from("farms").select("settings").eq("id", farmId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);

  const tanks = (must(tankRes, "fuel:tanks") as Tank[] | null) ?? [];
  // A failed read must not draw every tank as empty: "0 L" is an answer, and a wrong one.
  const balByTank = new Map(((must(balRes, "fuel:balances") as TankBalanceRow[] | null) ?? []).map((b) => [b.tank_id, b]));
  const standing = new Map(tanks.map((tk) => [tk.id, tankStanding(balByTank.get(tk.id), tk.capacity_l)]));
  const machinesAll = (must(machineRes, "fuel:machines") as Machine[] | null) ?? [];
  const machines = machinesAll.filter((m) => m.status !== "retired" && m.status !== "sold");
  const deliveries = (must(delRes, "fuel:deliveries") as Delivery[] | null) ?? [];
  const issues = (must(issRes, "fuel:draws") as Issue[] | null) ?? [];
  // Without these two the levels still stand, which count them in the database.
  const transfers = (soft(moveRes, "fuel:transfers") as Transfer[] | null) ?? [];
  const dips = (soft(dipRes, "fuel:dips") as Dip[] | null) ?? [];
  const highFill = highFillOf((soft(farmRes, "fuel:settings") as { settings: Record<string, unknown> | null } | null)?.settings);
  const drawn = issues.filter((i) => i.source === "tank");
  // Fills on a card that still need somebody to look at them; owners and managers only, as the statements are.
  const cardsToCheck = canManage && farmId
    ? (await supabase.from("fuel_card_transactions").select("id", { count: "exact", head: true }).eq("farm_id", farmId).neq("flags", "{}").is("checked_at", null)).count ?? 0
    : 0;
  const onCards = issues.length > drawn.length || cardsToCheck > 0;
  const operators = opRes.data;
  // Tanks somebody was already asked about on the review screen: "Look into it" goes to that question, not to the list.
  const asked = canManage && [...standing.values()].some((s) => s.belowZero || s.measured?.large)
    ? new Set(((soft(await byFarm(supabase.from("record_flags").select("tank_id").eq("status", "open").not("tank_id", "is", null)).limit(200), "fuel:flags") as { tank_id: string }[] | null) ?? []).map((f) => f.tank_id))
    : new Set<string>();

  // Records keep their names: a tank that was taken away, a vehicle that was sold and somebody who left.
  const tankName = await addTanksOnRecord(farmId ?? "", new Map(tanks.map((tk) => [tk.id, tk.name])),
    [...deliveries, ...issues, ...dips].map((r) => r.tank_id).concat(transfers.flatMap((mv) => [mv.from_tank_id, mv.to_tank_id])));
  const vehicles = new Map(machinesAll.map((m) => [m.id, { name: m.name, meter: m.meter_type }]));
  const gone = issues.filter((i) => i.machine_id && !vehicles.has(i.machine_id)).map((i) => ({ machine_id: i.machine_id! }));
  for (const v of (await tripVehicles(farmId ?? "", gone)).values()) vehicles.set(v.id, { name: v.name, meter: v.meter_type ?? "none" });
  const machineName = (id: string | null) => (id && vehicles.get(id)?.name) || t("fines.unknownVehicle", locale);
  const people = await addPeopleOnRecord(supabase, new Map(operators.map((o) => [o.id, o.name])),
    [...deliveries, ...issues, ...transfers, ...dips].map((r) => r.by_user));

  // == Smart defaults for "Diesel went out" =====================================
  // Most draws are the same person filling the same machine from the same tank as last
  // time, so start there. Never "Whole farm": a draw booked to no machine never reaches
  // consumption per machine, so with no history the machine opens on a placeholder.
  const activeIds = new Set(machines.map((m) => m.id));
  const myLastDraw = drawn.find((i) => i.by_user === profile.id) ?? null;
  const askedMachine = sp.machine && activeIds.has(sp.machine) ? sp.machine : null;
  const lastMachine = myLastDraw?.machine_id && activeIds.has(myLastDraw.machine_id) ? myLastDraw.machine_id : null;
  const driving = await drivingNow(supabase, farmId, profile.id);
  const defaultMachineId = askedMachine ?? (driving && activeIds.has(driving) ? driving : null) ?? lastMachine ?? (machines.length === 1 ? machines[0].id : "");
  // With more than one tank and no draw of their own yet, the tank is asked for: the first on the list was only a guess.
  // `tankName` also knows tanks that were taken away, so the ones in use are asked.
  const defaultTankId = tanks.find((tk) => tk.id === myLastDraw?.tank_id)?.id ?? (tanks.length === 1 ? tanks[0].id : "");
  const today = todayLocal();

  // The reference reading under the meter box: the machine's own latest reading, or the
  // last metered draw when the machine has none on file.
  const lastMeteredDraw = new Map<string, Issue>();
  for (const i of issues) {
    if (i.machine_id && i.meter_reading != null && !lastMeteredDraw.has(i.machine_id)) lastMeteredDraw.set(i.machine_id, i);
  }
  // Support equipment keeps no fuel records (the database refuses them,
  // `equipment-refused-fuel`), so it is not offered: until 6 Dec 2026 a generator was in this
  // list and the person only learnt after pressing Log.
  const drawMachines: FuelDrawMachine[] = machines.filter((m) => !profileRefuses(m.profile, "fuel")).map((m) => {
    const fromDraw = lastMeteredDraw.get(m.id);
    const reading = m.current_reading ?? fromDraw?.meter_reading ?? null;
    const on = m.current_reading != null ? m.current_reading_date : (fromDraw?.date ?? null);
    const metered = m.meter_type === "hours" || m.meter_type === "km";
    return {
      id: m.id,
      name: m.name,
      lastReading: reading,
      metered,
      lastText: lastReadingLine(reading, m.meter_type, on, locale),
    };
  });

  // == This month, not all time ================================================
  // The four tiles that used to open this page summed whatever the capped queries
  // returned, with no period. A month is a number somebody can hold against a statement.
  const month = today.slice(0, 7);
  const inMonth = (d: string) => d.slice(0, 7) === month;
  const monthIssues = issues.filter((i) => inMonth(i.date));
  const monthOf = (source: Issue["source"]) => monthIssues.filter((i) => i.source === source).reduce((a, i) => a + (i.litres ?? 0), 0);
  const monthOut = monthOf("tank");
  const monthCards = monthOf("card");
  const monthCost = monthIssues.reduce((a, i) => a + (i.cost_cents ?? 0), 0);
  const monthIn = deliveries.filter((d) => inMonth(d.date)).reduce((a, d) => a + (d.litres ?? 0), 0);
  const myMonthOut = monthIssues.filter((i) => i.by_user === profile.id).reduce((a, i) => a + (i.litres ?? 0), 0);

  // == Use per vehicle (interval method): what needs a look first, then who takes the most ==
  const issuesByMachine = new Map<string, FuelIssueRow[]>();
  for (const i of issues) {
    if (!i.machine_id) continue;
    const arr = issuesByMachine.get(i.machine_id) ?? [];
    arr.push({ id: i.id, date: i.date, litres: i.litres, meter_reading: i.meter_reading, cost_cents: i.cost_cents });
    issuesByMachine.set(i.machine_id, arr);
  }
  const consumption = [...issuesByMachine.entries()]
    .map(([mid, rows]) => {
      const meterType = vehicles.get(mid)?.meter ?? "none";
      const c = computeConsumption(rows, meterType);
      return { machineId: mid, meterType, fills: rows.length, litres: rows.reduce((a, r) => a + (r.litres ?? 0), 0), c, high: latestInterval(c.trend, highFill)?.high ?? false };
    })
    .sort((a, b) => Number(b.high) - Number(a.high) || b.litres - a.litres);

  // Flagged draws (anomalies), most recent first.
  const anomalies = issues
    .filter((i) => i.anomaly_notified_at != null && i.machine_id != null)
    .slice(0, 10);

  // == The activity: every litre that moved, one list, newest first ==============================
  const nameOf = (id: string | null) => (id && people.get(id)) || "";
  const blank = { cents: null, estimated: false, machineId: null, reading: null, activity: null, flagged: false, from: null, invoice: null, note: null };
  const mineOf = (id: string | null) => !!id && id === profile.id;
  const came = deliveries.map((d): FuelEntry => ({
    ...blank, kind: "in", id: d.id, date: d.date, made: d.created_at, tanks: [d.tank_id], litres: d.litres ?? 0,
    cents: d.cost_cents ?? (d.price_per_l_cents != null ? Math.round((d.litres ?? 0) * d.price_per_l_cents) : null),
    from: d.supplier, invoice: d.invoice_no, who: nameOf(d.by_user), mine: mineOf(d.by_user), words: [d.supplier, d.invoice_no, nameOf(d.by_user)],
  }));
  const went = issues.map((i): FuelEntry => {
    const who = nameOf(i.by_user) || (i.driver_name ?? "");
    const activity = i.activity ? activityLabel(i.activity, locale) : null;
    return {
      ...blank, kind: i.source === "card" ? "card" : "out", id: i.id, date: i.date, made: i.created_at, tanks: i.tank_id ? [i.tank_id] : [], litres: i.litres ?? 0,
      cents: i.cost_cents, estimated: !!i.cost_estimated, machineId: i.machine_id, reading: i.meter_reading, activity: i.activity, flagged: !!i.anomaly_notified_at,
      from: i.place, who, mine: mineOf(i.by_user),
      words: [i.machine_id ? machineName(i.machine_id) : t("fuel.farmLevel", locale), who, activity, i.place],
    };
  });
  const movedRows = transfers.map((mv): FuelEntry => ({
    ...blank, kind: "move", id: mv.id, date: mv.date, made: mv.created_at, tanks: [mv.from_tank_id, mv.to_tank_id], litres: Number(mv.litres),
    note: mv.note, who: nameOf(mv.by_user), mine: mineOf(mv.by_user), words: [mv.note, nameOf(mv.by_user)],
  }));
  const dipRows = dips.map((d): FuelEntry => ({
    ...blank, kind: "dip", id: d.id, date: d.dipped_on, made: d.created_at, tanks: [d.tank_id], litres: Number(d.litres),
    note: d.note, who: nameOf(d.by_user), mine: mineOf(d.by_user), words: [d.note, nameOf(d.by_user)],
  }));
  for (const e of [...came, ...went, ...movedRows, ...dipRows]) e.words = [...e.words, ...e.tanks.map((id) => tankName.get(id))];

  const kind = (FUEL_RECORD_KINDS as readonly string[]).includes(sp.kind ?? "") ? (sp.kind as FuelRecordKind) : undefined;
  const ofTank = sp.tank && tankName.has(sp.tank) ? sp.tank : undefined;
  const q = (sp.q ?? "").trim().slice(0, 80);
  // Each kind goes back as far as its own list does; all of them together only to where every one is still whole.
  const lists = [
    { rows: came, cap: ROWS.deliveries, kinds: ["in"] }, { rows: went, cap: ROWS.issues, kinds: ["out", "card"] },
    { rows: movedRows, cap: ROWS.transfers, kinds: ["move"] }, { rows: dipRows, cap: ROWS.dips, kinds: ["dip"] },
  ].filter((l) => !kind || l.kinds.includes(kind));
  const { rows: activity, cut } = mergeRecords(lists);
  const matching = matchingRecords(activity, { kind, tank: ofTank, q });
  const page = pageNumber(sp.page);
  const shown = matching.slice((page - 1) * ACTIVITY_PAGE, page * ACTIVITY_PAGE);
  // The tab is part of every link and search here: the tab strip writes it with replaceState, so the server's own copy
  // of the address may not hold it.
  const activitySearch = new URLSearchParams({ view: "activity", ...(kind ? { kind } : {}), ...(ofTank ? { tank: ofTank } : {}), ...(q ? { q } : {}) }).toString();
  const held = new Set(activity.map((e) => e.kind));
  const kindOption = (value: FuelRecordKind, label: string) => (held.has(value) || kind === value ? [{ value: value as string, label }] : []);
  const activityGroups: FilterGroup[] = [
    {
      paramName: "kind", label: t("fuel.kindLabel", locale), current: kind,
      options: [
        { value: "", label: t("filters.all", locale) },
        ...kindOption("in", t("fuel.kindIn", locale)), ...kindOption("out", t("fuel.kindOut", locale)), ...kindOption("card", t("fuel.kindCard", locale)),
        ...kindOption("move", t("fuel.kindMove", locale)), ...kindOption("dip", t("fuel.kindDip", locale)),
      ],
    },
    ...(tankName.size > 1 ? [{
      paramName: "tank", label: t("fuel.tank", locale), current: ofTank,
      options: [{ value: "", label: t("filters.all", locale) }, ...[...tankName].map(([value, label]) => ({ value, label }))],
    }] : []),
  ];
  const activityFilter = filterState("/fuel", activitySearch, activityGroups, { searchParam: "q", pageParam: "page" });

  /** Which tank: named and sent along when there is one, chosen when there are more. */
  const tankField = (id: string, defaultValue: string) =>
    tanks.length === 1 ? (
      <div className="sm:col-span-2">
        <input type="hidden" name="tank_id" value={tanks[0].id} />
        <FactList>
          <Fact label={t("fuel.tank", locale)} value={tanks[0].name} />
        </FactList>
      </div>
    ) : (
      <Field label={t("fuel.tank", locale)} htmlFor={id} required>
        <Select id={id} name="tank_id" required defaultValue={defaultValue}>
          <option value="" disabled>{t("fuel.chooseTank", locale)}</option>
          {tanks.map((tk) => (
            <option key={tk.id} value={tk.id}>{tk.name}</option>
          ))}
        </Select>
      </Field>
    );
  const tankChoices = tanks.map((tk) => ({ id: tk.id, name: tk.name, capacity: tk.capacity_l }));
  const tankLitres = (litresLabel: string) => ({ tank: t("fuel.tank", locale), choose: t("fuel.chooseTank", locale), litres: litresLabel, over: t("fuel.overCapacity", locale), unit: t("fuel.litresShort", locale) });

  /** What a tank is called and holds: to add one, and to correct one. */
  const tankFields = (prefix: string, tk?: Tank) => (
    <DialogFields>
      <Field label={t("fuel.tankName", locale)} htmlFor={`${prefix}_name`} required>
        <Input id={`${prefix}_name`} name="name" required maxLength={80} defaultValue={tk?.name} />
      </Field>
      <Field label={t("fuel.capacityL", locale)} htmlFor={`${prefix}_cap`}>
        <Input id={`${prefix}_cap`} name="capacity_l" type="number" inputMode="numeric" step="1" min={0} defaultValue={tk?.capacity_l ?? undefined} />
      </Field>
    </DialogFields>
  );
  const addTankDialog = (primary: boolean) =>
    canManage ? (
      <DialogForm
        trigger={t("fuel.addTank", locale)}
        triggerVariant={primary ? "primary" : "ghost"}
        triggerSize={primary ? "md" : "sm"}
        triggerIcon={<PlusIcon />}
        title={t("fuel.addTank", locale)}
        closeLabel={closeLabel}
        size="md"
      >
        <form action={addFuelTank}>
          {tankFields("t")}
          <DialogActions cancelLabel={cancelLabel}>
            <SubmitButton variant="primary">{t("fuel.addTank", locale)}</SubmitButton>
          </DialogActions>
        </form>
      </DialogForm>
    ) : null;
  const tankMenu = (tk: Tank) => {
    const left = standing.get(tk.id)!;
    return (
      <ActionMenu title={tk.name} label={t("common.actions", locale)} closeLabel={closeLabel}>
        <DialogForm trigger={t("fuel.editTank", locale)} triggerLook="menuItem" triggerIcon={<EditIcon />} title={t("fuel.editTank", locale)} description={tk.name} closeLabel={closeLabel} size="md">
          <form action={updateFuelTank}>
            <input type="hidden" name="tank_id" value={tk.id} />
            {tankFields(`t-${tk.id}`, tk)}
            <DialogActions cancelLabel={cancelLabel}>
              <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
            </DialogActions>
          </form>
        </DialogForm>
        <ConfirmDialog
          action={removeFuelTank} triggerLook="menuItem" triggerIcon={<TrashIcon />} triggerLabel={t("fuel.removeTank", locale)}
          title={t("fuel.removeTankTitle", locale).replace("{tank}", () => tk.name)}
          intro={left.known && left.litres >= 1 ? t("fuel.removeTankHolds", locale).replace("{litres}", litres(left.litres)) : undefined}
          consequences={[t("fuel.removeTankGone", locale), t("fuel.removeTankKeeps", locale)]}
          confirmLabel={t("fuel.removeTankYes", locale)} cancelLabel={t("confirm.keepIt", locale)} closeLabel={closeLabel}
        >
          <input type="hidden" name="tank_id" value={tk.id} />
        </ConfirmDialog>
      </ActionMenu>
    );
  };

  // == 12 Dec 2026: actions by kind (ActionBar). Diesel went out is the main job; came in, moved and
  // measured are other things to record; adding a tank is set-up; fuel cards is another page.
  const drawDialog = tanks.length > 0 && canDraw ? (
    <DialogForm
      trigger={t("fuel.logDraw", locale)}
      triggerLook="tile"
      triggerIcon={<OutTrayIcon />}
      triggerHint={t("fuel.tileOutHint", locale)}
      title={t("fuel.logDraw", locale)}
      description={t("fuel.logDrawDesc", locale)}
      closeLabel={closeLabel}
    >
      <form action={addFuelIssue}>
        <RequestIdInput action="fuel:draw" />
        <DialogFields>
          <FuelDrawMachineFields
            machines={drawMachines}
            defaultMachineId={defaultMachineId}
            farmValue={FUEL_FARM_LEVEL}
            labels={{
              machine: t("fuel.machine", locale),
              placeholder: t("fuel.selectMachine", locale),
              farmLevel: t("fuel.farmLevel", locale),
              meter: t("fuel.meter", locale),
              meterLower: t("fuel.meterLower", locale),
            }}
          />
          <Field label={t("fuel.litres", locale)} htmlFor="i_litres" required>
            <Input id="i_litres" name="litres" type="number" inputMode="decimal" step="0.1" min={0} required />
          </Field>
          {tankField("i_tank", defaultTankId)}
          {/* Cost is a farm figure: nobody is asked for one they are not shown. */}
          {costsVisible ? (
            <Field label={t("fuel.cost", locale)} htmlFor="i_cost" hint={t("fuel.drawCostHint", locale)}>
              <Input id="i_cost" name="cost" inputMode="decimal" placeholder="R" />
            </Field>
          ) : null}
          <DialogSection title={t("fuel.moreDetails", locale)}>
            <Field label={t("fuel.date", locale)} htmlFor="i_date">
              <Input id="i_date" name="date" type="date" defaultValue={today} max={today} />
            </Field>
            {operators.length > 0 ? (
              <Field label={t("fuel.driver", locale)} htmlFor="i_driver">
                <Select id="i_driver" name="driver_user_id" defaultValue="">
                  <option value="">{profile.name}</option>
                  {operators.filter((op) => op.id !== profile.id).map((op) => (
                    <option key={op.id} value={op.id}>{op.name}</option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label={t("fuel.activityLabel", locale)} htmlFor="i_activity">
              <Select id="i_activity" name="activity" defaultValue="">
                <option value="">{t("qr.fuelActivityNone", locale)}</option>
                {fuelActivitiesFor(locale).map((a) => (
                  <option key={a} value={a}>{activityLabel(a, locale)}</option>
                ))}
              </Select>
            </Field>
          </DialogSection>
        </DialogFields>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("fuel.log", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  ) : null;
  const fillDialog = tanks.length > 0 && canManage ? (
    <DialogForm
      trigger={t("fuel.logFill", locale)}
      triggerVariant="secondary"
      triggerLook="tile"
      triggerIcon={<InTrayIcon />}
      triggerHint={t("fuel.tileInHint", locale)}
      title={t("fuel.logFill", locale)}
      description={t("fuel.logFillDesc", locale)}
      closeLabel={closeLabel}
    >
      <form action={addFuelDelivery}>
        <RequestIdInput action="fuel:delivery" />
        <DialogFields>
          <TankLitresFields prefix="d" tanks={tankChoices} defaultTankId={defaultTankId} labels={tankLitres(t("fuel.litres", locale))} />
          <Field label={t("fuel.paid", locale)} htmlFor="d_cost" hint={t("fuel.costHint", locale)}>
            <Input id="d_cost" name="cost" inputMode="decimal" placeholder="R" />
          </Field>
          <Field label={t("fuel.date", locale)} htmlFor="d_date">
            <Input id="d_date" name="date" type="date" defaultValue={today} max={today} />
          </Field>
          <Field label={t("fuel.supplier", locale)} htmlFor="d_supplier">
            <Input id="d_supplier" name="supplier" list="d_suppliers" autoComplete="off" />
          </Field>
          <Field label={t("fuel.invoiceNo", locale)} htmlFor="d_invoice">
            <Input id="d_invoice" name="invoice_no" />
          </Field>
        </DialogFields>
        {/* Diesel comes from the same one or two people: their names are offered as they are typed. */}
        <datalist id="d_suppliers">
          {[...new Set(deliveries.map((d) => d.supplier?.trim()).filter((s): s is string => !!s))].slice(0, 12).map((s) => <option key={s} value={s} />)}
        </datalist>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("fuel.log", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  ) : null;

  const dipDialog = canDraw ? (
    <DialogForm
      trigger={t("fuel.addDip", locale)}
      triggerVariant="secondary"
      triggerLook="tile"
      triggerIcon={<RulerIcon />}
      triggerHint={t("fuel.tileDipHint", locale)}
      title={t("fuel.addDip", locale)}
      description={t("fuel.dipHint", locale)}
      closeLabel={closeLabel}
      size="md"
    >
      <form action={addFuelDip}>
        <RequestIdInput action="fuel:dip" />
        <DialogFields>
          {/* What the count expects is not said here: a figure in view is a figure that gets typed. */}
          <TankLitresFields prefix="dip" tanks={tankChoices} defaultTankId={defaultTankId} labels={tankLitres(t("fuel.dipLitres", locale))} />
          <Field label={t("fuel.dipDate", locale)} htmlFor="dip_date">
            <Input id="dip_date" name="dipped_on" type="date" defaultValue={today} max={today} />
          </Field>
          <Field label={t("fuel.dipNote", locale)} htmlFor="dip_note">
            <Input id="dip_note" name="note" maxLength={300} />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("fuel.addDipSubmit", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  ) : null;
  // Another page about the same work, but the place a fleet that fills up on the road starts from, so it stands with the rest.
  const cardsTile = (
    <Link href="/fuel/cards" className={actionTileClass(false)}>
      <ActionTileBody icon={<CardIcon />} label={t("fuel.tileCards", locale)} hint={t("fuel.tileCardsHint", locale)} primary={false} />
    </Link>
  );
  const cardsButton = <Link href="/fuel/cards" className={buttonVariants()}><CardIcon className="text-lg" aria-hidden />{t("fuelCards.title", locale)}</Link>;
  const monthTiles = (tanks.length > 0 ? 2 : 0) + (onCards ? 1 : 0) + (costsVisible ? 1 : 0);
  const moveDialog = canDraw && tanks.length >= 2 ? (
    <DialogForm
      trigger={t("fuel.tileMove", locale)}
      triggerVariant="secondary"
      triggerLook="tile"
      triggerIcon={<SwapIcon />}
      triggerHint={t("fuel.tileMoveHint", locale)}
      title={t("fuel.moveDiesel", locale)}
      description={t("fuel.moveHint", locale)}
      closeLabel={closeLabel}
      size="md"
    >
      <form action={addFuelTransfer}>
        <RequestIdInput action="fuel:transfer" />
        <DialogFields>
          {/* The count in view: a move that would take the source below zero asks first. */}
          <MoveDieselFields
            tanks={tanks.map((tk) => {
              const s = standing.get(tk.id)!;
              return { id: tk.id, name: tk.name, balance: s.known ? s.litres : null };
            })}
            labels={{
              from: t("fuel.moveFrom", locale),
              to: t("fuel.moveTo", locale),
              litres: t("fuel.litres", locale),
              short: t("fuel.moveShort", locale),
              shortAlready: t("fuel.moveShortAlready", locale),
              confirm: t("fuel.moveShortConfirm", locale),
              unit: t("fuel.litresShort", locale),
            }}
          />
          <Field label={t("fuel.date", locale)} htmlFor="mv_date">
            <Input id="mv_date" name="date" type="date" defaultValue={today} max={today} />
          </Field>
          <Field label={t("fuel.dipNote", locale)} htmlFor="mv_note">
            <Input id="mv_note" name="note" maxLength={500} />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={cancelLabel}>
          <SubmitButton variant="primary">{t("fuel.moveSubmit", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  ) : null;

  // What the save did. A measurement is answered with what it found: that is what it was made for.
  const measuredTank = tanks.find((tk) => tk.id === sp.measured);
  const found = measuredTank ? standing.get(measuredTank.id)?.measured : null;
  const savedWords = sp.saved === "record-removed" || sp.saved === "transfer-removed" ? t("fuel.recordRemoved", locale)
    : sp.saved === "tank-removed" ? t("fuel.tankRemoved", locale)
    : sp.saved === "dip" && measuredTank && found
      ? t("fuel.measuredFlash", locale).replace("{tank}", () => measuredTank.name).replace("{line}", () => measuredLine(found, locale))
    : sp.saved ? t("ui.saved", locale) : undefined;

  const monthStat = (label: string, value: string, href?: string) => <Stat label={label} value={value} href={href} valueClassName="text-xl sm:text-3xl" />;
  const tanksTab = (
    <div className="flex flex-col gap-6">
      {/* == The answer: what is in each tank ============================== */}
      {tanks.length > 0 ? (
        <section aria-labelledby="fuel-tanks" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ListHeading id="fuel-tanks">{t("fuel.reconciliation", locale)}</ListHeading>
            {addTankDialog(false)}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {tanks.map((tk) => (
              <TankCard
                key={tk.id} name={tk.name} capacity={tk.capacity_l} standing={standing.get(tk.id)!} moves={tanks.length > 1} locale={locale}
                menu={canManage ? tankMenu(tk) : undefined}
                lookHref={canManage ? (asked.has(tk.id) ? "/conflicts#flags" : `/fuel?view=activity&tank=${tk.id}`) : undefined}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* == This month ===================================================== */}
      {canManage ? (
        <StatGrid columns={monthTiles === 4 ? 4 : monthTiles === 3 ? 3 : 2}>
          {tanks.length > 0 ? monthStat(t("fuel.monthOut", locale), litres(monthOut)) : null}
          {tanks.length > 0 ? monthStat(t("fuel.monthIn", locale), litres(monthIn)) : null}
          {onCards ? monthStat(t("fuel.monthCards", locale), litres(monthCards), "/fuel/cards") : null}
          {costsVisible ? monthStat(t("fuel.monthCost", locale), rands(monthCost)) : null}
        </StatGrid>
      ) : (
        <StatGrid columns={2}>
          {tanks.length > 0 ? monthStat(t("fuel.yourMonth", locale), litres(myMonthOut)) : null}
          {/* Two tiles: a third stood alone with a hole beside it. */}
          {tanks.length > 0 ? monthStat(t("fuel.monthOut", locale), litres(monthOut)) : onCards ? monthStat(t("fuel.monthCards", locale), litres(monthCards)) : null}
        </StatGrid>
      )}

      {/* Flagged draws: only when there are any (a card saying "none" on every visit was clutter). */}
      {anomalies.length > 0 ? (
        <section className="flex flex-col gap-3">
          <ListHeading count={anomalies.length}>{t("fuel.anomalies", locale)}</ListHeading>
          <p className="-mt-1 text-sm text-ink-muted">{t("fuel.anomalyHint", locale)}</p>
          <RowList>
            {anomalies.map((i) => (
              <LinkRow
                key={i.id}
                href={`/machines/${i.machine_id}?tab=history`}
                title={machineName(i.machine_id)}
                figure={litres(i.litres)}
                badges={<StatusBadge tone="danger" shape="triangle" label={t("fuel.flagged", locale)} />}
                meta={[
                  shortDate(i.date, locale),
                  i.meter_reading != null ? meterReading(i.meter_reading, vehicles.get(i.machine_id ?? "")?.meter, locale) : null,
                ].filter(Boolean).join(" · ")}
              />
            ))}
          </RowList>
        </section>
      ) : null}
    </div>
  );

  const activityTab = activity.length === 0 && !activityFilter.active ? (
    <EmptyState icon={<FuelIcon />} title={t("fuel.activityNone", locale)} />
  ) : (
    <div className="flex flex-col gap-3" data-fuel-activity="">
      <FilterBar
        path="/fuel" search={activitySearch} groups={activityGroups}
        filtersLabel={t("filters.filters", locale)} clearLabel={t("filters.clearAll", locale)}
        searchField={{ label: t("fuel.searchLabel", locale), placeholder: t("fuel.searchActivity", locale), clearLabel: t("common.clearSearch", locale) }}
      />
      {shown.length === 0 ? (
        <NoMatches title={t("empty.noMatchTitle", locale)} clearHref={activityFilter.clearHref} clearLabel={t("empty.clearFilters", locale)} />
      ) : (
        <FuelActivityRows
          entries={shown} tanks={tankName} machines={vehicles} openable={new Set(machinesAll.map((m) => m.id))}
          manyTanks={tankName.size > 1} canManage={canManage} locale={locale}
        />
      )}
      <Pager
        page={page} hasOlder={matching.length > page * ACTIVITY_PAGE} href={(n) => hrefWithParams("/fuel", activitySearch, { page: n > 1 ? String(n) : "" })}
        label={t("ui.pages", locale)} newerLabel={t("ui.pageNewer", locale)} olderLabel={t("ui.pageOlder", locale)}
      />
      {cut && matching.length <= page * ACTIVITY_PAGE ? (
        <p className="text-sm text-ink-muted">{t("fuel.activityCut", locale).replace("{date}", shortDate(activity[activity.length - 1]?.date, locale))}</p>
      ) : null}
    </div>
  );

  const useTab = consumption.length === 0 ? (
    <EmptyState icon={<FuelIcon />} title={t("fuel.noConsumption", locale)} />
  ) : (
    <RowList>
      {consumption.map((row) => (
        <LinkRow
          key={row.machineId}
          href={`/machines/${row.machineId}?tab=history`}
          title={machineName(row.machineId)}
          figure={row.c.display != null ? formatConsumption(row.c, locale) : undefined}
          sub={t(row.fills === 1 ? "fuel.useOne" : "fuel.useMany", locale).replace("{litres}", litres(row.litres)).replace("{n}", num(row.fills, 0))}
          badges={(
            <>
              {row.c.trend.length > 1 ? (
                <span className="hidden w-28 sm:block">
                  <FuelTrend className="h-10 pt-2.5" when={highFill} trend={row.c.trend} unit={row.meterType === "km" ? t("fuel.perKm", locale) : t("fuel.perHr", locale)} title={t("fuel.trend", locale)} locale={locale} />
                </span>
              ) : null}
              {row.high ? <StatusBadge tone="danger" shape="triangle" label={t("fuel.highLatest", locale)} /> : null}
            </>
          )}
          meta={row.c.display == null && row.meterType !== "none" ? t("fuel.needMoreData", locale) : undefined}
        />
      ))}
    </RowList>
  );

  return (
    <PageContainer size="wide">
      <PageHeader title={t("fuel.title", locale)} lead={t("fuel.subtitle", locale)} infoKey="fuel" locale={locale} />

      {tanks.length > 0 ? (
        <ActionBar
          tiles
          primary={drawDialog ?? fillDialog}
          record={[drawDialog ? fillDialog : null, moveDialog, dipDialog, canManage ? cardsTile : null]}
        />
      ) : onCards && canManage ? (
        <ActionBar primary={cardsButton} setup={[addTankDialog(false)]} />
      ) : null}

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={savedWords} />

      {cardsToCheck > 0 ? (
        <RowList>
          <LinkRow
            href="/fuel/cards"
            lead={<span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-status-due/15 text-base text-status-due"><CardIcon /></span>}
            title={countLabel(cardsToCheck, "fuelCards.toCheckOne", "fuelCards.toCheckMany", locale)}
          />
        </RowList>
      ) : null}

      {tanks.length === 0 && !onCards && activity.length === 0 ? (
        // Fuel comes out of a tank of their own or off a card at a garage, and a fleet on cards has no tank to add:
        // until 29 Dec 2026 this screen offered only the tank, and nothing in the app led to the cards.
        <GetStarted
          icon={<FuelIcon />}
          title={t(canManage ? "fuel.startTitle" : "fuel.noTanksTitle", locale)}
          hint={t(canManage ? "fuel.startHint" : "fuel.activityNone", locale)}
          action={addTankDialog(true)}
          secondaryAction={canManage ? <Link href="/fuel/cards" className={buttonVariants({ variant: "secondary" })}>{t("fuelCards.bringIn", locale)}</Link> : undefined}
        />
      ) : (
        // Three parts, a tap apart, instead of one long page (28 Dec 2026, open request 46: "the same feel" as the
        // map's page): what is in the tanks (with this month and anything flagged), every litre that moved, and use
        // per machine.
        <Tabs
          param="view"
          defaultTab={readTab(sp.view, ["tanks", "activity", "use"]) ?? "tanks"}
          tabs={[
            { key: "tanks", label: t(tanks.length > 0 ? "fuel.tabTanks" : "fuel.tabMonth", locale), content: tanksTab },
            { key: "activity", label: t("fuel.tabActivity", locale), content: activityTab },
            { key: "use", label: t("fuel.tabUse", locale), content: useTab },
          ]}
        />
      )}
      {canManage && (tanks.length > 0 || onCards) ? (
        <GoToLinks label={t("goTo.label", locale)} links={[
          { href: "/reports?tab=fuel", label: t("nav.reports", locale) },
          { href: "/machines", label: t("nav.machines", locale) },
        ]} />
      ) : null}
    </PageContainer>
  );
}
