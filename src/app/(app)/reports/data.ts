import type { SupabaseClient } from "@supabase/supabase-js";
import { costPerMeter, REPAIR_KINDS, costKind } from "@/lib/cost";
import { computeConsumption, type FuelIssueRow } from "@/lib/fuel";
import { wrongOdometer } from "@/lib/fuel-cards";
import {
  computeUtilisation, analysisWindow, DEFAULT_HOURS_PER_DAY, DEFAULT_KM_PER_DAY,
  type MeterReadingLite,
} from "@/lib/analytics";
import { budgetProgress, type Budget, type BudgetCostRow, type BudgetStatus } from "@/lib/budgets";
import { readAll } from "@/lib/supabase/read-all";
import { must, mustAll } from "@/lib/supabase/must";
import { isIsoDate } from "@/lib/ids";
import { localDay } from "@/lib/format";
import { buildXlsx, gridSheet, type SheetGrid, type XlsxSheet } from "@/lib/xlsx";
import { lifetimeReading, onOneMeter, replacementsByMachine, type MeterReplacement } from "@/lib/meter-life";

export type ReportFilters = { from: string | null; to: string | null; includeInactive: boolean; group: string | null };

type CostRow = {
  machineId: string; name: string;
  /** Spent in the period, from the cost ledger; `other` is workshops' invoices, insurance and contracts, finance and hire. */
  fuel: number; parts: number; labour: number; other: number; total: number;
  tco: number; perHour: number | null; perKm: number | null; meterType: string;
  /** Support equipment (20261114090100) keeps its repair spend; TCO and cost per hour/km are
   *  not computed for it (tco 0, perHour/perKm null), on any plan. */
  equipment: boolean;
};
export type ReportData = {
  costPerMachine: CostRow[];
  /** All of it: the vehicles above, and what was spent on no vehicle in particular. */
  spentTotal: number;
  byType: { type: string; total: number }[];
  /** Period repairs and maintenance (parts, labour, workshops) split by profile, so a company total never
   *  silently omits support equipment and the two are labelled apart. */
  maintenanceByProfile: { full: { assets: number; total: number }; equipment: { assets: number; total: number } };
  compliance: { ok: number; dueSoon: number; overdue: number; overdueList: { name: string; task: string }[] };
  problems: {
    topParts: { name: string; count: number }[];
    topFaults: { name: string; count: number }[];
    breaksMostOften: { name: string; count: number }[];
  };
  fuel: {
    perMachine: { machineId: string; name: string; meterType: string; litres: number; spend: number; consumption: number | null }[];
    totalLitres: number;
    totalSpend: number;
    purchasedLitres: number;
    purchasedSpend: number;
  };
  contractors: {
    outstandingQuotes: { count: number; value: number };
    outstandingInvoices: { count: number; value: number };
    byStatus: { status: string; count: number }[];
    responsiveness: { requestedToViewedHrs: number | null; viewedToQuotedHrs: number | null; sample: number };
    spendViaContractors: number;
    perContractor: { workshopId: string; name: string; requests: number; quoted: number; invoiced: number; spend: number }[];
  };
  // Budgets & budget-vs-actual (G1 · FR-10.4). Actual summed from cost_entries for each
  // budget's own scope + period (independent of the report period).
  budgets: {
    id: string; machineId: string | null; scope: string; category: string | null;
    periodType: string; periodStart: string; periodEnd: string;
    amount: number; actual: number; variance: number; pct: number | null; status: BudgetStatus;
  }[];
  // Utilisation & downtime (G1 · §23) over the analysis window (report period, or a
  // trailing window for "all time"). used/idle in the machine's meter unit.
  utilisation: {
    window: { from: string; to: string };
    perMachine: {
      machineId: string; name: string; meterType: string;
      used: number | null; pct: number | null; idle: number | null; downtimeDays: number;
    }[];
  };
  groups: string[];
};

