import { redirect } from "next/navigation";
import { effectiveFarmRole, currentFarmId, requireProfileHere } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { mustAll } from "@/lib/supabase/must";
import { newOn } from "@/lib/days";
import { t } from "@/lib/i18n";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { FilteredEmpty, GetStarted } from "@/components/ui/empty-state";
import { JobCardsIcon } from "@/components/ui/icons";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState, type FilterGroup } from "@/components/ui/filter-state";
import { Disclosure } from "@/components/ui/disclosure";
import { Pager, PAGE_SIZE, pageNumber, pageRange } from "@/components/ui/pager";
import { NewJobCard, type JobMachine, type JobContractor } from "./new-job-card";
import { Flash } from "@/components/ui/flash";
import { errorMessage } from "@/lib/errors";
import { isUuid } from "@/lib/ids";
import { JOB_SHOWS, jobGroup, jobShow, minesFirst, type JobGroup } from "@/lib/job-list";
import { ListHeading, RowList } from "@/components/ui/link-row";
import { JobRow, type JobRowCard } from "@/components/jobcards/job-row";
import { NeedsVehicle } from "@/components/needs-vehicle";
import { addPeopleOnRecord } from "@/lib/people";
import { addVehiclesOnRecord } from "@/lib/trip-vehicles";
import { wordsFound } from "@/lib/search-words";

type JobCard = JobRowCard & {
  farm_id: string; machine_id: string; work_mode: string; workshop_id: string | null; external_provider_name: string | null;
  mechanic_user_id: string | null; diagnosis: string | null;
};
type Machine = JobMachine & { status: string | null };

const FIELDS = "id, farm_id, type, status, date_in, total_cents, machine_id, work_mode, workshop_id, external_provider_name, mechanic_user_id, reported_problem, diagnosis, work_performed";
const WORK_ROLES = ["owner", "manager", "mechanic", "workshop", "rr_admin"];
const GROUP_KEY: Record<JobGroup, string> = {
  review: "jobview.list.review", doing: "jobview.list.active", todo: "jobview.list.todo", done: "jobview.list.done",
};

/**
 * Every job card, by what it still needs from somebody (30 Dec 2026, open request 48).
 *
 * == In words, not in kinds ==================================================
 * A row names the vehicle, says what is wrong with it and whose job it is. It used to say "Repair, Our team" on every
 * one, and the only way to look one up was a filter with a chip for each vehicle on the farm.
 *
 * == Who reads it first ======================================================
 * For the owner, what waits for a yes comes first. For a mechanic that is somebody else's turn: theirs starts with
 * their own jobs, and the ones nobody has taken. Approved history folds away under its count, and pages.
 */
