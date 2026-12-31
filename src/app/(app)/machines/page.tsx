import Link from "next/link";
import { requireProfile, currentFarmId, farmAllows } from "@/lib/auth";
import { farmPermissionState } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { sanitiseFilterTerm } from "@/lib/search-filter";
import { errorMessage } from "@/lib/errors";
import { localeOf, t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { costPerMeter } from "@/lib/cost";
import { meterReading, num, todayLocal, whenText } from "@/lib/format";
import { SETTING_NUMBERS } from "@/lib/settings";
import {
  MACHINE_TYPES,
  machineTypesFor,
  MACHINE_STATUSES,
  isEquipmentEligible,
  typeLabel,
  statusLabel,
} from "@/lib/machine-options";
import { AssetViews, readAssetView, type CapacitySummary } from "@/components/machines/asset-views";
import { Card } from "@/components/ui/card";
import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { MachineStatus, ServiceStatus } from "@/components/ui/status";
import { buttonVariants } from "@/components/ui/button";
import { GetStarted, NoMatches, AllClear, EmptyState } from "@/components/ui/empty-state";
import { FilterBar, type ChipOption, type FilterGroup } from "@/components/ui/filter-bar";
import { hrefWithParams } from "@/components/ui/filter-state";
import { withTab } from "@/components/ui/tabs-url";
import { Flash } from "@/components/ui/flash";
import { Photo } from "@/components/ui/photo";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ActionMenu } from "@/components/ui/action-menu";
import { menuItemClass } from "@/components/ui/menu-item";
import { MachinesIcon, PlusIcon, ChevronRightIcon, GaugeIcon, InTrayIcon, QrIcon } from "@/components/ui/icons";
import { mustAll, soft } from "@/lib/supabase/must";
import { MachineTypeIcon } from "@/components/ui/machine-icons";
import { keepWords } from "@/components/ui/keep-words";
import { LogReadingDialog } from "@/components/machine/log-reading";
import { lifetimeReading, replacementsByMachine, type MeterReplacement } from "@/lib/meter-life";
import { SetupCard } from "@/components/setup/setup-card";
import { setupProgress, teamSize } from "@/lib/setup-progress";
import { DeniedNote } from "@/components/denied-note";

type MachineRow = {
  id: string;
  farm_id: string;
  name: string;
  type: string;
  make: string | null;
  model: string | null;
  year: number | null;
  reg_no: string | null;
  status: string;
  meter_type: string;
  current_reading: number | null;
  current_reading_date: string | null;
  cost_centre: string | null;
  primary_attachment_id: string | null;
  profile: string;
};

type SP = {
  /** fleet (default) or equipment: the two views of one register. */
  view?: string;
  type?: string;
  status?: string;
  q?: string;
  sort?: string;
  dir?: string;
  retired?: string;
  imported?: string;
  skipped?: string;
  fields_skipped?: string;
  cc?: string;
  dept?: string;
  service?: string;
  problems?: string;
  reading?: string;
  error?: string;
  saved?: string;
  denied?: string;
};

const SERVICE_FILTERS = ["due", "overdue", "none"] as const;
const SORTS = ["attention", "reading", "lastread"] as const;

/** Below this many machines a search box and a filter panel are clutter, not help. */
const FILTERS_FROM = 6;

const worst = (a: string, b: string) => {
  const rank: Record<string, number> = { overdue: 3, due_soon: 2, ok: 1 };
  return (rank[b] ?? 0) > (rank[a] ?? 0) ? b : a;
};

