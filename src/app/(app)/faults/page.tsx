import { requireProfile, currentFarmId, effectiveFarmRole } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { errorMessage } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { readAll, readByIds } from "@/lib/supabase/read-all";
import { signedUrlsByPath } from "@/lib/signed-urls";
import { t } from "@/lib/i18n";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { num, whenText } from "@/lib/format";
import { NewJobCard } from "@/app/(app)/jobcards/new-job-card";
import { Card } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { AllClear, FilteredEmpty } from "@/components/ui/empty-state";
import { Flash } from "@/components/ui/flash";
import { FaultsIcon, MicIcon, PlusIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/badge";
import { UrgencyStatus } from "@/components/ui/status";
import { buttonVariants } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState } from "@/components/ui/filter-state";
import { LinkRow, RowBody, RowList } from "@/components/ui/link-row";
import { Pager } from "@/components/ui/pager";
import { keepWords } from "@/components/ui/keep-words";
import { windowStart } from "@/lib/dashboard/compute";
import { ReportFaultDialog } from "@/components/report-fault-dialog";
import { Photo } from "@/components/ui/photo";
import { FaultMenu } from "@/components/faults/fault-actions";
import { addPeopleOnRecord } from "@/lib/people";
import { NeedsVehicle } from "@/components/needs-vehicle";
import { drivingNow } from "@/lib/driving-now";
import { teamOf } from "@/lib/team";
import { fill } from "@/lib/fill";
import { chipOf, faultActions, faultStanding } from "@/lib/fault-standing";
import { PAGE_SIZE, pageNumber } from "@/lib/paging";
import { wordsFound } from "@/lib/search-words";

type Fault = {
  id: string; machine_id: string; farm_id: string; description: string | null;
  urgency: string | null; status: string;
  created_at: string; reporter_name: string | null; job_card_id: string | null;
  assigned_to: string | null; resolved_at: string | null;
};
type Machine = { id: string; name: string; farm_id: string };
type Request = { id: string; status: string; workshop_id: string | null; created_from_fault_id: string };
type Attach = { id: string; parent_id: string; kind: string; storage_path: string | null };
const COLUMNS = "id, machine_id, farm_id, description, urgency, status, created_at, reporter_name, job_card_id, assigned_to, resolved_at";
const URGENCIES = ["stopped", "limping", "can_work"] as const;
const URGENCY_RANK: Record<string, number> = { stopped: 0, limping: 1, can_work: 2 };
/** The windows the dashboard links with: its day choices, and 3, 6 and 12 months of 31 days. */
const SINCE_DAYS = ["1", "7", "30", "93", "186", "372"] as const;
/** The history is to look something up in, not to work through: its newest, more of it for a chosen window. */
const HISTORY_ROWS = 25, HISTORY_ROWS_SINCE = 100;

