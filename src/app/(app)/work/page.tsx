import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { Pager, PAGE_SIZE, pageNumber, pageRange } from "@/components/ui/pager";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { WORK_STATUSES, isWorkStatus, workStatusLabel } from "@/lib/work";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { EmptyState, FilteredEmpty } from "@/components/ui/empty-state";
import { PartnersIcon } from "@/components/ui/icons";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState } from "@/components/ui/filter-state";
import { Disclosure } from "@/components/ui/disclosure";
import { ListHeading, RowList } from "@/components/ui/link-row";
import { WorkRow } from "@/components/work/work-row";

type WorkRequest = {
  id: string; farm_id: string; machine_id: string; workshop_id: string | null; kind: string; status: string;
  priority: string; title: string | null; quote_amount_cents: number | null;
  invoice_amount_cents: number | null; updated_at: string; created_at: string;
};

/**
 * Work sent to contractors, or, for a contractor, work from the farms they serve.
 *
 * It grouped rows under a status badge for every one of eight statuses, printed the date
 * as an ISO string, and showed a contractor their own business name on every card. Now
 * open work is one list, newest first, closed work folds away, and each row names the
 * other party: the farm for a contractor, the contractor for a farm.
 */
export default async function WorkListPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; machine?: string; page?: string }>;
}) {
  const profile = await requireProfile();
  const raw = await searchParams;
  // A hand-edited or stale address (`?status=foo`, `?machine=abc`) filters nothing, as
  // it always did: Postgres refuses a value its enum or uuid column cannot hold, and now
  // that reads fail loudly that refusal would be the error screen instead of the list.
  const sp = {
    ...raw,
    status: raw.status && isWorkStatus(raw.status) ? raw.status : undefined,
    machine: isUuid(raw.machine) ? raw.machine : undefined,
  };
  // Current query string, so a chip preserves whatever else is filtered.
  // Not the page: a different filter starts again at its first page.
  const search = new URLSearchParams(
    Object.entries(sp).filter(([k, v]) => !!v && k !== "page") as [string, string][],
  ).toString();
  const locale = profile.lang;
  const isContractor = profile.role === "workshop";

  const supabase = await createClient();
  // Open requests are listed whole, however old; closed ones are history and page, newest
  // first. One list of everything stopped at the API's thousandth row with nothing to say so.
  const page = pageNumber(sp.page);
  const requests = () => {
    let q = supabase
      .from("work_requests_visible")
      .select("id, farm_id, machine_id, workshop_id, kind, status, priority, title, quote_amount_cents, invoice_amount_cents, updated_at, created_at")
      .is("deleted_at", null);
    if (sp.machine) q = q.eq("machine_id", sp.machine);
    return q;
  };
  const showClosed = !sp.status || sp.status === "closed";
  const listResults = await Promise.all([
    sp.status === "closed"
      ? Promise.resolve({ data: [] as WorkRequest[], error: null })
      : readAll<WorkRequest>(() => (sp.status ? requests().eq("status", sp.status) : requests().neq("status", "closed"))
          .order("updated_at", { ascending: false })),
    showClosed
      ? requests().eq("status", "closed").order("updated_at", { ascending: false }).order("id").range(...pageRange(page))
      : Promise.resolve({ data: [] as WorkRequest[], error: null }),
  ]);
  // A failed read showed "no work" (and sent a later page back to the first).
  mustAll(listResults, "work:list");
  const [openRes, closedRes] = listResults;
  const closedRows = (closedRes.data as WorkRequest[] | null) ?? [];
  const hasOlder = closedRows.length > PAGE_SIZE;
  // A page number past the end (a bookmark, or history since deleted) goes back to the
  // first page rather than showing an empty list as if there were none.
  if (page > 1 && closedRows.length === 0) redirect(`/work${search ? `?${search}` : ""}`);
  const rows = [...((openRes.data as WorkRequest[] | null) ?? []), ...closedRows.slice(0, PAGE_SIZE)];
  const pager = (
    <Pager
      page={page}
      hasOlder={hasOlder}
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

  const nameResults = await Promise.all([
    supabase.from("machines").select("id, name").is("deleted_at", null).order("name"),
    supabase.from("workshops").select("id, name"),
    isContractor ? supabase.from("farms").select("id, name") : Promise.resolve({ data: [], error: null }),
  ]);
  // Not soft: a missing contractor name reads "Unassigned", which is a different fact.
  mustAll(nameResults, "work:names");
  const [{ data: ms }, { data: ws }, { data: fs }] = nameResults;
  const machines = (ms as { id: string; name: string }[] | null) ?? [];
  const nameById = Object.fromEntries(machines.map((m) => [m.id, m.name]));
  const wsById = Object.fromEntries(((ws as { id: string; name: string }[] | null) ?? []).map((w) => [w.id, w.name]));
  const farmById = Object.fromEntries(((fs as { id: string; name: string }[] | null) ?? []).map((f) => [f.id, f.name]));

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
    {
      paramName: "machine",
      label: t("work.machine", locale),
      current: sp.machine,
      options: [
        { value: "", label: t("work.allMachines", locale) },
        ...machines.map((m) => ({ value: m.id, label: m.name })),
      ],
    },
  ];
  const filters = filterState("/work", search, groups);
  const counterpart = (r: WorkRequest) => isContractor
    ? farmById[r.farm_id] ?? null
    : r.workshop_id ? wsById[r.workshop_id] ?? t("work.unassigned", locale) : t("work.unassigned", locale);

  const open = rows.filter((r) => r.status !== "closed");
  const closed = rows.filter((r) => r.status === "closed");
  const list = (items: WorkRequest[], folded = false) => (
    <RowList bleed={folded}>
      {items.map((r) => <WorkRow key={r.id} r={r} machine={nameById[r.machine_id] ?? "-"} counterpart={counterpart(r)} locale={locale} />)}
    </RowList>
  );

  return (
    <PageContainer>
      <PageHeader
        title={t(isContractor ? "work.contractorTitle" : "work.title", locale)}
        lead={t(isContractor ? "work.contractorSubtitle" : "work.subtitle", locale)}
        infoKey="work" locale={locale}
      />

      <FilterBar path="/work" search={search} filtersLabel={t("filters.filters", locale)} clearLabel={t("filters.clearAll", locale)} rememberKey="work" groups={groups} />

      {rows.length === 0 ? (
        <FilteredEmpty filtered={filters.active} clearHref={filters.clearHref} title={t("empty.noMatchTitle", locale)} hint={t("empty.noMatchHint", locale)} clearLabel={t("empty.clearFilters", locale)}>
          <EmptyState icon={<PartnersIcon />} title={t("work.empty", locale)} hint={isContractor ? t("work.emptyHintContractor", locale) : t("work.emptyHint", locale)} />
        </FilteredEmpty>
      ) : sp.status ? (
        <div className="flex flex-col gap-3">
          {list(rows)}
          {sp.status === "closed" ? pager : null}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {open.length > 0 ? (
            <section className="flex flex-col gap-2">
              <ListHeading count={open.length}>{t("workview.groups.active", locale)}</ListHeading>
              {list(open)}
            </section>
          ) : null}
          {closed.length > 0 ? (
            <Disclosure summary={t("workview.groups.closed", locale)} meta={hasOlder || page > 1 ? undefined : String(closed.length)} defaultOpen={page > 1}>
              {list(closed, true)}
              {pager}
            </Disclosure>
          ) : null}
        </div>
      )}
    </PageContainer>
  );
}