export default async function MachinesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const profile = await requireProfile();
  const raw = await searchParams;
  // Only values the enum columns can hold: Postgres refuses any other, which (reads now
  // failing loudly) would turn a stale or hand-edited link into the error screen.
  const sp = {
    ...raw,
    type: raw.type && (MACHINE_TYPES as readonly string[]).includes(raw.type) ? raw.type : undefined,
    status: raw.status && (MACHINE_STATUSES as readonly string[]).includes(raw.status) ? raw.status : undefined,
  };
  const locale = profile.lang;

  // `sort` is "" (name) or one of SORTS; a legacy `sort=name` from an old link reads as name.
  const sort = (SORTS as readonly string[]).includes(sp.sort ?? "") ? (sp.sort as (typeof SORTS)[number]) : "";
  // Name reads A to Z by default; the highest reading is the useful end of that one.
  const dir = sp.dir === "asc" || sp.dir === "desc" ? sp.dir : sort === "reading" ? "desc" : "asc";
  const service = (SERVICE_FILTERS as readonly string[]).includes(sp.service ?? "") ? sp.service! : "";
  const showRetired = sp.retired === "1";
  // "With an open problem", the dashboard's "Machines with problems": at least one problem
  // not yet resolved, the same rule the widget counts by.
  const problemsOpen = sp.problems === "open";
  // Nobody read the meter for longer than the farm's own limit: where the reminder about readings leads.
  const readingOld = sp.reading === "old";
  // Fleet assets or support equipment (20261114090100): one register, two views.
  const view = readAssetView(raw.view);
  const viewProfile = view === "equipment" ? "equipment" : "full";

  const supabase = await createClient();
  // Multi-site (F7): scope the list to the farm the user is currently acting in. For a
  // single-farm user this is simply their farm (RLS already scopes it); a multi-site user
  // sees the farm chosen in the site switcher. null: rr_admin/workshop (RLS-only scope).
  const farmId = await currentFarmId(profile);
  const permissionState = await farmPermissionState(profile, farmId);
  const canEdit = permissionState.role === "owner" || permissionState.role === "manager";
  const canAddReading = permissionState.role != null &&
    ["rr_admin", "owner", "manager", "mechanic", "operator"].includes(permissionState.role);
  const hasFullFleetGrant = permissionState.grants.has("see_all_vehicles");
  // Cost per hour or km is total cost of ownership arithmetic: a Professional feature
  // (`tco`) on top of the role's cost visibility, decided on the farm being listed.
  // Never for support equipment, on any plan (20261114090200).
  const costsVisible = view === "fleet"
    && (profile.role === "rr_admin" || await canViewFarmCosts(supabase, farmId))
    && await farmAllows(farmId, "tco", profile);

  // The list query has no range: a farm's fleet is bounded by its vehicle slots, and the
  // service filter and "needs attention" sort below need the whole set to be honest.
  let query = supabase
    .from("machines")
    .select("id, farm_id, name, type, make, model, year, reg_no, status, meter_type, current_reading, current_reading_date, cost_centre, primary_attachment_id, profile")
    .is("deleted_at", null)
    .eq("profile", viewProfile)
    .order("name", { ascending: true });
  if (farmId) query = query.eq("farm_id", farmId);
  if (sp.type) query = query.eq("type", sp.type);
  if (sp.status) query = query.eq("status", sp.status);
  else if (!showRetired) query = query.not("status", "in", "(retired,sold)");
  if (sp.cc) query = query.eq("cost_centre", sp.cc);
  if (sp.dept) query = query.eq("department", sp.dept);
  // Sanitised, not interpolated raw: PostgREST reads `or=(...)` as an expression,
  // so a comma or a parenthesis in the search box would end one condition and
  // start another. See src/lib/search-filter.ts.
  const qTerm = sp.q ? sanitiseFilterTerm(sp.q) : "";
  if (qTerm)
    query = query.or(
      `name.ilike.%${qTerm}%,make.ilike.%${qTerm}%,model.ilike.%${qTerm}%,serial_no.ilike.%${qTerm}%,reg_no.ilike.%${qTerm}%`,
    );

  // Distinct cost-centre / department values (farm-scoped by RLS) for the FR-3.4 filters,
  // plus the unfiltered fleet totals the header needs ("12 on the farm").
  let dimQuery = supabase
    .from("machines")
    .select("id, cost_centre, department, status, profile")
    .is("deleted_at", null);
  if (farmId) dimQuery = dimQuery.eq("farm_id", farmId);

  // Lifetime cost per machine, added up by the database: the ledger has a row for every
  // fuel draw, far more than the API returns in one page (20261013090000).
  type CostRow = { machine_id: string; total_cents: number | string };
  const costQ = () => supabase.rpc("machine_cost_totals", { p_farm: farmId ?? null });
  const planQ = () => {
    const q = supabase.from("service_plan_lines").select("machine_id, status").is("deleted_at", null);
    return farmId ? q.eq("farm_id", farmId) : q;
  };
  const results = await Promise.all([
    query,
    dimQuery,
    readAll(planQ),
    costsVisible ? readAll<CostRow>(costQ, { key: "machine_id" }) : Promise.resolve({ data: [] as CostRow[], error: null }),
    farmId
      ? supabase.from("farms").select("settings").eq("id", farmId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    problemsOpen
      ? readAll(() => {
          const q = supabase.from("faults").select("machine_id").neq("status", "resolved").is("deleted_at", null);
          return farmId ? q.eq("farm_id", farmId) : q;
        })
      : Promise.resolve({ data: [] as { machine_id: string }[], error: null }),
    // A replaced meter starts again at nought; the vehicle did not (lib/meter-life.ts).
    costsVisible
      ? readAll(() => {
          const q = supabase.from("meter_replacements").select("id, machine_id, replaced_on, previous_reading, new_reading").is("deleted_at", null);
          return farmId ? q.eq("farm_id", farmId) : q;
        })
      : Promise.resolve({ data: [], error: null }),
  ]);
  // A failed read showed a farm with a fleet "add your first machine". Fail honestly instead.
  mustAll(results, "machines:list");
  // Spaces in use, free now and at the next renewal: decoration for owners and managers,
  // so a failed read hides the line rather than the list (the database still refuses an add).
  // Who is out driving now (post 8, 20261211100000): "In use" or "Available" on each vehicle.
  // Decoration too, but a failed read must not call every vehicle available: it shows the
  // plain status instead (inUse null).
  type InUseRow = { machine_id: string; driver_name: string | null; started_at: string };
  const [capacityResult, inUseResult] = await Promise.all([
    canEdit && farmId ? supabase.rpc("asset_capacity_summary", { p_farm: farmId }) : Promise.resolve(null),
    farmId ? supabase.rpc("machines_in_use", { p_farm: farmId }) : Promise.resolve(null),
  ]);
  const capacity = capacityResult ? (soft(capacityResult, "machines:capacity") as CapacitySummary | null) : null;
  const inUseRows = inUseResult ? (soft(inUseResult, "machines:in-use") as InUseRow[] | null) : null;
  const outNow = inUseRows ? new Map(inUseRows.map((r) => [r.machine_id, r])) : null;
  /** In use (by whom, first name, to those who may know), Available, or the vehicle's own status. */
  const availabilityBadge = (m: { id: string; status: string }) => {
    const out = outNow?.get(m.id);
    if (out) {
      const first = out.driver_name?.trim().split(/\s+/)[0];
      return <StatusBadge label={first ? t("machines.inUseBy", locale).replace("{name}", first) : t("machines.inUse", locale)} tone="brand" shape="dot" />;
    }
    if (outNow && m.status === "active") return <StatusBadge label={t("machines.available", locale)} tone="ok" shape="ring" />;
    return <MachineStatus value={m.status} locale={locale} />;
  };
  const [{ data }, { data: dimData }, { data: splData }, costResult, farmResult, openFaultResult, replacedResult] = results;
  const replaced = replacementsByMachine(replacedResult.data as (MeterReplacement & { machine_id: string })[] | null);
  const withProblems = new Set(((openFaultResult.data as { machine_id: string }[] | null) ?? []).map((f) => f.machine_id));
  const fetched = (data as MachineRow[] | null) ?? [];

  const everyRow = (dimData as { id: string; cost_centre: string | null; department: string | null; status: string; profile: string }[] | null) ?? [];
  const inUse = (r: { status: string }) => r.status !== "retired" && r.status !== "sold";
  const fleetCount = everyRow.filter((r) => r.profile !== "equipment" && inUse(r)).length;
  const equipmentCount = everyRow.filter((r) => r.profile === "equipment" && inUse(r)).length;
  const allRows = everyRow.filter((r) => (r.profile === "equipment" ? "equipment" : "full") === viewProfile);
  const costCentres = [...new Set(allRows.map((r) => r.cost_centre).filter((v): v is string => !!v))].sort();
  const departments = [...new Set(allRows.map((r) => r.department).filter((v): v is string => !!v))].sort();
  const liveRows = allRows.filter((r) => r.status !== "retired" && r.status !== "sold");
  const fleetTotal = liveRows.length;
  const hasRetired = allRows.length > fleetTotal;
  const fleetInWorkshop = liveRows.filter((r) => r.status === "in_workshop").length;

  // Worst service status per machine, and which machines have no plan at all, the
  // second is a real to-do that used to render as an invisible sand-300 dash.
  const svcByMachine = new Map<string, string>();
  for (const l of (splData as { machine_id: string; status: string }[] | null) ?? []) {
    svcByMachine.set(l.machine_id, worst(svcByMachine.get(l.machine_id) ?? "ok", l.status));
  }
  const needsService = (id: string) => {
    const s = svcByMachine.get(id);
    return s === "overdue" || s === "due_soon";
  };
  const fleetNeedService = liveRows.filter((r) => needsService(r.id)).length;

  // The farm's own stale window (Settings > stale_reading_days), not a hard-coded month:
  // a farm whose machines stand idle for a season would otherwise see every row amber.
  const farmSettings = ((farmResult.data as { settings: Record<string, unknown> | null } | null)?.settings ?? {}) as Record<string, unknown>;
  const staleSetting = Number(farmSettings.stale_reading_days);
  const staleDays = Number.isFinite(staleSetting) && staleSetting > 0 ? staleSetting : SETTING_NUMBERS.stale_reading_days;
  const staleCut = todayLocal(new Date(Date.now() - staleDays * 86400000));
  const isStale = (m: MachineRow) =>
    m.meter_type !== "none" && (!m.current_reading_date || m.current_reading_date < staleCut);

  // Service filter, in JS on the same map the cells read, so the two cannot disagree.
  const filtered = fetched.filter((m) => {
    if (problemsOpen && !withProblems.has(m.id)) return false;
    if (readingOld && !isStale(m)) return false;
    const s = svcByMachine.get(m.id);
    if (service === "due") return s === "overdue" || s === "due_soon";
    if (service === "overdue") return s === "overdue";
    if (service === "none") return !s;
    return true;
  });

  const byName = (a: MachineRow, b: MachineRow) => a.name.localeCompare(b.name, localeOf(locale));
  const attentionRank = (m: MachineRow) => {
    const s = svcByMachine.get(m.id);
    if (m.status === "out_of_service") return 0;
    if (s === "overdue") return 1;
    if (s === "due_soon") return 2;
    if (!s) return 3;
    if (isStale(m)) return 4;
    return 5;
  };
  const sign = dir === "desc" ? -1 : 1;
  const machines = filtered.slice().sort((a, b) => {
    if (sort === "attention") return attentionRank(a) - attentionRank(b) || byName(a, b);
    if (sort === "reading") {
      // No meter or no reading sinks to the end in either direction.
      const ra = a.meter_type === "none" ? null : a.current_reading;
      const rb = b.meter_type === "none" ? null : b.current_reading;
      if (ra == null && rb == null) return byName(a, b);
      if (ra == null) return 1;
      if (rb == null) return -1;
      return (ra - rb) * sign || byName(a, b);
    }
    if (sort === "lastread") {
      // Longest since read first; never read leads, calendar-only machines trail.
      const da = a.meter_type === "none" ? "~" : a.current_reading_date ?? "";
      const db = b.meter_type === "none" ? "~" : b.current_reading_date ?? "";
      return da.localeCompare(db) || byName(a, b);
    }
    return byName(a, b) * sign;
  });

  // Primary vehicle image (0280): batch-sign the referenced photos, machine-id to URL.
  const primaryIds = machines.map((m) => m.primary_attachment_id).filter((v): v is string => !!v);
  const photoUrlByMachine = new Map<string, string>();
  if (primaryIds.length > 0) {
    // Thumbnails are decoration: without one a row shows its placeholder icon.
    const atts = soft(await supabase
      .from("attachments")
      .select("id, storage_path")
      .in("id", primaryIds)
      .is("deleted_at", null), "machines:photos");
    const pathById = new Map<string, string>();
    for (const a of (atts as { id: string; storage_path: string | null }[] | null) ?? []) {
      if (a.storage_path) pathById.set(a.id, a.storage_path);
    }
    const paths = [...new Set(pathById.values())];
    if (paths.length > 0) {
      // NOTE: the BATCH api (`createSignedUrls`) takes no `transform`, only the
      // single-object `createSignedUrl` does, and the signature covers the
      // transformation, so the parameters cannot be appended afterwards. Signing
      // 15 photos one at a time to get a resize would be 15 round trips to save
      // bytes, which is the wrong trade on this screen.
      //
      // So the list keeps the batch call and takes the wins that need no server
      // support: `<Photo>` gives every thumbnail intrinsic dimensions (no layout
      // shift as photos land) and lazy loading (only what is on screen is
      // fetched). See lib/storage-image.ts.
      const signed = soft(await supabase.storage
        .from("machine-photos")
        .createSignedUrls(paths, 3600), "machines:photo-urls");
      const urlByPath = new Map<string, string>();
      for (const s of signed ?? []) {
        if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl);
      }
      for (const m of machines) {
        const p = m.primary_attachment_id ? pathById.get(m.primary_attachment_id) : undefined;
        const u = p ? urlByPath.get(p) : undefined;
        if (u) photoUrlByMachine.set(m.id, u);
      }
    }
  }

  // Cost per hour / km, from the same ledger that feeds the reports (F1 `cost.ts`), so
  // the list and the machine page never disagree.
  const tcoByMachine = new Map(
    ((costResult.data as CostRow[] | null) ?? []).map((c) => [c.machine_id, Number(c.total_cents)]),
  );
  const costPerUnit = (m: MachineRow): number | null => {
    if (m.meter_type === "none") return null;
    const tco = tcoByMachine.get(m.id);
    return tco == null ? null : costPerMeter(tco, lifetimeReading(m.current_reading, replaced.get(m.id) ?? []));
  };

  // The current query string, so chips, sort links and search preserve everything else.
  const currentParams = new URLSearchParams();
  if (view === "equipment") currentParams.set("view", "equipment");
  if (sp.type) currentParams.set("type", sp.type);
  if (sp.status) currentParams.set("status", sp.status);
  if (sp.q) currentParams.set("q", sp.q);
  if (sp.cc) currentParams.set("cc", sp.cc);
  if (sp.dept) currentParams.set("dept", sp.dept);
  if (service) currentParams.set("service", service);
  if (problemsOpen) currentParams.set("problems", "open");
  if (readingOld) currentParams.set("reading", "old");
  if (showRetired) currentParams.set("retired", "1");
  if (sort) currentParams.set("sort", sort);
  if (sp.dir === "asc" || sp.dir === "desc") currentParams.set("dir", sp.dir);
  const search = currentParams.toString();
  // This list as it stands, filters and all: the detail page's back link returns here
  // (`?from=`, checked by backHref), and so does a reading logged from a row.
  const listHref = search ? `/machines?${search}` : "/machines";
  const detailHref = (id: string) =>
    search ? `/machines/${id}?from=${encodeURIComponent(listHref)}` : `/machines/${id}`;

  /** Desktop column headers: the same sort the Filters panel sets, plus a direction. */
  const sortHref = (col: "" | "reading") => {
    const active = sort === col;
    const next = active ? (dir === "asc" ? "desc" : "asc") : col === "reading" ? "desc" : "asc";
    return hrefWithParams("/machines", search, { sort: col, dir: next });
  };
  const sortState = (col: "" | "reading"): "asc" | "desc" | null => (sort === col ? dir : null);

  const typeOptions: ChipOption[] = [
    { value: "", label: t("machines.presetAll", locale) },
    ...machineTypesFor(locale)
      .filter((ty) => view === "fleet" || isEquipmentEligible(ty))
      .map((ty) => ({ value: ty, label: typeLabel(ty, locale) })),
  ];
  const statusOptions: ChipOption[] = [
    { value: "", label: t("filters.all", locale) },
    ...MACHINE_STATUSES.filter((s) => showRetired || (s !== "retired" && s !== "sold")).map((s) => ({
      value: s,
      label: statusLabel(s, locale),
    })),
  ];
  const serviceOptions: ChipOption[] = [
    { value: "", label: t("filters.all", locale) },
    { value: "due", label: t("machines.serviceNeeded", locale) },
    { value: "overdue", label: t("ui.overdue", locale) },
    { value: "none", label: t("machines.presetNoPlan", locale) },
  ];
  const sortOptions: ChipOption[] = [
    { value: "", label: t("machines.sortName", locale) },
    { value: "attention", label: t("machines.sortAttention", locale) },
    { value: "reading", label: t("machines.sortReading", locale) },
    { value: "lastread", label: t("machines.sortLastRead", locale) },
  ];
  const groups: FilterGroup[] = [
    { paramName: "service", label: t("machines.service", locale), current: service, options: serviceOptions },
    {
      paramName: "problems",
      label: t("machines.problemsFilter", locale),
      current: problemsOpen ? "open" : undefined,
      options: [{ value: "", label: t("filters.all", locale) }, { value: "open", label: t("machines.problemsOpen", locale) }],
    },
    {
      paramName: "reading",
      label: t("machines.readingFilter", locale),
      current: readingOld ? "old" : undefined,
      options: [{ value: "", label: t("filters.all", locale) }, { value: "old", label: t("machines.readingOld", locale) }],
    },
    { paramName: "type", label: t("machines.filterType", locale), current: sp.type, options: typeOptions },
    { paramName: "status", label: t("machines.filterStatus", locale), current: sp.status, options: statusOptions },
    ...(costCentres.length > 0
      ? [{
          paramName: "cc",
          label: t("machines.costCentre", locale),
          current: sp.cc,
          options: [{ value: "", label: t("filters.all", locale) }, ...costCentres.map((c) => ({ value: c, label: c }))],
        }]
      : []),
    ...(departments.length > 0
      ? [{
          paramName: "dept",
          label: t("machines.department", locale),
          current: sp.dept,
          options: [{ value: "", label: t("filters.all", locale) }, ...departments.map((d) => ({ value: d, label: d }))],
        }]
      : []),
    { paramName: "sort", label: t("machines.sortLabel", locale), current: sort, options: sortOptions },
  ];

  const chosen = [sp.type, sp.status, sp.q, sp.cc, sp.dept, service, problemsOpen ? "open" : "", readingOld ? "old" : ""].filter(Boolean);
  const hasFilter = chosen.length > 0;
  // Nothing in this view at all, retired and sold ones counted: the first run, whatever filter a link
  // carried (set-up step 2 opens "without a service plan").
  const nothingYet = allRows.length === 0;
  // A list asked for because something is wrong, and nothing is: good news, not "no match".
  const goodNews = chosen.length !== 1 ? null
    : service === "none" ? "machines.allHavePlanTitle"
      : service ? "machines.noneDueTitle"
        : problemsOpen ? "machines.noneWithProblemsTitle"
          : readingOld ? "machines.noneOldTitle" : null;
  // A driver with one or two machines gets the machines, not a search box, a Filters
  // button and "Showing 1 of 1". The tools come back as the fleet grows, and whenever
  // a link arrives already filtered (so the filter can be seen and cleared).
  const showFilters = !nothingYet && (fleetTotal >= FILTERS_FROM || hasFilter || !!sort);
  const listTotal = showRetired ? allRows.length : fleetTotal;
  const showCount = !nothingYet && (hasFilter || machines.length !== listTotal);
  // Retired and sold machines are an office matter.
  const showRetiredToggle = canEdit && (hasRetired || showRetired);
  const canLog = (m: MachineRow) =>
    canAddReading && m.meter_type !== "none" && m.status !== "retired" && m.status !== "sold";
  const showReadingActions = machines.some(canLog);
  const closeLabel = t("ui.close", locale);
  const today = todayLocal();
  const clearHref = hrefWithParams("/machines", search, { type: "", status: "", q: "", cc: "", dept: "", service: "", problems: "", reading: "" });
  // The sticker sheet prints what the list is narrowed to (type, cost centre, department,
  // search), so "the bakkies" or "camp 3" can be done in one go; unfiltered, the fleet.
  const qrHref = hrefWithParams("/machines/qr", "", {
    type: sp.type ?? "",
    cc: sp.cc ?? "",
    dept: sp.dept ?? "",
    q: sp.q ?? "",
  });

  /**
   * The service cell, a status, or a "set up a plan" prompt when there is no plan.
   *
   * `linked` is false inside the mobile card, whose whole surface is already a link to
   * the same machine. An `<a>` inside an `<a>` is invalid HTML: the browser lifts the
   * inner one out of the card, the DOM stops matching what the server sent, and React
   * throws the list away and re-renders it on the client.
   */
  const serviceCell = (m: MachineRow, linked = true) => {
    const s = svcByMachine.get(m.id);
    if (!s) {
      const look =
        // Neutral ink (3 Dec 2026): an invitation on every unplanned vehicle, not the page's main action.
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-sand-300 px-2.5 py-1 text-xs font-medium text-ink-muted";
      return linked ? (
        <Link
          href={withTab(detailHref(m.id), "servicing")}
          className={`focus-ring relative z-[1] ${look} hover:border-brand-300 hover:bg-brand-tint`}
        >
          <PlusIcon className="text-sm" />
          {t("machines.setUpPlan", locale)}
        </Link>
      ) : (
        <span className={look}>
          <PlusIcon className="text-sm" />
          {t("machines.setUpPlan", locale)}
        </span>
      );
    }
    return <ServiceStatus value={s} locale={locale} />;
  };

  /** Meter reading + when it was last read, a stale reading is what breaks service dates. */
  const readingCell = (m: MachineRow) => {
    if (m.meter_type === "none") {
      return <span className="text-sand-500">{t("machines.noMeter", locale)}</span>;
    }
    return (
      <span className="block">
        <span className="font-medium tabular-nums text-sand-900">
          {m.current_reading != null
            ? meterReading(m.current_reading, m.meter_type, locale)
            : t("machines.noReading", locale)}
        </span>
        {/* Stale is said in a word on the row it applies to; a legend under the list
            used to explain amber text that nothing labelled. */}
        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-sand-500">
          <span className="whitespace-nowrap">{m.current_reading_date ? whenText(m.current_reading_date, locale) : t("machines.neverRead", locale)}</span>
          {/* "Never read" already says it; Stale is for a reading that has grown old. */}
          {isStale(m) && m.current_reading_date ? <Badge tone="warning">{t("machines.stale", locale)}</Badge> : null}
        </span>
      </span>
    );
  };

  /**
   * Log a reading without leaving the list: an operator's most frequent task. The same
   * offline-capable form as the machine page, so a reading taken out of signal is queued.
   */
  const logReading = (m: MachineRow, where: "phone" | "table") => (
    <LogReadingDialog
      machine={m}
      locale={locale}
      id={`${where}-${m.id}`}
      // Back to this list, not off to the machine's page.
      returnTo={listHref}
      size="sm"
      // Beside the reading itself on a phone, where "Log" says enough and leaves the words their room.
      trigger={where === "phone" ? t("machine.log", locale) : undefined}
    />
  );

  /** The phone list's picture: the photo when there is one, else a quiet type tile. */
  const listThumb = (m: MachineRow) => (
    <Photo
      src={photoUrlByMachine.get(m.id)}
      alt=""
      size="thumb"
      className="h-14 w-14 shrink-0 rounded-xl ring-1 ring-sand-200"
      placeholder={<MachineTypeIcon type={m.type} className="text-2xl text-ink-subtle" />}
    />
  );

  /** The reading in one quiet phrase for the phone row: "1 800 hours, 3 days ago". */
  const readingLine = (m: MachineRow) => {
    if (m.meter_type === "none") return null;
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        {/* Next to the button there is room for one of the two: "6 000 uur, 2" broke before "weke gelede". */}
        <span className="tabular-nums [&>span]:whitespace-nowrap">
          <span>{m.current_reading != null ? meterReading(m.current_reading, m.meter_type, locale) : t("machines.noReading", locale)}{m.current_reading_date ? "," : null}</span>
          {m.current_reading_date ? <>{" "}<span>{whenText(m.current_reading_date, locale)}</span></> : null}
        </span>
        {isStale(m) && m.current_reading_date ? <Badge tone="warning">{t("machines.stale", locale)}</Badge> : null}
      </span>
    );
  };

  const rowThumb = (m: MachineRow) => (
    <Photo
      src={photoUrlByMachine.get(m.id)}
      alt=""
      size="thumb"
      className="h-12 w-12 shrink-0 rounded-lg ring-1 ring-edge-soft"
      placeholder={<MachineTypeIcon type={m.type} className="text-2xl text-ink-subtle" />}
    />
  );

  /** Make, model, reg/year, cost centre: the table's second line (it has a Type column of its own). */
  const subtitle = (m: MachineRow) =>
    [
      m.make ? `${m.make}${m.model ? " " + m.model : ""}` : null,
      m.reg_no ?? (m.year ? String(m.year) : null),
      m.cost_centre,
    ]
      .filter(Boolean)
      .join(" · ");

  /** A phone's row: make and model (or what kind it is, when nobody said), then its plate or year. */
  const phoneSubtitle = (m: MachineRow) =>
    [m.make ? `${m.make}${m.model ? " " + m.model : ""}` : typeLabel(m.type, locale), m.reg_no ?? (m.year ? String(m.year) : null)]
      .filter(Boolean)
      .join(" · ");

  const headerMeta = (
    <span>
      {t("machines.headerCount", locale).replace("{n}", num(fleetTotal, 0))}
      {fleetNeedService > 0 ? (
        <>
          {" · "}
          {/* A way in, not just a number: narrows the list to exactly those machines. */}
          <Link
            href="/machines?service=due"
            className="focus-ring rounded font-medium text-status-due underline-offset-2 hover:underline"
          >
            {fleetNeedService === 1
              ? t("machines.headerOneNeedsService", locale)
              : t("machines.headerNeedService", locale).replace("{n}", String(fleetNeedService))}
          </Link>
        </>
      ) : null}
      {fleetInWorkshop > 0 ? (
        <>
          {" · "}
          {fleetInWorkshop === 1
            ? t("machines.headerOneInWorkshop", locale)
            : t("machines.headerInWorkshop", locale).replace("{n}", String(fleetInWorkshop))}
        </>
      ) : null}
    </span>
  );

  const equipmentView = view === "equipment";
  const addHref = equipmentView ? "/machines/new?profile=equipment" : "/machines/new";
  // One green button on the page: with nothing in the list yet, the card below carries it.
  const headerActions = canEdit && !nothingYet ? (
    <Link href={addHref} className={buttonVariants({ variant: "primary" })}>
      <PlusIcon className="text-lg" />
      {t(equipmentView ? "assets.addEquipment" : "machines.add", locale)}
    </Link>
  ) : undefined;
  // What the plan's spaces have left matters here only once they are used up; /billing says the rest.
  const spaces = equipmentView ? capacity?.equipment : capacity?.full;
  const spacesFull = Boolean(capacity?.subscription_id && capacity.ceiling && !nothingYet
    && spaces?.free_now != null && spaces.free_now <= 0 && (!equipmentView || capacity.equipment_terms));
  // The steps left of setting up, on the first screen of a plan without a dashboard (which carries them otherwise).
  const startsHere = canEdit && farmId !== null && view === "fleet" && !hasFilter && fleetTotal > 0
    && !farmSettings.setup_card_dismissed_at && !(await farmAllows(farmId, "dashboard", profile));
  const setup = startsHere && farmId
    ? setupProgress(farmSettings, { machines: everyRow.length, plans: svcByMachine.size, users: await teamSize(supabase, farmId) })
    : null;
  // Bulk tools are occasional, so they share one menu instead of a row of buttons.
  const headerMenu = canEdit ? (
      <ActionMenu
        title={t("machines.title", locale)}
        label={t("nav.more", locale)}
        closeLabel={closeLabel}
      >
        <Link href={qrHref} className={menuItemClass()}><QrIcon />
          {t("machines.printQrStickers", locale)}
        </Link>
        <Link href="/machines/import" className={menuItemClass()}><InTrayIcon />
          {t("machines.import", locale)}
        </Link>
        <Link href="/imports" className={menuItemClass()}><GaugeIcon />
          {t("imports.title", locale)}
        </Link>
      </ActionMenu>
  ) : undefined;

  const extra =
    showCount || showRetiredToggle ? (
      <>
        {showCount ? (
          <span className="tabular-nums">
            {t("machines.showingOf", locale)
              .replace("{n}", num(machines.length, 0))
              .replace("{total}", num(listTotal, 0))}
          </span>
        ) : null}
        {showRetiredToggle ? (
          <Link
            href={hrefWithParams("/machines", search, { retired: showRetired ? "" : "1", status: "" })}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            {showRetired ? t("machines.hideRetired", locale) : t("machines.showRetired", locale)}
          </Link>
        ) : null}
      </>
    ) : null;

  return (
    <PageContainer size="wide">
      {/* The header says how big the fleet is and what is wrong with it. */}
      <PageHeader
        title={t("machines.title", locale)}
        meta={nothingYet ? undefined : headerMeta}
        leadAs="text"
        lead={hasFullFleetGrant ? t("permissions.fullFleetActive", locale) : undefined}
        infoKey="machines"
        locale={locale}
        actions={headerActions}
        menu={headerMenu}
      />

      <AssetViews
        current={view}
        fleetCount={fleetCount}
        equipmentCount={equipmentCount}
        hrefFor={(v) => (v === "equipment" ? "/machines?view=equipment" : "/machines")}
        locale={locale}
      />
      {setup ? <SetupCard setup={setup} from="/machines" locale={locale} /> : null}
      {spacesFull ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-muted">
          <span className="min-w-0">{t("machines.spacesFull", locale).replace("{n}", num(spaces?.active ?? 0, 0))}</span>
          {permissionState.role === "owner" ? (
            <Link href="/billing?manage=slots" className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("machines.addSpaces", locale)}</Link>
          ) : null}
        </p>
      ) : null}

      <Flash
        inline
        tone="success"
        message={sp.imported
          ? (sp.skipped && /^\d+$/.test(sp.skipped)
              ? t("machines.importedSkipped", locale).replace("{n}", sp.imported).replace("{skipped}", sp.skipped)
              : t("machines.importedN", locale).replace("{n}", sp.imported))
          : undefined}
      />
      {/* Imported, but some custom field values did not fit their fields (B5): say how many. */}
      <Flash tone="warning" message={sp.fields_skipped && /^\d+$/.test(sp.fields_skipped)
        ? t("machines.importFieldsSkipped", locale).replace("{n}", sp.fields_skipped) : undefined} />
      <DeniedNote denied={sp.denied} role={permissionState.role ?? profile.role} locale={locale} />
      <Flash tone="success" message={sp.saved === "reading" ? t("ui.saved", locale) : undefined} />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />

      {/*
        One filter control: a search that narrows as you type, and a Filters button whose
        groups (service, type, status, cost centre, department, and the sort, so a phone
        can sort too) open on demand. What is filtering shows in words above the list,
        and the choice is remembered on this device until Clear.
      */}
      {showFilters ? (
        <FilterBar
          path="/machines"
          search={search}
          filtersLabel={t("filters.filters", locale)}
          clearLabel={t("filters.clearAll", locale)}
          groups={groups}
          searchField={{ label: t("machines.search", locale), clearLabel: t("common.clearSearch", locale), placeholder: t("machines.searchHint", locale) }}
          rememberKey="machines"
          extra={extra}
        />
      ) : extra ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-sand-500">{extra}</div>
      ) : null}

      {nothingYet ? (
        /* Nothing on the farm yet, a warm first run, with a ghost of the filled list. Somebody who
           cannot add one is told who does. */
        <GetStarted
          icon={<MachinesIcon />}
          title={t(equipmentView ? "assets.firstRunEquipment" : canEdit ? "machines.firstRunTitle" : "machines.firstRunTitleOther", locale)}
          hint={t(equipmentView ? "assets.equipmentLead" : canEdit ? "machines.firstRunHint" : permissionState.role === "operator" ? "machines.firstRunHintDriver" : "machines.firstRunHintOther", locale)}
          action={
            canEdit ? (
              <Link href={addHref} className={buttonVariants({ variant: "primary", size: "lg" })}>
                <PlusIcon className="text-lg" />
                {t(equipmentView ? "assets.addEquipment" : "machines.firstRunCta", locale)}
              </Link>
            ) : undefined
          }
          secondaryAction={
            canEdit && !equipmentView ? (
              <Link href="/machines/import" className={buttonVariants({ variant: "secondary", size: "lg" })}>
                {t("machines.firstRunAlt", locale)}
              </Link>
            ) : undefined
          }
          previewTitle={t("machines.firstRunPreview", locale)}
          preview={!canEdit ? undefined :
            <div className="flex flex-col gap-2">
              {[0, 1].map((i) => (
                <div key={i} className="flex items-center gap-3 rounded-xl border border-sand-200 bg-surface p-3">
                  <div className="h-12 w-12 shrink-0 rounded-lg bg-sand-200" />
                  <div className="min-w-0 flex-1">
                    <div className="h-3 w-32 max-w-full rounded bg-sand-200" />
                    <div className="mt-2 h-2.5 w-44 max-w-full rounded bg-sand-100" />
                  </div>
                  <div className="h-5 w-16 rounded-full bg-sand-100" />
                </div>
              ))}
            </div>
          }
        />
      ) : machines.length === 0 && !hasFilter && !showRetired ? (
        <EmptyState
          icon={<MachinesIcon />}
          title={t("machines.noneInUseTitle", locale)}
          hint={t("machines.noneInUseHint", locale)}
          action={<Link href={hrefWithParams("/machines", search, { retired: "1" })} className={buttonVariants({ variant: "secondary" })}>{t("machines.showRetired", locale)}</Link>}
        />
      ) : machines.length === 0 && goodNews ? (
        <AllClear
          title={t(goodNews, locale)}
          action={<Link href={clearHref} className={buttonVariants({ variant: "secondary" })}>{t("machines.showAll", locale)}</Link>}
        />
      ) : machines.length === 0 ? (
        /* The filter is hiding everything, the fix is to clear it, not to add a machine. */
        <NoMatches
          title={t("empty.noMatchTitle", locale)}
          hint={t("empty.noMatchHint", locale)}
          clearHref={clearHref}
          clearLabel={t("empty.clearFilters", locale)}
        />
      ) : (
        <>
          {/* Mobile (5 Dec 2026): one grouped list, a row per vehicle, the way the best phone
              apps list things. Each vehicle was its own card with a big tile, two pills and a
              full-width button (and, through a padding clash, a frame inside a frame). The
              photo still leads, so a driver knows the green John Deere before reading "JD
              6120"; the name, what it is, its status and its reading follow. */}
          <ul className="divide-y divide-sand-200 overflow-hidden rounded-2xl border border-sand-200 bg-surface shadow-card lg:hidden">
            {machines.map((m) => (
              <li key={m.id} className="relative flex gap-3 p-3 transition-colors focus-within:bg-surface-hover hover:bg-surface-hover">
                {listThumb(m)}
                <div className="min-w-0 flex-1">
                  {/* The whole row opens the vehicle: its name is the link, stretched over the row. The words have the
                      full width; Log sits with the reading it is about (29 Dec 2026: beside them it squeezed a name
                      into half the phone, and in Afrikaans every line broke in two). */}
                  <Link href={detailHref(m.id)} className="flex items-start gap-2 focus:outline-none after:absolute after:inset-0">
                    <span className="line-clamp-2 min-w-0 flex-1 break-words font-semibold leading-snug text-ink">{keepWords(m.name)}</span>
                    <ChevronRightIcon aria-hidden className="mt-0.5 shrink-0 text-lg text-ink-subtle" />
                  </Link>
                  <p className="mt-0.5 line-clamp-2 break-words pr-6 text-sm text-ink-muted">{keepWords(phoneSubtitle(m))}</p>
                  <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    {availabilityBadge(m)}
                    {svcByMachine.get(m.id) ? <ServiceStatus value={svcByMachine.get(m.id)!} locale={locale} /> : null}
                  </div>
                  {m.meter_type !== "none" ? (
                    <div className="mt-1.5 flex min-w-0 items-center justify-between gap-3 text-sm text-ink-muted">
                      {readingLine(m)}
                      {canLog(m) ? <span className="relative z-[1] shrink-0">{logReading(m, "phone")}</span> : null}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>

          {/* Desktop: a table is for scanning columns, so the photo stays a thumb. */}
          <Card flush className="hidden lg:block">
            <Table>
              <Thead>
                <Tr>
                  <Th className="w-14"><span className="sr-only">{t("machines.primaryPhoto", locale)}</span></Th>
                  <Th sort={sortState("")}>
                    <Link href={sortHref("")} className="focus-ring inline-flex items-center gap-1 rounded">
                      {t("machines.name", locale)}
                    </Link>
                  </Th>
                  {/* A small laptop has no room for every column, and what does not fit slid out of sight with the row's
                      button: the picture says the type there, and the vehicle's page what it costs. */}
                  <Th className="hidden xl:table-cell">{t("machines.type", locale)}</Th>
                  <Th sort={sortState("reading")}>
                    <Link href={sortHref("reading")} className="focus-ring inline-flex items-center gap-1 rounded">
                      {t("machines.reading", locale)}
                    </Link>
                  </Th>
                  <Th>{t("machines.nextService", locale)}</Th>
                  <Th>{t("machines.status", locale)}</Th>
                  {costsVisible ? <Th className="hidden text-right xl:table-cell">{t("machines.costPerUnit", locale)}</Th> : null}
                  {showReadingActions ? (
                    <Th className="text-right"><span className="sr-only">{t("common.actions", locale)}</span></Th>
                  ) : null}
                </Tr>
              </Thead>
              <Tbody>
                {machines.map((m) => {
                  const cpu = costPerUnit(m);
                  return (
                    // The whole row opens the machine: the name's link is stretched over it, and the
                    // row's own controls (set up a plan, log a reading) sit above that.
                    <Tr key={m.id} className="relative cursor-pointer hover:bg-surface-hover">
                      <Td>{rowThumb(m)}</Td>
                      <Td>
                        <Link href={detailHref(m.id)} className="focus-ring rounded font-semibold text-sand-900 after:absolute after:inset-0 after:content-[''] hover:text-brand-ink hover:underline">
                          {m.name}
                        </Link>
                        <span className="mt-0.5 block text-xs text-sand-500">
                          {m.make ? null : <span className="xl:hidden">{typeLabel(m.type, locale)}{subtitle(m) ? " · " : ""}</span>}
                          {keepWords(subtitle(m))}
                        </span>
                      </Td>
                      <Td className="hidden text-sand-600 xl:table-cell">{typeLabel(m.type, locale)}</Td>
                      <Td>{readingCell(m)}</Td>
                      <Td>{serviceCell(m)}</Td>
                      <Td>{availabilityBadge(m)}</Td>
                      {costsVisible ? (
                        <Td className="hidden text-right tabular-nums text-sand-700 xl:table-cell">
                          {cpu != null ? (
                            <>
                              {rands(cpu)}
                              <span className="block text-xs text-sand-500">{t(m.meter_type === "km" ? "machines.perKmShort" : "machines.perHourShort", locale)}</span>
                            </>
                          ) : <span className="text-sand-400">-</span>}
                        </Td>
                      ) : null}
                      {showReadingActions ? (
                        <Td className="text-right">
                          <span className="relative z-[1]">{canLog(m) ? logReading(m, "table") : <span className="text-sand-400">-</span>}</span>
                        </Td>
                      ) : null}
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          </Card>
        </>
      )}
    </PageContainer>
  );
}