export default async function JobCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; who?: string; machine?: string; error?: string; deleted?: string; page?: string; new?: string; on?: string }>;
}) {
  const profile = await requireProfileHere();
  const raw = await searchParams;
  const locale = profile.lang;
  const isContractor = profile.role === "workshop";
  // What the address cannot hold (a stale or hand-edited link) filters nothing, rather than reaching Postgres as an error.
  const sp = {
    q: raw.q?.trim().slice(0, 100) || undefined,
    status: jobShow(raw.status),
    who: !isContractor && (raw.who === "mine" || raw.who === "none") ? raw.who : undefined,
    machine: isUuid(raw.machine) ? raw.machine : undefined,
  };
  // What a chip keeps of the address. Not the page: a different filter starts at its first.
  const search = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1])).toString();

  const supabase = await createClient();
  const farmId = await currentFarmId(profile);
  const page = pageNumber(raw.page);
  const jobCards = (count?: "exact") => {
    let q = supabase.from("job_cards_visible").select(FIELDS, count ? { count } : undefined).is("deleted_at", null);
    if (farmId) q = q.eq("farm_id", farmId);
    if (sp.machine) q = q.eq("machine_id", sp.machine);
    if (sp.who === "mine") q = q.eq("mechanic_user_id", profile.id);
    if (sp.who === "none") q = q.eq("work_mode", "internal").is("mechanic_user_id", null);
    return q;
  };
  const live = (sp.status ? [...JOB_SHOWS[sp.status]] : Object.values(JOB_SHOWS).flat()).filter((s) => s !== "approved");
  const showHistory = !sp.status || sp.status === "approved";
  const nothing = Promise.resolve({ data: [] as JobCard[], error: null, count: 0 });
  // Work still to do or to approve is read whole, however old. Approved history pages, newest first; under a search it is
  // read whole too, because the words may be on the oldest card of all.
  const reads = await Promise.all([
    live.length ? readAll<JobCard>(() => jobCards().in("status", live).order("created_at", { ascending: false })) : nothing,
    !showHistory ? nothing
      : sp.q ? readAll<JobCard>(() => jobCards().eq("status", "approved").order("created_at", { ascending: false }))
        : jobCards("exact").eq("status", "approved").order("created_at", { ascending: false }).order("id").range(...pageRange(page)),
    readAll<Machine>(() => {
      const q = supabase.from("machines").select("id, name, farm_id, status").is("deleted_at", null).order("name");
      return farmId ? q.eq("farm_id", farmId) : q;
    }),
    supabase.from("workshop_links").select("workshop_id, farm_id").eq("status", "active").is("deleted_at", null),
    supabase.from("workshops").select("id, name").is("deleted_at", null),
    isContractor ? supabase.from("farms").select("id, name") : Promise.resolve({ data: [], error: null }),
  ]);
  // A list that could not be read is not an empty one.
  mustAll(reads, "jobcards:list");
  const [liveRes, historyRes, machineRes, linkRes, workshopRes, farmRes] = reads;
  const machines = (machineRes.data as Machine[] | null) ?? [];
  const cards = [...((liveRes.data as JobCard[] | null) ?? []), ...((historyRes.data as JobCard[] | null) ?? [])];

  const vehicles = new Map(machines.map((m) => [m.id, m.name]));
  const [people] = await Promise.all([
    isContractor ? new Map<string, string>() : addPeopleOnRecord(supabase, new Map([[profile.id, profile.name ?? ""]]), cards.map((c) => c.mechanic_user_id)),
    farmId ? addVehiclesOnRecord(farmId, vehicles, cards.map((c) => c.machine_id)) : vehicles,
  ]);
  const contractorNames = new Map(((workshopRes.data ?? []) as { id: string; name: string }[]).map((w) => [w.id, w.name]));
  const farmNames = new Map(((farmRes.data ?? []) as { id: string; name: string }[]).map((f) => [f.id, f.name]));
  const vehicle = (c: JobCard) => vehicles.get(c.machine_id) ?? t("fines.unknownVehicle", locale);
  /** The person or company behind a card; `null` where nobody has it. */
  const holder = (c: JobCard) => isContractor ? farmNames.get(c.farm_id) ?? null
    : c.workshop_id ? contractorNames.get(c.workshop_id) ?? t("jobcards.workflow.external", locale)
      : c.work_mode === "external" ? c.external_provider_name ?? t("jobcards.workflow.external", locale)
        : c.mechanic_user_id ? people.get(c.mechanic_user_id) ?? null : null;
  const who = (c: JobCard) => !isContractor && c.mechanic_user_id === profile.id && !c.workshop_id ? t("jobview.you", locale)
    : holder(c) ?? (["todo", "doing"].includes(jobGroup(c.status)) && !isContractor ? t("jobview.nobodyYet", locale) : null);

  const found = sp.q
    ? cards.filter((c) => wordsFound(sp.q, [vehicle(c), holder(c), c.reported_problem, c.diagnosis, c.work_performed, t(`jobType.${c.type}`, locale)]))
    : cards;
  const inGroup = (group: JobGroup) => found.filter((c) => jobGroup(c.status) === group);
  const approved = inGroup("done");
  const from = sp.q ? (page - 1) * PAGE_SIZE : 0;
  const history = approved.slice(from, from + PAGE_SIZE);
  const approvedCount = sp.q ? approved.length : ("count" in historyRes ? historyRes.count : null) ?? approved.length;
  // A page number past the end (a bookmark, or history since removed) goes back to the first page.
  if (page > 1 && history.length === 0) redirect(`/jobcards${search ? `?${search}` : ""}`);
  const pager = (
    <Pager
      page={page} hasOlder={approved.length > from + PAGE_SIZE}
      href={(n) => {
        const next = new URLSearchParams(search);
        next.set("page", String(n));
        return `/jobcards?${next.toString()}`;
      }}
      label={t("ui.pages", locale)} newerLabel={t("ui.pageNewer", locale)} olderLabel={t("ui.pageOlder", locale)}
    />
  );

  const farmRoles = new Map(await Promise.all([...new Set(machines.map((m) => m.farm_id))].map(async (id) =>
    [id, isContractor ? "workshop" : await effectiveFarmRole(id, profile)] as const)));
  const roleAt = (m: JobMachine) => farmRoles.get(m.farm_id) ?? "";
  const canManage = [...farmRoles.values()].some((r) => r === "owner" || r === "manager") || ["owner", "manager"].includes(profile.role);
  const mayStart = isContractor || WORK_ROLES.includes(profile.role) || [...farmRoles.values()].some((r) => WORK_ROLES.includes(r ?? ""));
  const creationMachines = machines
    .filter((m) => WORK_ROLES.includes(roleAt(m)) && !["sold", "retired"].includes(m.status ?? ""))
    .map(({ id, name, farm_id }) => ({ id, name, farm_id, allowExternal: ["owner", "manager", "rr_admin"].includes(farmRoles.get(farm_id) ?? "") }));
  const contractors: JobContractor[] = ((linkRes.data ?? []) as { workshop_id: string; farm_id: string }[])
    .filter((link) => contractorNames.has(link.workshop_id))
    .map((link) => ({ id: link.workshop_id, farm_id: link.farm_id, name: contractorNames.get(link.workshop_id)! }));

  const groups: FilterGroup[] = [
    {
      paramName: "status", label: t("jobview.filterState", locale), current: sp.status,
      options: [
        { value: "", label: t("filters.all", locale) },
        { value: "open", label: t(GROUP_KEY.todo, locale) },
        { value: "in_progress", label: t("jobStatus.in_progress", locale) },
        { value: "waiting_parts", label: t("jobStatus.waiting_parts", locale) },
        { value: "completed", label: t(GROUP_KEY.review, locale) },
        { value: "approved", label: t(GROUP_KEY.done, locale) },
      ],
    },
    ...(isContractor ? [] : [{
      paramName: "who", label: t("jobview.filterWho", locale), current: sp.who,
      options: [
        { value: "", label: t("filters.all", locale) },
        ...(mayStart ? [{ value: "mine", label: t("jobview.mine", locale) }] : []),
        { value: "none", label: t("jobview.nobodyYet", locale) },
      ],
    }]),
    // One vehicle is a way in from its own page, not a choice: a chip for each of a hundred vehicles is no filter.
    ...(sp.machine ? [{
      paramName: "machine", label: t("jobcards.machine", locale), current: sp.machine,
      options: [
        { value: "", label: t("jobcards.allMachines", locale) },
        { value: sp.machine, label: vehicles.get(sp.machine) ?? t("fines.unknownVehicle", locale) },
      ],
    }] : []),
  ];
  const filters = filterState("/jobcards", search, groups, { searchParam: "q" });
  const mechanic = [...farmRoles.values()].every((r) => r === "mechanic") && farmRoles.size > 0;
  const order: JobGroup[] = mechanic || isContractor ? ["doing", "todo", "review"] : ["review", "doing", "todo"];
  const row = (c: JobCard) => <JobRow key={c.id} card={c} machine={vehicle(c)} who={who(c)} locale={locale} />;
  const newCard = creationMachines.length > 0 ? (
    <NewJobCard actorId={profile.id} machines={creationMachines} contractors={contractors} isContractor={isContractor} locale={locale} day={newOn(raw)} />
  ) : undefined;
  const none = found.length === 0;
  const firstRun = none && !filters.active;

  return (
    // From 1280px the groups below sit side by side as a board (PageContainer gives the width).
    <PageContainer>
      <PageHeader title={t("jobcards.title", locale)} infoKey="jobcards" locale={locale} actions={firstRun ? undefined : newCard} />

      <Flash tone="error" message={errorMessage(raw.error, locale)} />
      <Flash tone="success" message={raw.deleted ? t("jobview.removedFlash", locale) : undefined} />

      {firstRun ? null : (
        <FilterBar
          path="/jobcards" search={search} filtersLabel={t("filters.filters", locale)} clearLabel={t("filters.clearAll", locale)} rememberKey="jobcards" groups={groups}
          searchField={{ label: t("jobview.searchLabel", locale), clearLabel: t("common.clearSearch", locale), placeholder: t("jobview.searchHint", locale) }}
        />
      )}

      {none ? (
        <FilteredEmpty filtered={filters.active} clearHref={filters.clearHref} title={t("empty.noMatchTitle", locale)} hint={t("empty.noMatchHint", locale)} clearLabel={t("empty.clearFilters", locale)}>
          {machines.length === 0 && !isContractor ? (
            <NeedsVehicle hint={t("jobcards.needsVehicleHint", locale)} canAdd={canManage} icon={<JobCardsIcon />} locale={locale} />
          ) : (
            <GetStarted
              icon={<JobCardsIcon />} title={t("jobcards.empty", locale)} action={newCard}
              hint={t(isContractor ? "jobcards.emptyHintContractor" : newCard ? "jobcards.emptyHint" : "jobcards.emptyHintReader", locale)}
            />
          )}
        </FilteredEmpty>
      ) : sp.status ? (
        <div className="flex flex-col gap-3">
          <RowList>{(sp.status === "approved" ? history : found).map(row)}</RowList>
          {sp.status === "approved" ? pager : null}
        </div>
      ) : (
        <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[repeat(auto-fit,minmax(24rem,1fr))] xl:items-start">
          {order.map((group) => {
            const list = mechanic ? minesFirst(inGroup(group), profile.id) : inGroup(group);
            return list.length > 0 ? (
              <section key={group} className="flex flex-col gap-2">
                <ListHeading count={list.length}>{t(GROUP_KEY[group], locale)}</ListHeading>
                <RowList>{list.map(row)}</RowList>
              </section>
            ) : null;
          })}
          {history.length > 0 ? (
            <Disclosure summary={t(GROUP_KEY.done, locale)} meta={String(approvedCount)} defaultOpen={page > 1 || !!sp.q}>
              <RowList bleed>{history.map(row)}</RowList>
              {pager}
            </Disclosure>
          ) : null}
        </div>
      )}
    </PageContainer>
  );
}
