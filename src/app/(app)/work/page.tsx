import Link from "next/link";
import { redirect } from "next/navigation";
import { requireProfileHere, currentFarmId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { Pager, PAGE_SIZE, pageNumber, pageRange } from "@/components/ui/pager";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { WORK_STATUSES, isWorkStatus, workStatusLabel, workTurn, workKindLabel, type WorkTurn } from "@/lib/work";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { EmptyState, FilteredEmpty } from "@/components/ui/empty-state";
import { PartnersIcon, ArrowRightIcon } from "@/components/ui/icons";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState } from "@/components/ui/filter-state";
import { Disclosure } from "@/components/ui/disclosure";
import { ListHeading, RowList } from "@/components/ui/link-row";
import { WorkRow } from "@/components/work/work-row";
import { wordsFound } from "@/lib/search-words";
import { addVehiclesOnRecord } from "@/lib/trip-vehicles";
import { NeedsVehicle } from "@/components/needs-vehicle";
import { buttonVariants } from "@/components/ui/button";
import { NewJobCard } from "../jobcards/new-job-card";
import { Flash } from "@/components/ui/flash";
import { errorMessage } from "@/lib/errors";

type WorkRequest = {
  id: string; farm_id: string; machine_id: string; workshop_id: string | null; kind: string; status: string;
  priority: string; title: string | null; description: string | null; quote_amount_cents: number | null;
  invoice_amount_cents: number | null; updated_at: string; created_at: string;
};

/**
 * Work sent to contractors, or, for a contractor, work from the farms they serve.
 *
 * Open work stands under whose turn it is (31 Dec 2026, open request 48): what waits for this reader first, then what
 * they wait for. It was one heap called "In progress", with a filter chip for every vehicle on the farm. A search finds
 * a request by its vehicle, its words or the other party; closed work folds away under its count, and pages.
 */