type Machine = { id: string; name: string; status: string; current_reading: number | null; meter_type: string; location: string | null; profile?: string | null };
type JC = { id: string; machine_id: string; type: string; parts_total_cents: number; labour_total_cents: number; other_total_cents: number; total_cents: number; date_out: string | null };
type Cost = { machine_id: string | null; amount_cents: number | null; type: string; source_type?: string | null; occurred_on: string | null };
type WR = { id: string; machine_id: string; workshop_id: string | null; status: string; quote_amount_cents: number | null; invoice_amount_cents: number | null; created_at: string };
type WRE = { work_request_id: string; to_status: string; created_at: string };

/** Parse report filters from URL search params. */
export function parseFilters(sp: { from?: string; to?: string; inactive?: string; group?: string }): ReportFilters {
  // A real date, not only its shape: Postgres refuses `2026-02-30`, and reads fail loudly.
  const iso = (v?: string) => (isIsoDate(v) ? v : null);
  const group = (sp.group ?? "").trim();
  return { from: iso(sp.from), to: iso(sp.to), includeInactive: sp.inactive === "1", group: group === "" ? null : group };
}

const inRange = (d: string | null, f: ReportFilters) =>
  d != null && (f.from == null || d >= f.from) && (f.to == null || d <= f.to);

/** Fetch + aggregate all report families under RLS (farm-scoped). Retired/sold machines
 *  are excluded unless `includeInactive` (Scope §4.1 / C8). An optional per-site/group
 *  filter narrows to machines whose location matches (FR-11.3; graceful until multi-site
 *  ships in F7). TCO = every non-deleted cost_entry per asset (purchase + finance + fuel +
 *  parts + labour + invoices + other); cost-per-hour / cost-per-km use lifetime TCO ÷
 *  lifetime meter (fixes D-2), a replaced meter's own hours included, identical to the machine-detail page. */