export default async function FaultsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; page?: string; q?: string; assigned?: string; machine?: string; report?: string; urgency?: string; since?: string }>;
}) {
  const profile = await requireProfile();
  const sp = await searchParams;
  const locale = profile.lang;
  const supabase = await createClient();

  const farmId = await currentFarmId(profile);
  const page = pageNumber(sp.page);
  const isContractor = profile.role === "workshop";
  const q = sp.q?.trim().slice(0, 100) || undefined;
  // "Who has it": mine, or nobody's yet. One single-choice URL param, like /jobcards.
  const assigned = sp.assigned === "mine" || sp.assigned === "nobody" ? sp.assigned : undefined;
  // From the dashboard's widgets: how urgent, and reported within the last N farm days (the
  // same window the widget counted, lib/dashboard/compute windowStart). No urgency counts as
  // "can still work", as everywhere.
  const urgency = (URGENCIES as readonly string[]).includes(sp.urgency ?? "") ? sp.urgency : undefined;
  const since = (SINCE_DAYS as readonly string[]).includes(sp.since ?? "") ? sp.since : undefined;
  const sinceIso = since ? windowStart(new Date(), Number(since)).iso : null;
  const faultQuery = (count?: "exact") => {
    let query = supabase.from("faults").select(COLUMNS, count ? { count } : undefined).is("deleted_at", null);
    if (assigned === "mine") query = query.eq("assigned_to", profile.id);
    if (urgency === "can_work") query = query.or("urgency.eq.can_work,urgency.is.null");
    else if (urgency) query = query.eq("urgency", urgency);
    if (sinceIso) query = query.gte("created_at", sinceIso);
    return farmId ? query.eq("farm_id", farmId) : query;
  };
  const sorted = (count?: "exact") => faultQuery(count).eq("status", "resolved").order("resolved_at", { ascending: false, nullsFirst: false });
  const historyRows = since ? HISTORY_ROWS_SINCE : HISTORY_ROWS;

  // What is still broken is read whole, however old: the worst come first and nothing falls off the end. The history
  // is its newest rows, or all of it under a search, because the words may be on the oldest one.
  const [activeRes, historyRes, machineRes, linkRes, workshopRes, teamRes] = await Promise.all([
    readAll<Fault>(() => faultQuery().neq("status", "resolved").order("created_at", { ascending: false })),
    assigned === "nobody" ? Promise.resolve({ data: [] as Fault[], error: null, count: 0 })
      : q ? readAll<Fault>(() => sorted())
        : sorted("exact").order("id").limit(historyRows),
    readAll<Machine>(() => {
      const query = supabase.from("machines").select("id, name, farm_id").is("deleted_at", null).order("name");
      return farmId ? query.eq("farm_id", farmId) : query;
    }),
    supabase.from("workshop_links").select("workshop_id, farm_id").eq("status", "active").is("deleted_at", null),
    supabase.from("workshops").select("id, name").is("deleted_at", null),
    teamOf(supabase, farmId),
  ]);
  mustAll([activeRes, historyRes, machineRes, linkRes, workshopRes, teamRes], "faults:list");
  const activeAll = (activeRes.data as Fault[] | null) ?? [];
  const historyAll = (historyRes.data as Fault[] | null) ?? [];
  const everyFault = [...activeAll, ...historyAll];
  const machines = (machineRes.data as Machine[] | null) ?? [];
  const nameById = new Map(machines.map((m) => [m.id, m.name]));
  const users = teamRes.data ?? [];

  // What each is on: its job card (through the visibility view, so one this person may not open is never linked), or the
  // request that went to a contractor.
  const [jobRes, requestRes, people] = await Promise.all([
    readByIds<{ id: string; status: string }>(
      everyFault.map((f) => f.job_card_id).filter((v): v is string => !!v),
      (chunk) => supabase.from("job_cards_visible").select("id, status").in("id", chunk).is("deleted_at", null),
    ),
    readByIds<Request>(
      activeAll.filter((f) => !f.job_card_id).map((f) => f.id),
      (chunk) => supabase.from("work_requests").select("id, status, workshop_id, created_from_fault_id").in("created_from_fault_id", chunk).is("deleted_at", null),
    ),
    isContractor ? new Map<string, string>() : addPeopleOnRecord(supabase, new Map(users.map((u) => [u.id, u.name])), everyFault.map((f) => f.assigned_to)),
  ]);
  const jobStatus = new Map((must(jobRes, "faults:job-cards") ?? []).map((j) => [j.id, j.status]));
  const requestOf = new Map((must(requestRes, "faults:requests") ?? []).map((r) => [r.created_from_fault_id, r]));
  const workshopNames = new Map(((workshopRes.data ?? []) as { id: string; name: string }[]).map((w) => [w.id, w.name]));
  const contractors = ((linkRes.data ?? []) as { workshop_id: string; farm_id: string }[]).filter((l) => workshopNames.has(l.workshop_id))
    .map((l) => ({ id: l.workshop_id, farm_id: l.farm_id, name: workshopNames.get(l.workshop_id)! }));

  const vehicle = (f: Fault) => nameById.get(f.machine_id) ?? t("fines.unknownVehicle", locale);
  const jobOf = (f: Fault) => (f.job_card_id ? jobStatus.get(f.job_card_id) ?? null : null);
  const person = (f: Fault) => {
    const name = f.assigned_to ? people.get(f.assigned_to) : undefined;
    return name ? { name, you: f.assigned_to === profile.id } : null;
  };
  const contractorOf = (f: Fault) => {
    const id = requestOf.get(f.id)?.workshop_id;
    // A contractor reads their own requests: "With" themselves says nothing.
    return id && !isContractor ? workshopNames.get(id) ?? null : null;
  };
  const standing = (f: Fault) => {
    const request = requestOf.get(f.id);
    return faultStanding({ status: f.status, job: jobOf(f), request: request ? { status: request.status, contractor: contractorOf(f) } : null, person: person(f) }, locale);
  };
  const found = (f: Fault) => wordsFound(q, [vehicle(f), f.description, f.reporter_name, person(f)?.name, contractorOf(f)]);
  const active = activeAll.filter((f) => found(f) && (assigned !== "nobody" || standing(f).nobody))
    // Worst first; the newest first among those as bad as each other, as they were read.
    .sort((a, b) => (URGENCY_RANK[a.urgency ?? ""] ?? 2) - (URGENCY_RANK[b.urgency ?? ""] ?? 2) || b.created_at.localeCompare(a.created_at));
  const historyFound = historyAll.filter(found);
  const history = historyFound.slice(0, historyRows);
  const openCount = active.length;
  const sortedCount = q ? historyFound.length : ("count" in historyRes ? historyRes.count : null) ?? historyFound.length;
  const shown = active.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  // Vehicles, not reports: two about one tractor are one tractor.
  const stoppedCount = new Set(active.filter((f) => f.urgency === "stopped").map((f) => f.machine_id)).size;

  const roles = new Map(await Promise.all([...new Set([...machines.map((m) => m.farm_id), ...everyFault.map((f) => f.farm_id)])].map(async (id) =>
    [id, isContractor ? "workshop" : await effectiveFarmRole(id, profile)] as const)));
  const roleAt = (id: string) => roles.get(id) ?? "";
  // A driver reads the vehicles they may log on: their own, or every one when the owner has allowed that.
  const reportMachines = machines.filter((m) => ["rr_admin", "owner", "manager", "mechanic", "operator"].includes(roleAt(m.farm_id)));
  const canReport = reportMachines.length > 0;
  const canAddVehicle = Boolean(farmId) && ["owner", "manager"].includes((await effectiveFarmRole(farmId!, profile)) ?? "");
  // Asked for by the address, else the vehicle this person is driving now.
  const driving = canReport ? await drivingNow(supabase, farmId, profile.id) : null;
  const defaultMachineId = [sp.machine, driving].find((id): id is string => !!id && reportMachines.some((m) => m.id === id));
  // Only people who can be given a problem get the "Who has it" filter; a driver is never given one.
  const canTriage = [...roles.values()].some((r) => ["rr_admin", "owner", "manager", "mechanic", "workshop"].includes(r ?? ""));

  // Photos and voice notes of the problems on this page, one request per bucket, not one per file.
  const mediaRes = await readByIds<Attach>(
    shown.map((f) => f.id),
    (chunk) => supabase.from("attachments").select("id, parent_id, kind, storage_path").eq("parent_type", "fault").is("deleted_at", null).in("parent_id", chunk),
  );
  const media = must(mediaRes, "faults:attachments") ?? [];
  const photoRows = media.filter((a) => a.kind !== "voice" && a.storage_path);
  const photoUrls = await signedUrlsByPath(supabase, "fault-photos", photoRows.map((a) => a.storage_path), 3600);
  // Soft, not must: one file missing from storage would otherwise take the whole list
  // down on every visit. That one is reported and left out.
  if (photoUrls.error) soft({ data: null, error: photoUrls.error }, "faults:media-url");
  const photosOf = (id: string) => photoRows.filter((a) => a.parent_id === id).map((a) => photoUrls.urls.get(a.storage_path!)).filter((u): u is string => !!u);
  const hasVoice = new Set(media.filter((a) => a.kind === "voice").map((a) => a.parent_id));

  const search = new URLSearchParams(
    Object.entries({ q, assigned, urgency, since }).filter((e): e is [string, string] => !!e[1]),
  ).toString();
  if (page > 1 && shown.length === 0) redirect(`/faults${search ? `?${search}` : ""}`);
  const filterGroups = [
    {
      paramName: "assigned",
      label: t("faults.assignedFilter", locale),
      current: assigned,
      options: [
        { value: "", label: t("filters.all", locale) },
        { value: "mine", label: t("faults.mine", locale) },
        { value: "nobody", label: t("faults.nobodyYet", locale) },
      ],
    },
    {
      paramName: "urgency",
      label: t("faults.urgencyFilter", locale),
      current: urgency,
      options: [{ value: "", label: t("filters.all", locale) }, ...URGENCIES.map((u) => ({ value: u, label: t(`urgency.${u}`, locale) }))],
    },
    {
      paramName: "since",
      label: t("faults.sinceFilter", locale),
      current: since,
      options: [{ value: "", label: t("filters.all", locale) }, ...SINCE_DAYS.map((d) => ({ value: d, label: t(`faults.since.${d}`, locale) }))],
    },
  ];
  const filtered = filterState("/faults", search, filterGroups, { searchParam: "q", pageParam: "page" });
  const SAVED: Record<string, string> = {
    resolved: "faults.savedResolved",
    acknowledged: "faults.savedAcknowledged",
    started: "faults.savedStarted",
    assigned: "faults.savedAssigned",
    reopened: "faults.savedReopened",
  };
  const savedMessage = sp.saved ? t(SAVED[sp.saved] ?? "ui.saved", locale) : undefined;

  const sortedAt = (f: Fault) => f.resolved_at ?? f.created_at;
  const reported = (f: Fault) => (f.reporter_name
    ? fill(t("faults.reportedByWhen", locale), { name: f.reporter_name, when: whenText(f.created_at, locale) })
    : whenText(f.created_at, locale));

  return (
    <PageContainer size="wide">
      {/*
        Reporting a fault is what an operator opens this screen to do, so it stays the
        one filled action, in a dialog rather than a permanently expanded capture card.
        Below `lg` the tab bar already carries "Report a fault" (`/faults?report=1`,
        which opens this same dialog), so the page does not repeat it as a second
        green button there.
      */}
      <PageHeader
        title={t("faults.titleNew", locale)}
        infoKey="faults"
        locale={locale}
        meta={
          <>
            {stoppedCount > 0 ? (
              <>
                <span className="font-medium text-status-overdue">
                  {stoppedCount === 1
                    ? t("faults.oneStandingStill", locale)
                    : t("faults.standingStill", locale).replace("{n}", num(stoppedCount))}
                </span>
                {" · "}
              </>
            ) : null}
            {keepWords([t("faults.openCount", locale).replace("{n}", num(openCount)), sortedCount > 0 ? t("faults.sortedCount", locale).replace("{n}", num(sortedCount)) : null].filter(Boolean).join(" · "))}
          </>
        }
        actions={
          canReport && machines.length > 0 ? (
            <ReportFaultDialog
              machines={reportMachines.map((m) => ({ id: m.id, name: m.name }))}
              defaultMachineId={defaultMachineId}
              redirectTo="/faults?saved=1"
              locale={locale}
              openParam="report"
              triggerIcon={<PlusIcon />}
              triggerClassName="hidden lg:inline-flex"
            />
          ) : null
        }
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={savedMessage} />
      {/* Report came from the tab bar but there is nothing this person may report on (5 Dec
          2026): it used to land on this list with no form and no word why. */}
      <Flash
        tone="info"
        message={sp.report === "1" && !canReport ? t(canAddVehicle ? "faults.reportNeedsVehicle" : "faults.reportNeedsAssignment", locale) : undefined}
      />

      {canTriage && machines.length > 0 && (everyFault.length > 0 || filtered.active) ? (
        <FilterBar
          path="/faults"
          search={search}
          groups={filterGroups}
          searchField={{ label: t("faults.searchLabel", locale), clearLabel: t("common.clearSearch", locale), placeholder: t("faults.searchHint", locale) }}
          filtersLabel={t("filters.filters", locale)}
          clearLabel={t("filters.clearAll", locale)}
          rememberKey="faults"
        />
      ) : null}

      {machines.length === 0 && everyFault.length === 0 ? (
        <NeedsVehicle icon={<FaultsIcon />} hint={t("faults.needsVehicleHint", locale)} canAdd={canAddVehicle} locale={locale} />
      ) : openCount === 0 ? (
        <FilteredEmpty
          filtered={filtered.active}
          clearHref={filtered.clearHref}
          title={t("empty.noMatchTitle", locale)}
          hint={t("empty.noMatchHint", locale)}
          clearLabel={t("empty.clearFilters", locale)}
        >
          <AllClear
            icon={<FaultsIcon />}
            title={t("faults.nothingBrokenTitle", locale)}
            hint={
              history[0]
                ? `${t("faults.nothingBrokenHint", locale)} ${fill(t("faults.lastSorted", locale), { when: whenText(sortedAt(history[0]), locale) })}`
                : t("faults.nothingBrokenHint", locale)
            }
          />
        </FilteredEmpty>
      ) : null}

      {shown.length === 0 ? null : (
        // Two columns of cards from 1280px; still worst first, reading left to right.
        <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2 xl:items-start">
          {shown.map((f) => {
            const stands = standing(f);
            const photos = photosOf(f.id);
            const role = roleAt(f.farm_id);
            const canJob = ["rr_admin", "owner", "manager", "mechanic", "workshop"].includes(role);
            const canResolve = ["rr_admin", "owner", "manager", "mechanic"].includes(role);
            const job = jobOf(f), request = requestOf.get(f.id) ?? null;
            const next = job ? (
              <Link href={`/jobcards/${f.job_card_id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("work.openJobCard", locale)}</Link>
            ) : request ? (
              <Link href={`/work/${request.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("jobcards.workflow.openRequest", locale)}</Link>
            ) : canJob && !f.job_card_id ? (
              <NewJobCard
                triggerVariant="secondary" triggerSize="sm"
                actorId={profile.id}
                machines={[{ id: f.machine_id, farm_id: f.farm_id, name: vehicle(f), allowExternal: ["owner", "manager", "rr_admin"].includes(role) }]}
                contractors={contractors} isContractor={isContractor} locale={locale} sourceFault={{ id: f.id, description: f.description }}
              />
            ) : null;
            const actions = faultActions({ status: f.status, canJob, canResolve, job, onCard: !!f.job_card_id, asked: !!request });
            const menu = actions.length > 0 ? (
              <FaultMenu fault={{ id: f.id, assignedTo: f.assigned_to }} actions={actions} title={vehicle(f)} team={users} names={people} locale={locale} />
            ) : null;
            return (
              <li key={f.id} id={`fault-${f.id}`} className="scroll-mt-24">
                {/* A thick edge in the urgency's colour (7 Dec 2026): standing still is red, limping
                    the due gold, so the worst problems read from across the room before a word. */}
                <Card className={cn(f.urgency === "stopped" && "border-l-4 border-l-status-overdue", f.urgency === "limping" && "border-l-4 border-l-accent")}>
                  {/* One tap opens the problem's own page (28 Dec 2026, open request 46: "the same feel" as the map's
                      page, less on the screen): what is wrong with what, how bad, where it stands, a small photo. The photos
                      large, the voice note and where it happened are on that page. */}
                  <Link
                    href={`/faults/${f.id}`}
                    className="focus-ring -m-1 flex min-w-0 items-start gap-3 rounded-xl p-1 [container-type:inline-size] hover:bg-surface-hover"
                    data-fault-row=""
                  >
                    <RowBody
                      lead={photos.length > 0 ? (
                        <span className="relative shrink-0">
                          <Photo src={photos[0]} alt="" size="thumb" className="size-16 rounded-xl ring-1 ring-edge-soft" />
                          {photos.length > 1 ? (
                            <span className="absolute bottom-1 right-1 rounded-full bg-black/65 px-1.5 text-2xs font-bold leading-4 text-white">+{photos.length - 1}</span>
                          ) : null}
                        </span>
                      ) : undefined}
                      title={vehicle(f)}
                      sub={f.description?.trim() || t("faultView.noDescription", locale)}
                      badges={
                        <>
                          {f.urgency ? <UrgencyStatus value={f.urgency} locale={locale} /> : null}
                          <StatusBadge {...chipOf(stands)} />
                        </>
                      }
                      meta={
                        <>
                          {keepWords([stands.who, reported(f)].filter(Boolean).join(" · "))}
                          {hasVoice.has(f.id) ? (
                            <span className="ml-2 inline-flex items-center gap-1 whitespace-nowrap align-middle"><MicIcon aria-hidden /> {t("faults.hasVoiceNote", locale)}</span>
                          ) : null}
                        </>
                      }
                    />
                  </Link>
                  {next || menu ? <div className="mt-3 flex items-center justify-between gap-2">{next ?? <span />}{menu}</div> : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <Pager
        page={page} hasOlder={openCount > page * PAGE_SIZE}
        href={(n) => {
          const next = new URLSearchParams(search);
          next.set("page", String(n));
          return `/faults?${next.toString()}`;
        }}
        label={t("faults.pages", locale)} newerLabel={t("faults.previousPage", locale)} olderLabel={t("faults.nextPage", locale)}
      />

      {/* History to read, not work to do: collapsed under the active list. Each opens its own page, where it can be put back. */}
      {history.length > 0 ? (
        <Disclosure summary={t("faults.sortedOut", locale)} meta={num(sortedCount)} defaultOpen={openCount === 0 && !!q}>
          <RowList bleed>
            {history.map((f) => (
              <LinkRow
                key={f.id} id={`fault-${f.id}`} className="scroll-mt-24"
                href={`/faults/${f.id}`}
                title={vehicle(f)}
                sub={f.description?.trim() || undefined}
                meta={[fill(t("faults.sortedWhen", locale), { when: whenText(sortedAt(f), locale) }), f.reporter_name].filter(Boolean).join(" · ")}
              />
            ))}
          </RowList>
          {sortedCount > history.length ? (
            <p className="pt-3 text-sm text-ink-muted">{t("faults.historyLatest", locale).replace("{n}", num(history.length))}</p>
          ) : null}
        </Disclosure>
      ) : null}
    </PageContainer>
  );
}