export default async function WorkListPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; machine?: string; page?: string; error?: string }>;
}) {
  const profile = await requireProfileHere();
  const raw = await searchParams;
  // A hand-edited or stale address (`?status=foo`, `?machine=abc`) filters nothing, as
  // it always did: Postgres refuses a value its enum or uuid column cannot hold, and now
  // that reads fail loudly that refusal would be the error screen instead of the list.
  const sp = {
    q: raw.q?.trim().slice(0, 100) || undefined,
    status: raw.status && isWorkStatus(raw.status) ? raw.status : undefined,
    machine: isUuid(raw.machine) ? raw.machine : undefined,
  };
  // Current query string, so a chip preserves whatever else is filtered.
  // Not the page: a different filter starts again at its first page.
  const search = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1])).toString();
  const locale = profile.lang;
  const isContractor = profile.role === "workshop";

  const supabase = await createClient();
  // Open requests are listed whole, however old; closed ones are history and page, newest
  // first. One list of everything stopped at the API's thousandth row with nothing to say so.
  const page = pageNumber(raw.page);
  const farmId = await currentFarmId(profile);
  const requests = (count?: "exact") => {
    let q = supabase
      .from("work_requests_visible")
      .select("id, farm_id, machine_id, workshop_id, kind, status, priority, title, description, quote_amount_cents, invoice_amount_cents, updated_at, created_at", count ? { count } : undefined)
      .is("deleted_at", null);
    if (farmId) q = q.eq("farm_id", farmId);
    if (sp.machine) q = q.eq("machine_id", sp.machine);
    return q;
  };
  const showClosed = !sp.status || sp.status === "closed";
  const listResults = await Promise.all([
    sp.status === "closed"
      ? Promise.resolve({ data: [] as WorkRequest[], error: null })
      : readAll<WorkRequest>(() => (sp.status ? requests().eq("status", sp.status) : requests().neq("status", "closed"))
          .order("updated_at", { ascending: false })),
    !showClosed ? Promise.resolve({ data: [] as WorkRequest[], error: null, count: 0 })
      // Under a search closed work is read whole too: the words may be on the oldest of them all.
      : sp.q ? readAll<WorkRequest>(() => requests().eq("status", "closed").order("updated_at", { ascending: false }))
        : requests("exact").eq("status", "closed").order("updated_at", { ascending: false }).order("id").range(...pageRange(page)),
  ]);
  // A failed read showed "no work" (and sent a later page back to the first).
  mustAll(listResults, "work:list");
  const [openRes, closedRes] = listResults;
  const all = [...((openRes.data as WorkRequest[] | null) ?? []), ...((closedRes.data as WorkRequest[] | null) ?? [])];

  const nameResults = await Promise.all([
    readAll<{ id: string; name: string; farm_id: string; status: string | null }>(() => {
      const q = supabase.from("machines").select("id, name, farm_id, status").is("deleted_at", null).order("name");
      return farmId ? q.eq("farm_id", farmId) : q;
    }),
    supabase.from("workshops").select("id, name"),
    isContractor ? supabase.from("farms").select("id, name") : Promise.resolve({ data: [], error: null }),
    farmId ? supabase.from("workshop_links").select("workshop_id").eq("farm_id", farmId).eq("status", "active").is("deleted_at", null) : Promise.resolve({ data: [], error: null }),
  ]);
  // Not soft: a missing contractor name reads "Unassigned", which is a different fact.
  mustAll(nameResults, "work:names");
  const [{ data: ms }, { data: ws }, { data: fs }, { data: links }] = nameResults;
  const machines = (ms as { id: string; name: string; farm_id: string; status: string | null }[] | null) ?? [];
  const names = new Map(machines.map((m) => [m.id, m.name]));
  if (farmId) await addVehiclesOnRecord(farmId, names, all.map((r) => r.machine_id));
  const vehicle = (id: string) => names.get(id) ?? t("fines.unknownVehicle", locale);
  const wsById = Object.fromEntries(((ws as { id: string; name: string }[] | null) ?? []).map((w) => [w.id, w.name]));
  const farmById = Object.fromEntries(((fs as { id: string; name: string }[] | null) ?? []).map((f) => [f.id, f.name]));
  const counterpart = (r: WorkRequest) => isContractor
    ? farmById[r.farm_id] ?? null
    : r.workshop_id ? wsById[r.workshop_id] ?? t("work.unassigned", locale) : t("work.unassigned", locale);

  const found = sp.q
    ? all.filter((r) => wordsFound(sp.q, [vehicle(r.machine_id), counterpart(r), r.title, r.description, workKindLabel(r.kind, locale)]))
    : all;
  const side = isContractor ? "contractor" : "farm";
  const turn = (which: WorkTurn) => found.filter((r) => workTurn(r, side) === which);
  const closed = turn("closed");
  const from = sp.q ? (page - 1) * PAGE_SIZE : 0;
  const history = closed.slice(from, from + PAGE_SIZE);
  const closedCount = sp.q ? closed.length : ("count" in closedRes ? closedRes.count : null) ?? closed.length;
  // A page number past the end (a bookmark, or history since deleted) goes back to the
  // first page rather than showing an empty list as if there were none.
  if (page > 1 && history.length === 0) redirect(`/work${search ? `?${search}` : ""}`);
  const pager = (
    <Pager
      page={page}
      hasOlder={closed.length > from + PAGE_SIZE}
      href={(n) => {
        const next = new URLSearchParams(search);
        next.set("page", String(n));
        return `/work?${next.toString()}`;
      }}
      label={t("ui.pages", locale)}
      newerLabel={t("ui.pageNewer", locale)}
      olderLabel={t("ui.pageOlder", locale)}
    />
  );

  const groups = [
    {
      paramName: "status",
      label: t("work.status", locale),
      current: sp.status,
      options: [
        { value: "", label: t("work.allStatuses", locale) },
        ...WORK_STATUSES.map((s) => ({ value: s, label: workStatusLabel(s, locale) })),
      ],
    },
    // One vehicle is a way in from its own page, not a choice: a chip for each of a hundred vehicles is no filter.
    ...(sp.machine ? [{
      paramName: "machine",
      label: t("work.machine", locale),
      current: sp.machine,
      options: [
        { value: "", label: t("work.allMachines", locale) },
        { value: sp.machine, label: vehicle(sp.machine) },
      ],
    }] : []),
  ];
  const filters = filterState("/work", search, groups, { searchParam: "q" });
  const list = (items: WorkRequest[], folded = false) => (
    <RowList bleed={folded}>
      {items.map((r) => <WorkRow key={r.id} r={r} machine={vehicle(r.machine_id)} counterpart={counterpart(r)} side={side} locale={locale} />)}
    </RowList>
  );
  // Only the owner and the managers may say yes to a price or a bill, and only they may ask a contractor.
  const decides = profile.role === "owner" || profile.role === "manager";
  const heading: Record<Exclude<WorkTurn, "closed">, string> = isContractor
    ? { yours: "work.turn.contractorYours", theirs: "work.turn.customer" }
    : { yours: decides ? "work.turn.yours" : "work.turn.office", theirs: "work.turn.contractor" };
  const contractors = ((links ?? []) as { workshop_id: string }[])
    .filter((l) => wsById[l.workshop_id])
    .map((l) => ({ id: l.workshop_id, name: wsById[l.workshop_id], farm_id: farmId! }));
  const askable = machines.filter((m) => !["sold", "retired"].includes(m.status ?? "")).map(({ id, name, farm_id }) => ({ id, name, farm_id, allowExternal: true }));
  const none = found.length === 0;
  const firstRun = none && !filters.active;
  const ask = decides && farmId && askable.length > 0
    ? contractors.length > 0
      ? <NewJobCard onlyContractor actorId={profile.id} machines={askable} contractors={contractors} isContractor={false} locale={locale} />
      : <Link href="/partners" className={buttonVariants({ variant: "secondary" })}>{t("nav.partners", locale)}<ArrowRightIcon className="text-base" /></Link>
    : undefined;

  return (
    <PageContainer>
      <PageHeader
        title={t(isContractor ? "work.contractorTitle" : "work.title", locale)}
        lead={t(isContractor ? "work.contractorSubtitle" : "work.subtitle", locale)}
        infoKey={isContractor ? "workContractor" : "work"} locale={locale}
        actions={firstRun || contractors.length === 0 ? undefined : ask}
      />

      <Flash tone="error" message={errorMessage(raw.error, locale)} />

      {firstRun ? null : (
        <FilterBar
          path="/work" search={search} filtersLabel={t("filters.filters", locale)} clearLabel={t("filters.clearAll", locale)} rememberKey="work" groups={groups}
          searchField={{ label: t("work.searchLabel", locale), clearLabel: t("common.clearSearch", locale), placeholder: t(isContractor ? "work.searchHintContractor" : "work.searchHint", locale) }}
        />
      )}

      {none ? (
        <FilteredEmpty filtered={filters.active} clearHref={filters.clearHref} title={t("empty.noMatchTitle", locale)} hint={t("empty.noMatchHint", locale)} clearLabel={t("empty.clearFilters", locale)}>
          {machines.length === 0 && !isContractor ? (
            <NeedsVehicle hint={t("work.needsVehicleHint", locale)} canAdd={decides} icon={<PartnersIcon />} locale={locale} />
          ) : (
            <EmptyState
              icon={<PartnersIcon />} title={t("work.empty", locale)} action={ask}
              hint={t(isContractor ? "work.emptyHintContractor" : !decides ? "work.emptyHintReader" : contractors.length > 0 ? "work.emptyHint" : "work.emptyHintNoContractor", locale)}
            />
          )}
        </FilteredEmpty>
      ) : sp.status ? (
        <div className="flex flex-col gap-3">
          {list(sp.status === "closed" ? history : found)}
          {sp.status === "closed" ? pager : null}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {(["yours", "theirs"] as const).map((which) => {
            const some = turn(which);
            return some.length > 0 ? (
              <section key={which} className="flex flex-col gap-2">
                <ListHeading count={some.length}>{t(heading[which], locale)}</ListHeading>
                {list(some)}
              </section>
            ) : null;
          })}
          {history.length > 0 ? (
            <Disclosure summary={t("workview.groups.closed", locale)} meta={String(closedCount)} defaultOpen={page > 1 || !!sp.q}>
              {list(history, true)}
              {pager}
            </Disclosure>
          ) : null}
        </div>
      )}
    </PageContainer>
  );
}