export async function getReportData(
  supabase: SupabaseClient,
  f: ReportFilters,
  farmId?: string | null,
  options: { serviceRole?: boolean } = {},
): Promise<ReportData> {
  // Only the service-only scheduled worker selects raw cost columns. Masked views
  // intentionally run under their RLS-bound owner, even for a service client with no
  // user session. A trusted read must therefore name the farm the engine claimed.
  if (options.serviceRole && !farmId) throw new Error("Service report reads require a farm");
  const operational = (table: string) => options.serviceRole ? table : `${table}_visible`;
  // Multi-site (F7): when acting in a specific farm, scope every farm-keyed query to it.
  // Single-farm users are unaffected (RLS already scopes to their one farm). `workshops`
  // has no farm_id, it stays RLS-scoped; contractor rollups key off farm-scoped requests.
  const byFarm = <Q,>(q: Q): Q =>
    farmId ? (q as { eq(c: string, v: string): Q }).eq("farm_id", farmId) : q;
  // Analysis window for utilisation/downtime (bounded; a trailing window for "all time").
  const win = analysisWindow(f.from, f.to);
  const results = await Promise.all([
    byFarm(supabase.from("machines").select("id, name, status, current_reading, meter_type, location, profile").is("deleted_at", null)),
    readAll(() => byFarm(supabase.from(operational("job_cards")).select("id, machine_id, type, parts_total_cents, labour_total_cents, other_total_cents, total_cents, date_out").is("deleted_at", null))),
    readAll(() => byFarm(supabase.from("job_card_lines").select("description, job_card_id").eq("kind", "part").is("deleted_at", null))),
    readAll(() => byFarm(supabase.from("faults").select("category, machine_id, created_at").is("deleted_at", null))),
    readAll(() => byFarm(supabase.from("service_plan_lines").select("machine_id, task, status").is("deleted_at", null))),
    readAll(() => byFarm(supabase.from("cost_entries").select("machine_id, amount_cents, type, source_type, occurred_on").is("deleted_at", null))),
    readAll(() => byFarm(supabase.from(operational("fuel_issues")).select("id, machine_id, date, litres, meter_reading, cost_cents").is("deleted_at", null))),
    readAll(() => byFarm(supabase.from(operational("fuel_deliveries")).select("date, litres, price_per_l_cents, cost_cents").is("deleted_at", null))),
    readAll(() => byFarm(supabase.from(operational("work_requests")).select("id, machine_id, workshop_id, status, quote_amount_cents, invoice_amount_cents, created_at").is("deleted_at", null))),
    readAll(() => byFarm(supabase.from("work_request_events").select("work_request_id, to_status, created_at").is("deleted_at", null))),
    supabase.from("workshops").select("id, name"),
    byFarm(supabase.from("budgets").select("id, machine_id, category, period_type, period_start, period_end, amount_cents, note").is("deleted_at", null).order("period_start", { ascending: false })),
    // Meter readings inside the analysis window, utilisation (net metered delta ÷ capacity).
    readAll(() => byFarm(supabase.from("meter_readings").select("machine_id, reading, reading_date").gte("reading_date", win.from).lte("reading_date", win.to).is("deleted_at", null))),
    // Downtime days per machine, reconstructed from the audit-log status trail (0361 rpc).
    supabase.rpc("fleet_downtime", { p_from: win.from, p_to: win.to }),
    // Fuel bought on a card (20261229130000): what each vehicle took, and what nobody has said the vehicle of yet.
    options.serviceRole
      ? readAll(() => byFarm(supabase.from("fuel_card_transactions").select("id, machine_id, occurred_at, litres, odometer, amount_cents, flags").not("machine_id", "is", null)))
      : readAll(() => byFarm(supabase.from("vehicle_fuel").select("id, machine_id, date, litres, meter_reading, cost_cents").eq("source", "card"))),
    readAll(() => byFarm(supabase.from("fuel_card_transactions").select("id, occurred_at, litres, amount_cents").is("machine_id", null))),
    readAll(() => byFarm(supabase.from("meter_replacements").select("id, machine_id, replaced_on, previous_reading, new_reading").is("deleted_at", null))),
  ]);
  // Every read or none: one failed read used to become zeros in a report that was then
  // downloaded, or emailed to an accountant on the 1st, as the real thing.
  mustAll(results, "reports:data");
  const [{ data: mData }, { data: jcData }, { data: partData }, { data: faultData }, { data: splData }, { data: costData }, { data: fuelData }, { data: delData }, { data: wrData }, { data: wreData }, { data: wsData }, { data: budgetData }, { data: readingData }, { data: downtimeData }, { data: cardData }, { data: looseData }, { data: replacedData }] = results;
  const replaced = replacementsByMachine(replacedData as (MeterReplacement & { machine_id: string })[] | null);

  const machines = (mData as Machine[] | null) ?? [];
  const activeFilter = (m: Machine) => f.includeInactive || (m.status !== "retired" && m.status !== "sold");
  const groupFilter = (m: Machine) => f.group == null || (m.location ?? "") === f.group;
  const allowed = new Set(machines.filter((m) => activeFilter(m) && groupFilter(m)).map((m) => m.id));
  const mById = Object.fromEntries(machines.map((m) => [m.id, m]));
  const groups = [...new Set(machines.map((m) => (m.location ?? "").trim()).filter((l) => l !== ""))].sort();
  const jcs = ((jcData as JC[] | null) ?? []).filter((j) => allowed.has(j.machine_id) && inRange(j.date_out, f));
  const jcById = Object.fromEntries(jcs.map((j) => [j.id, j]));

  // Support equipment: maintenance spend yes, ownership analytics no (20261114090200).
  const isEquipment = (id: string) => mById[id]?.profile === "equipment";

  // Lifetime TCO per machine (all cost types; not period-filtered, TCO is a lifetime metric).
  const tcoByMachine = new Map<string, number>();
  for (const c of (costData as Cost[] | null) ?? []) {
    if (c.machine_id == null || !allowed.has(c.machine_id) || isEquipment(c.machine_id)) continue;
    tcoByMachine.set(c.machine_id, (tcoByMachine.get(c.machine_id) ?? 0) + (c.amount_cents ?? 0));
  }

  // 1) Cost per machine: what the ledger says was spent on it in the period, + lifetime TCO + per-hour/km. Until 30 Dec
  //    2026 the period columns counted finished job cards only, so a truck showed R3 600,00 a year here and R115 503,42 in
  //    the budgets lower down the same page.
  const NOTHING = { fuel: 0, parts: 0, labour: 0, other: 0, total: 0, repairs: 0 };
  const agg = new Map<string, typeof NOTHING>();
  let spentTotal = 0;
  for (const c of (costData as Cost[] | null) ?? []) {
    const kind = costKind(c);
    if (kind === "purchase" || !inRange(c.occurred_on, f)) continue;
    if (c.machine_id != null && !allowed.has(c.machine_id)) continue;
    const cents = Number(c.amount_cents ?? 0);
    spentTotal += cents;
    if (c.machine_id == null) continue;
    const a = agg.get(c.machine_id) ?? { ...NOTHING };
    a[kind === "fuel" || kind === "parts" || kind === "labour" ? kind : "other"] += cents;
    a.total += cents;
    if (REPAIR_KINDS.includes(kind)) a.repairs += cents;
    agg.set(c.machine_id, a);
  }
  const costPerMachine: CostRow[] = [...allowed]
    .map((id) => {
      const m = mById[id];
      const { fuel, parts, labour, other, total } = agg.get(id) ?? NOTHING;
      const tco = tcoByMachine.get(id) ?? 0;
      const reading = lifetimeReading(m?.current_reading ?? null, replaced.get(id) ?? []);
      const equipment = isEquipment(id);
      const perHour = !equipment && m?.meter_type === "hours" ? costPerMeter(tco, reading) : null;
      const perKm = !equipment && m?.meter_type === "km" ? costPerMeter(tco, reading) : null;
      return { machineId: id, name: m?.name ?? "-", fuel, parts, labour, other, total, tco, perHour, perKm, meterType: m?.meter_type ?? "none", equipment };
    })
    .filter((r) => r.tco > 0 || r.total > 0)
    .sort((x, y) => y.total - x.total || y.tco - x.tco);

  // 1b) What of it was repairs and maintenance, fleet assets and support equipment labelled apart.
  const maintenanceByProfile = { full: { assets: 0, total: 0 }, equipment: { assets: 0, total: 0 } };
  for (const [id, a] of agg) {
    if (!a.repairs) continue;
    const side = isEquipment(id) ? maintenanceByProfile.equipment : maintenanceByProfile.full;
    side.assets += 1;
    side.total += a.repairs;
  }

  // 2) Spend by job type (period).
  const typeMap = new Map<string, number>();
  for (const j of jcs) typeMap.set(j.type, (typeMap.get(j.type) ?? 0) + j.total_cents);
  const byType = [...typeMap.entries()].map(([type, total]) => ({ type, total })).sort((a, b) => b.total - a.total);

  // 3) Service compliance (status counts + overdue list, active machines).
  const compliance = { ok: 0, dueSoon: 0, overdue: 0, overdueList: [] as { name: string; task: string }[] };
  for (const l of (splData as { machine_id: string; task: string; status: string }[] | null) ?? []) {
    if (!allowed.has(l.machine_id)) continue;
    if (l.status === "overdue") { compliance.overdue++; compliance.overdueList.push({ name: mById[l.machine_id]?.name ?? "-", task: l.task }); }
    else if (l.status === "due_soon") compliance.dueSoon++;
    else compliance.ok++;
  }

  // 4) Recurring problems: top replaced parts + top fault categories + per-machine
  //    "breaks most often" (repeat repair job cards + faults per machine, FR-11.2).
  const partMap = new Map<string, number>();
  for (const p of (partData as { description: string | null; job_card_id: string }[] | null) ?? []) {
    if (!jcById[p.job_card_id]) continue;
    const key = (p.description ?? "-").trim() || "-";
    partMap.set(key, (partMap.get(key) ?? 0) + 1);
  }
  const breakMap = new Map<string, number>();
  for (const j of jcs) if (j.type === "repair") breakMap.set(j.machine_id, (breakMap.get(j.machine_id) ?? 0) + 1);
  const faultMap = new Map<string, number>();
  for (const ft of (faultData as { category: string | null; machine_id: string; created_at: string }[] | null) ?? []) {
    if (!allowed.has(ft.machine_id) || !inRange(localDay(ft.created_at), f)) continue;
    const key = (ft.category ?? "uncategorised").trim() || "uncategorised";
    faultMap.set(key, (faultMap.get(key) ?? 0) + 1);
    breakMap.set(ft.machine_id, (breakMap.get(ft.machine_id) ?? 0) + 1);
  }
  const top = (m: Map<string, number>) => [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 10);
  const breaksMostOften = [...breakMap.entries()]
    .map(([id, count]) => ({ name: mById[id]?.name ?? "-", count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // 5) Fuel, period litres/spend per machine (draws) + lifetime consumption; plus the
  //    farm-level purchased totals (deliveries). Farm-level draws (machine_id null) are
  //    counted in totals but not in the per-machine table.
  type FI = { id: string; machine_id: string | null; date: string; litres: number | null; meter_reading: number | null; cost_cents: number | null };
  // The service worker reads the table itself, so it says here what `vehicle_fuel` says for a person: kilometres measure a
  // vehicle that counts them, and not when they were keyed in wrong.
  type CardRow = { id: string; machine_id: string; occurred_at: string; litres: number; odometer: number | null; amount_cents: number; flags: string[] };
  const cardFills: FI[] = options.serviceRole
    ? ((cardData as unknown as CardRow[] | null) ?? []).map((c) => ({
        id: c.id, machine_id: c.machine_id, date: localDay(c.occurred_at), litres: Number(c.litres), cost_cents: Number(c.amount_cents),
        meter_reading: mById[c.machine_id]?.meter_type === "km" && !wrongOdometer(c.flags) ? c.odometer : null,
      }))
    : ((cardData as unknown as FI[] | null) ?? []);
  const fuelIssues = [...((fuelData as FI[] | null) ?? []), ...cardFills].filter((i) => i.machine_id == null || allowed.has(i.machine_id));
  const allIssuesByMachine = new Map<string, FuelIssueRow[]>();
  const periodByMachine = new Map<string, { litres: number; spend: number }>();
  let totalLitres = 0;
  let totalSpend = 0;
  for (const i of fuelIssues) {
    const inP = inRange(i.date, f);
    if (inP) { totalLitres += i.litres ?? 0; totalSpend += i.cost_cents ?? 0; }
    // Fuel-use analysis is never shown for support equipment, even for draws recorded before
    // it was converted; they still count in the period totals above.
    if (i.machine_id == null || isEquipment(i.machine_id)) continue;
    const all = allIssuesByMachine.get(i.machine_id) ?? [];
    all.push({ id: i.id, date: i.date, litres: i.litres, meter_reading: i.meter_reading, cost_cents: i.cost_cents });
    allIssuesByMachine.set(i.machine_id, all);
    if (inP) {
      const p = periodByMachine.get(i.machine_id) ?? { litres: 0, spend: 0 };
      p.litres += i.litres ?? 0; p.spend += i.cost_cents ?? 0;
      periodByMachine.set(i.machine_id, p);
    }
  }
  const fuelPerMachine = [...allIssuesByMachine.entries()]
    .map(([id, rows]) => {
      const m = mById[id];
      const p = periodByMachine.get(id) ?? { litres: 0, spend: 0 };
      const c = computeConsumption(rows, m?.meter_type ?? "none");
      return { machineId: id, name: m?.name ?? "-", meterType: m?.meter_type ?? "none", litres: p.litres, spend: p.spend, consumption: c.display };
    })
    .filter((r) => r.litres > 0 || r.spend > 0)
    .sort((a, b) => b.spend - a.spend || b.litres - a.litres);

  let purchasedLitres = 0;
  let purchasedSpend = 0;
  for (const d of (delData as { date: string; litres: number | null; price_per_l_cents: number | null; cost_cents: number | null }[] | null) ?? []) {
    if (!inRange(d.date, f)) continue;
    purchasedLitres += d.litres ?? 0;
    // The total as it was typed; a delivery from before 30 Dec 2026 has only its price a litre.
    purchasedSpend += d.cost_cents ?? Math.round((d.litres ?? 0) * (d.price_per_l_cents ?? 0));
  }
  // A card buys it and puts it in the vehicle in one go, so it is counted here too, also the fill nobody has placed yet.
  const loose = ((looseData as { occurred_at: string; litres: number; amount_cents: number }[] | null) ?? [])
    .map((c) => ({ date: localDay(c.occurred_at), litres: Number(c.litres), cost_cents: Number(c.amount_cents) }));
  for (const c of [...cardFills, ...loose]) {
    if (!inRange(c.date, f)) continue;
    purchasedLitres += Number(c.litres ?? 0);
    purchasedSpend += Number(c.cost_cents ?? 0);
  }

  // 6) Contractor analytics (F13), outstanding quote/invoice value, work-request
  //    throughput, contractor responsiveness (requested→viewed→quoted from the event
  //    log), and spend via contractors (cost_entries type=invoice, period-filtered).
  //    Farm-scoped by RLS; retired/sold machines excluded via `allowed`.
  const wrs = ((wrData as WR[] | null) ?? []).filter((w) => allowed.has(w.machine_id));
  const wrAllowedIds = new Set(wrs.map((w) => w.id));
  const wsName = Object.fromEntries(((wsData as { id: string; name: string }[] | null) ?? []).map((w) => [w.id, w.name]));

  const outstandingQuotes = { count: 0, value: 0 };
  const outstandingInvoices = { count: 0, value: 0 };
  const statusMap = new Map<string, number>();
  const perContractorMap = new Map<string, { requests: number; quoted: number; invoiced: number; spend: number }>();
  const ensureWs = (id: string) => {
    const cur = perContractorMap.get(id) ?? { requests: 0, quoted: 0, invoiced: 0, spend: 0 };
    perContractorMap.set(id, cur);
    return cur;
  };
  for (const w of wrs) {
    statusMap.set(w.status, (statusMap.get(w.status) ?? 0) + 1);
    if (w.status === "quoted") { outstandingQuotes.count++; outstandingQuotes.value += w.quote_amount_cents ?? 0; }
    if (w.status === "invoiced") { outstandingInvoices.count++; outstandingInvoices.value += w.invoice_amount_cents ?? 0; }
    if (w.workshop_id) {
      const c = ensureWs(w.workshop_id);
      c.requests++;
      if (w.quote_amount_cents != null) c.quoted++;
      if (w.invoice_amount_cents != null) c.invoiced++;
    }
  }
  const byStatus = [...statusMap.entries()].map(([status, count]) => ({ status, count }));

  // Responsiveness: per request, requested (created_at) → first 'viewed' → first 'quoted'.
  const firstEvent = new Map<string, { viewed?: string; quoted?: string }>();
  for (const e of (wreData as WRE[] | null) ?? []) {
    if (!wrAllowedIds.has(e.work_request_id)) continue;
    if (e.to_status !== "viewed" && e.to_status !== "quoted") continue;
    const cur = firstEvent.get(e.work_request_id) ?? {};
    const slot = e.to_status as "viewed" | "quoted";
    if (!cur[slot] || e.created_at < cur[slot]!) cur[slot] = e.created_at;
    firstEvent.set(e.work_request_id, cur);
  }
  const HOUR = 3600 * 1000;
  let rtvSum = 0, rtvN = 0, vtqSum = 0, vtqN = 0, sample = 0;
  const createdById = new Map(wrs.map((w) => [w.id, w.created_at]));
  for (const [id, ev] of firstEvent.entries()) {
    const created = createdById.get(id);
    if (created && ev.viewed) { rtvSum += (new Date(ev.viewed).getTime() - new Date(created).getTime()) / HOUR; rtvN++; }
    if (ev.viewed && ev.quoted) { vtqSum += (new Date(ev.quoted).getTime() - new Date(ev.viewed).getTime()) / HOUR; vtqN++; }
    if (ev.viewed || ev.quoted) sample++;
  }
  const round1 = (n: number) => Math.round(n * 10) / 10;

  // Spend via contractors, the invoice cost entries (the F1 invoice→cost path), in range.
  let spendViaContractors = 0;
  for (const c of (costData as Cost[] | null) ?? []) {
    if (c.type !== "invoice" || c.machine_id == null || !allowed.has(c.machine_id)) continue;
    if (!inRange(c.occurred_on, f)) continue;
    spendViaContractors += c.amount_cents ?? 0;
  }
  // Attribute invoice spend to contractors via their invoiced requests (best-effort split
  // when a machine has one contractor; otherwise counted in the total above).
  for (const w of wrs) {
    if (w.workshop_id && w.invoice_amount_cents != null && (w.status === "invoiced" || w.status === "closed")) {
      ensureWs(w.workshop_id).spend += w.invoice_amount_cents;
    }
  }
  const perContractor = [...perContractorMap.entries()]
    .map(([workshopId, v]) => ({ workshopId, name: wsName[workshopId] ?? "-", ...v }))
    .sort((a, b) => b.spend - a.spend || b.requests - a.requests);

  // 7) Budgets (G1 · FR-10.4), budget-vs-actual per budget. Actual is summed from the
  //    cost ledger over each budget's OWN scope + period (not the report filter). A
  //    machine-scoped budget on an excluded (retired/sold/other-group) machine is hidden.
  const budgetCostRows = ((costData as Cost[] | null) ?? []) as BudgetCostRow[];
  const budgets = ((budgetData as Budget[] | null) ?? [])
    .filter((b) => b.machine_id == null || allowed.has(b.machine_id))
    .map((b) => {
      const p = budgetProgress(budgetCostRows, b);
      return {
        id: b.id, machineId: b.machine_id, scope: b.machine_id ? (mById[b.machine_id]?.name ?? "-") : "",
        category: b.category, periodType: b.period_type, periodStart: b.period_start, periodEnd: b.period_end,
        amount: b.amount_cents, actual: p.actual, variance: p.variance, pct: p.pct, status: p.status,
      };
    });

  // 8) Utilisation & downtime (G1 · §23) over the analysis window. Capacity/day comes from
  //    farm settings (same as machine detail) so the two surfaces agree; downtime is the
  //    audit-log-reconstructed days-down from the 0361 rpc (rows for other farms filtered
  //    out by `allowed`). Utilisation uses the net metered delta ÷ available capacity.
  let hoursPerDay = DEFAULT_HOURS_PER_DAY;
  let kmPerDay = DEFAULT_KM_PER_DAY;
  if (farmId) {
    const farmRow = must(await supabase.from("farms").select("settings").eq("id", farmId).maybeSingle(), "reports:farm-settings");
    const s = ((farmRow as { settings: Record<string, unknown> } | null)?.settings ?? {}) as Record<string, unknown>;
    hoursPerDay = Number(s.utilisation_hours_per_day) || DEFAULT_HOURS_PER_DAY;
    kmPerDay = Number(s.utilisation_km_per_day) || DEFAULT_KM_PER_DAY;
  }
  const downtimeByMachine = new Map<string, number>();
  for (const d of (downtimeData as { machine_id: string; down_days: number | null }[] | null) ?? []) {
    downtimeByMachine.set(d.machine_id, Number(d.down_days ?? 0));
  }
  const readingsByMachine = new Map<string, MeterReadingLite[]>();
  for (const r of (readingData as { machine_id: string; reading: number | null; reading_date: string | null }[] | null) ?? []) {
    if (!allowed.has(r.machine_id)) continue;
    const arr = readingsByMachine.get(r.machine_id) ?? [];
    arr.push({ reading: r.reading, reading_date: r.reading_date });
    readingsByMachine.set(r.machine_id, arr);
  }
  const utilPerMachine = [...allowed]
    .map((id) => {
      const m = mById[id];
      const u = computeUtilisation(onOneMeter(readingsByMachine.get(id) ?? [], replaced.get(id) ?? []), m?.meter_type ?? "none", win.from, win.to, hoursPerDay, kmPerDay);
      return { machineId: id, name: m?.name ?? "-", meterType: m?.meter_type ?? "none", used: u.used, pct: u.pct, idle: u.idle, downtimeDays: downtimeByMachine.get(id) ?? 0 };
    })
    .filter((r) => r.meterType !== "none" || r.downtimeDays > 0)
    .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.downtimeDays - a.downtimeDays);

  return {
    costPerMachine, spentTotal, byType, maintenanceByProfile, compliance,
    problems: { topParts: top(partMap), topFaults: top(faultMap), breaksMostOften },
    fuel: { perMachine: fuelPerMachine, totalLitres, totalSpend, purchasedLitres, purchasedSpend },
    contractors: {
      outstandingQuotes, outstandingInvoices, byStatus,
      responsiveness: {
        requestedToViewedHrs: rtvN ? round1(rtvSum / rtvN) : null,
        viewedToQuotedHrs: vtqN ? round1(vtqSum / vtqN) : null,
        sample,
      },
      spendViaContractors, perContractor,
    },
    budgets,
    utilisation: { window: win, perMachine: utilPerMachine },
    groups,
  };
}

/** Serialise a grid to RFC-4180 CSV (quoted fields, CRLF). */
/**
 * One quoted CSV cell. Text that begins like a spreadsheet formula (=, +, -, @, or a tab
 * or carriage return) gets a leading apostrophe, so a machine called "=HYPERLINK(...)"
 * opens in Excel as the words it is rather than as a formula that runs on the bookkeeper's
 * computer. Numbers, and text that is just a signed amount ("-120,50"), are left alone.
 */
export function csvCell(f: string | number): string {
  let v = String(f);
  if (typeof f === "string" && /^[=+\-@\t\r]/.test(v) && !/^[+-]?\d[\d\s]*([.,]\d+)?$/.test(v)) v = `'${v}`;
  return `"${v.replace(/"/g, '""')}"`;
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

export function csvResponse(filename: string, csv: string): Response {
  return new Response("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

/** One or more sheets as an Excel file to download. */
export function workbookResponse(name: string, sheets: XlsxSheet[]): Response {
  return new Response(new Uint8Array(buildXlsx(sheets)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}.xlsx"`,
    },
  });
}

/**
 * What a "Spreadsheet" button gives: an Excel file, where a computer set to South Africa opens a CSV with every column in
 * the first one (29 Dec 2026). The same address without `as=xlsx` still answers with the CSV, for a program that wants it.
 */
export function spreadsheetResponse(request: Request, name: string, sheet: string, rows: SheetGrid): Response {
  if (new URL(request.url).searchParams.get("as") !== "xlsx") return csvResponse(`${name}.csv`, toCsv(rows));
  return workbookResponse(name, [gridSheet(sheet, rows)]);
}

export const centsToR = (c: number) => (c / 100).toFixed(2);
