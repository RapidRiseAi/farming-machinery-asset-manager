import { requireProfile, currentFarmId, effectiveFarmRole } from "@/lib/auth";
import Link from "next/link";
import { errorMessage } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { must, soft } from "@/lib/supabase/must";
import { signedUrlsByPath } from "@/lib/signed-urls";
import { t } from "@/lib/i18n";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { relativeDate } from "@/lib/format";
import { resolveFault, reopenFault, acknowledgeFault, startFault, assignFault } from "./actions";
import { NewJobCard } from "@/app/(app)/jobcards/new-job-card";
import { Card } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { AllClear } from "@/components/ui/empty-state";
import { Flash } from "@/components/ui/flash";
import { FaultsIcon, PlusIcon } from "@/components/ui/icons";
import { ActionMenu } from "@/components/ui/action-menu";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { UrgencyStatus, FaultStatus, JobStatus } from "@/components/ui/status";
import { buttonVariants } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { FilterBar } from "@/components/ui/filter-bar";
import { filterState } from "@/components/ui/filter-state";
import { windowStart } from "@/lib/dashboard/compute";
import { FilteredEmpty } from "@/components/ui/empty-state";
import { ReportFaultDialog } from "@/components/report-fault-dialog";
import { num } from "@/lib/format";

type Fault = {
  id: string; machine_id: string; farm_id: string; description: string | null;
  category: string | null; urgency: string | null; status: string;
  created_at: string; reporter_name: string | null; job_card_id: string | null;
  assigned_to: string | null; lat: number | null; lng: number | null;
  resolved_at: string | null;
};
type Attach = { id: string; parent_id: string; kind: string; storage_path: string | null };
const URGENCIES = ["stopped", "limping", "can_work"] as const;
/** The windows the dashboard links with: its day choices, and 3, 6 and 12 months of 31 days. */
const SINCE_DAYS = ["1", "7", "30", "93", "186", "372"] as const;

export default async function FaultsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; page?: string; assigned?: string; machine?: string; report?: string; urgency?: string; since?: string }>;
}) {
  const profile = await requireProfile();
  const sp = await searchParams;
  const locale = profile.lang;
  const supabase = await createClient();

  const farmId = await currentFarmId(profile);
  const page = Math.min(10000, Math.max(1, Math.floor(Number(sp.page) || 1)));
  const columns = "id, machine_id, farm_id, description, category, urgency, status, created_at, reporter_name, job_card_id, assigned_to, lat, lng, resolved_at";
  // "Who has it": mine, or nobody's yet. One single-choice URL param, like /jobcards.
  const assigned = sp.assigned === "mine" || sp.assigned === "nobody" ? sp.assigned : undefined;
  // From the dashboard's widgets: how urgent, and reported within the last N farm days (the
  // same window the widget counted, lib/dashboard/compute windowStart). No urgency counts as
  // "can still work", as everywhere.
  const urgency = (URGENCIES as readonly string[]).includes(sp.urgency ?? "") ? sp.urgency : undefined;
  const since = (SINCE_DAYS as readonly string[]).includes(sp.since ?? "") ? sp.since : undefined;
  const sinceIso = since ? windowStart(new Date(), Number(since)).iso : null;
  const faultQuery = () => {
    let query = supabase.from("faults").select(columns, { count: "exact" }).is("deleted_at", null);
    if (assigned === "mine") query = query.eq("assigned_to", profile.id);
    if (assigned === "nobody") query = query.is("assigned_to", null);
    if (urgency === "can_work") query = query.or("urgency.eq.can_work,urgency.is.null");
    else if (urgency) query = query.eq("urgency", urgency);
    if (sinceIso) query = query.gte("created_at", sinceIso);
    return farmId ? query.eq("farm_id", farmId) : query;
  };
  // PostgreSQL enum order is not lifecycle priority. Never let resolved history
  // displace active faults before urgency sorting/pagination.
  const [activeResult, historyResult] = await Promise.all([
    faultQuery().neq("status", "resolved").order("urgency", { ascending: false })
      .order("created_at", { ascending: false }).order("id").range((page - 1) * 50, page * 50 - 1),
    // A "since" view lists what was reported in it, sorted ones too, so it shows more history.
    faultQuery().eq("status", "resolved").order("created_at", { ascending: false }).limit(since ? 100 : 25),
  ]);
  if (activeResult.error || historyResult.error) throw new Error("Could not load faults.");
  const rawFaults = [...(activeResult.data ?? []), ...(historyResult.data ?? [])] as Fault[];

  // Combine the separately paged active list and recent history, keeping resolved
  // rows below active work. Database urgency ordering happens before pagination.
  const URGENCY_RANK: Record<string, number> = { stopped: 0, limping: 1, can_work: 2 };
  const faults = [...rawFaults].sort((a, b) => {
    const ar = a.status === "resolved" ? 1 : 0;
    const br = b.status === "resolved" ? 1 : 0;
    if (ar !== br) return ar - br;
    const au = URGENCY_RANK[a.urgency ?? ""] ?? 3;
    const bu = URGENCY_RANK[b.urgency ?? ""] ?? 3;
    if (au !== bu) return au - bu;
    return b.created_at.localeCompare(a.created_at);
  });

  const machineQuery = supabase.from("machines").select("id, name, farm_id, assigned_operator_id").is("deleted_at", null).order("name");
  // Who may report, and every machine's name, come from this: a failed read is the error screen.
  const mData = must(await (farmId ? machineQuery.eq("farm_id", farmId) : machineQuery), "faults:machines");
  const machines = (mData as { id: string; name: string; farm_id: string; assigned_operator_id: string | null }[] | null) ?? [];
  const nameById = Object.fromEntries(machines.map((m) => [m.id, m.name]));

  // Farm users for the assignee name map + the "assign to" select (FR-7.3).
  const uData = must(await supabase.from("users").select("id, name").eq("active", true).is("deleted_at", null).order("name"), "faults:users");
  const users = (uData as { id: string; name: string }[] | null) ?? [];
  const userName = new Map(users.map((u) => [u.id, u.name]));

  // Attachments for the listed faults, with signed URLs (farm-scoped by storage RLS).
  const faultIds = faults.map((f) => f.id);
  const [requestResult, linkResult, providerResult] = await Promise.all([
    faultIds.length ? supabase.from("work_requests").select("id, created_from_fault_id")
      .in("created_from_fault_id", faultIds).is("deleted_at", null) : Promise.resolve({ data: [], error: null }),
    supabase.from("workshop_links").select("workshop_id, farm_id").eq("status", "active").is("deleted_at", null),
    supabase.from("workshops").select("id, name").is("deleted_at", null),
  ]);
  if (requestResult.error || linkResult.error || providerResult.error) throw new Error("Could not load repair options.");
  const requestByFault = new Map((requestResult.data ?? []).map((r) => [r.created_from_fault_id, r.id]));
  const providerNames = new Map((providerResult.data ?? []).map((p) => [p.id, p.name]));
  const contractors = (linkResult.data ?? []).filter((l) => providerNames.has(l.workshop_id))
    .map((l) => ({ id: l.workshop_id, farm_id: l.farm_id, name: providerNames.get(l.workshop_id)! }));
  const aData = faultIds.length
    ? must(await supabase.from("attachments").select("id, parent_id, kind, storage_path").eq("parent_type", "fault").is("deleted_at", null).in("parent_id", faultIds), "faults:attachments")
    : [];
  const attachments = (aData as Attach[] | null) ?? [];
  const signed = new Map<string, { kind: string; url: string }[]>();
  // One request per bucket, not one per file.
  const bucketOf = (a: Attach) => (a.kind === "voice" ? "fault-voice" : "fault-photos");
  const [voiceUrls, photoUrls] = await Promise.all(
    (["fault-voice", "fault-photos"] as const).map(async (bucket) => {
      const batch = await signedUrlsByPath(supabase, bucket, attachments.filter((a) => bucketOf(a) === bucket).map((a) => a.storage_path), 3600);
      // Soft, not must: one file missing from storage would otherwise take the whole list
      // down on every visit. That one is reported and left out.
      if (batch.error) soft({ data: null, error: batch.error }, "faults:media-url");
      return batch.urls;
    }),
  );
  for (const a of attachments) {
    const url = a.storage_path ? (bucketOf(a) === "fault-voice" ? voiceUrls : photoUrls).get(a.storage_path) : undefined;
    if (url) {
      const list = signed.get(a.parent_id) ?? [];
      list.push({ kind: a.kind, url });
      signed.set(a.parent_id, list);
    }
  }

  const roles = new Map(await Promise.all([...new Set([...machines.map(m => m.farm_id), ...faults.map(f => f.farm_id)])].map(async id =>
    [id, profile.role === "workshop" ? "workshop" : await effectiveFarmRole(id, profile)] as const)));
  const reportMachines = machines.filter(m => {
    const role = roles.get(m.farm_id);
    return role && (["rr_admin", "owner", "manager", "mechanic"].includes(role) || (role === "operator" && m.assigned_operator_id === profile.id));
  });
  const canReport = reportMachines.length > 0;
  const defaultMachineId = reportMachines.some((m) => m.id === sp.machine) ? sp.machine : undefined;
  // Only people who can be given a fault get the "Who has it" filter; a driver is never assigned one.
  const canTriage = [...roles.values()].some((r) => ["rr_admin", "owner", "manager", "mechanic", "workshop"].includes(r ?? ""));

  // A fault already in a job links to its job card, with the card's own status. Read
  // through the visibility view, so a card this person may not open is never linked.
  const jobIds = [...new Set(faults.map((f) => f.job_card_id).filter((v): v is string => !!v))];
  const jcData = jobIds.length
    ? must(await supabase.from("job_cards_visible").select("id, status").in("id", jobIds).is("deleted_at", null), "faults:job-cards")
    : [];
  const jobStatus = new Map(((jcData as { id: string; status: string }[] | null) ?? []).map((j) => [j.id, j.status]));

  const search = new URLSearchParams(
    Object.entries({ assigned, urgency, since }).filter((e): e is [string, string] => !!e[1]),
  ).toString();
  const filterGroups = [
    {
      paramName: "assigned",
      label: t("faults.assignedFilter", locale),
      current: assigned,
      options: [
        { value: "", label: t("filters.all", locale) },
        { value: "mine", label: t("faults.mine", locale) },
        { value: "nobody", label: t("faults.unassigned", locale) },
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
  const filtered = filterState("/faults", search, filterGroups, { pageParam: "page" });
  const pageHref = (n: number) => `/faults?${search ? `${search}&` : ""}page=${n}`;
  const SAVED: Record<string, string> = {
    resolved: "faults.savedResolved",
    acknowledged: "faults.savedAcknowledged",
    started: "faults.savedStarted",
    assigned: "faults.savedAssigned",
    reopened: "faults.savedReopened",
  };
  const savedMessage = sp.saved ? t(SAVED[sp.saved] ?? "ui.saved", locale) : undefined;

  const openFaults = faults.filter((f) => f.status !== "resolved");
  const resolvedFaults = faults.filter((f) => f.status === "resolved");
  const openCount = activeResult.count ?? openFaults.length;
  const resolvedCount = historyResult.count ?? resolvedFaults.length;
  const stoppedCount = openFaults.filter((f) => f.urgency === "stopped").length;
  const sortedAt = (f: Fault) => f.resolved_at ?? f.created_at;
  // "Sorted Today" reads wrong mid-sentence; a plain date starts with a digit and is unchanged.
  const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const lastResolved = [...resolvedFaults].sort((a, b) => sortedAt(b).localeCompare(sortedAt(a)))[0] ?? null;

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
            {t("faults.openCount", locale).replace("{n}", num(openCount))} · {t("faults.sortedCount", locale).replace("{n}", num(resolvedCount))}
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
        message={sp.report === "1" && !canReport
          ? t(machines.length === 0 && ["owner", "manager", "rr_admin"].includes(profile.role) ? "faults.reportNeedsVehicle" : "faults.reportNeedsAssignment", locale)
          : undefined}
      />

      {canTriage ? (
        <FilterBar
          path="/faults"
          search={search}
          groups={filterGroups}
          filtersLabel={t("filters.filters", locale)}
          clearLabel={t("filters.clearAll", locale)}
          rememberKey="faults"
        />
      ) : null}

      {openCount === 0 ? (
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
              lastResolved
                ? `${t("faults.nothingBrokenHint", locale)} ${t("faults.lastSorted", locale).replace("{when}", relativeDate(sortedAt(lastResolved), locale))}`
                : t("faults.nothingBrokenHint", locale)
            }
          />
        </FilteredEmpty>
      ) : null}

      {openFaults.length === 0 ? null : (
        // Two columns of cards from 1280px; still worst first, reading left to right.
        <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2 xl:items-start">
          {openFaults.map((f) => {
            const role = roles.get(f.farm_id) ?? "";
            const canJob = ["rr_admin", "owner", "manager", "mechanic", "workshop"].includes(role);
            const canResolve = ["rr_admin", "owner", "manager", "mechanic"].includes(role);
            const media = signed.get(f.id) ?? [];
            const resolved = f.status === "resolved";
            return (
              <li key={f.id} id={`fault-${f.id}`} className="scroll-mt-24">
                {/* A thick edge in the urgency's colour (7 Dec 2026): standing still is red, limping
                    the due gold, so the worst problems read from across the room before a word. */}
                <Card
                  className={cn(
                    resolved && "opacity-70",
                    !resolved && f.urgency === "stopped" && "border-l-4 border-l-status-overdue",
                    !resolved && f.urgency === "limping" && "border-l-4 border-l-accent",
                  )}
                >
                  {/* The name shares its row with the urgency badge and everything after it runs
                      the card's full width (7 Dec 2026): on a phone the badge's column squeezed
                      the description into a strip of two or three words a line. */}
                  <div className="flex items-start justify-between gap-3">
                    {/* The name opens the fault's own page: the photo large, the details, then the job card. */}
                    <Link href={`/faults/${f.id}`} className="focus-ring min-w-0 break-words rounded text-base font-bold text-ink hover:underline">{nameById[f.machine_id] ?? "-"}</Link>
                    {f.urgency && !resolved ? <UrgencyStatus value={f.urgency} locale={locale} className="shrink-0" /> : null}
                  </div>
                  <div className="min-w-0">
                    <p className="mt-0.5 text-sm text-sand-700">{f.description}</p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-sand-500">
                      <FaultStatus value={f.status} locale={locale} />
                      <span>
                        {f.reporter_name
                          ? t("faults.reportedByWhen", locale)
                              .replace("{name}", f.reporter_name)
                              .replace("{when}", relativeDate(f.created_at, locale))
                          : relativeDate(f.created_at, locale)}
                      </span>
                      {/* Who has it. A fault in a job says where the work is instead of
                          "nobody looking", which contradicted its own "In job" badge. */}
                      {f.job_card_id && jobStatus.has(f.job_card_id) ? (
                        <span className="inline-flex items-center gap-1.5">
                          {t("work.jobCard", locale)}
                          <JobStatus value={jobStatus.get(f.job_card_id)} locale={locale} />
                        </span>
                      ) : f.assigned_to ? (
                        <span>{`${t("faults.assignedTo", locale)} ${userName.get(f.assigned_to) ?? "-"}`}</span>
                      ) : !resolved && !f.job_card_id ? (
                        <span className="font-medium text-status-due">{t("faults.nobodyLooking", locale)}</span>
                      ) : null}
                    </p>
                    {f.lat != null && f.lng != null ? (
                      <a
                        href={`https://www.google.com/maps?q=${f.lat},${f.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="focus-ring mt-1 inline-flex items-center gap-1 rounded text-xs font-medium text-brand-ink"
                      >
                        {t("faults.viewLocation", locale)}
                      </a>
                    ) : null}
                  </div>

                  {media.length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-start gap-3">
                      {media.filter((m) => m.kind === "photo").map((m, i) => (
                        <a key={i} href={m.url} target="_blank" rel="noopener noreferrer" className="focus-ring rounded-xl">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={m.url}
                            alt={t("faults.viewPhoto", locale)}
                            className={`rounded-xl object-cover ring-1 ring-sand-200 ${
                              f.urgency === "stopped" ? "h-[132px] w-[132px]" : "h-24 w-24"
                            }`}
                          />
                        </a>
                      ))}
                      {media.filter((m) => m.kind === "voice").map((m, i) => (
                        <figure key={i} className="rounded-xl border border-sand-200 bg-sand-50 p-2.5">
                          <figcaption className="mb-1.5 text-xs font-medium text-sand-600">
                            {f.reporter_name
                              ? t("faults.voiceNote", locale).replace("{name}", f.reporter_name)
                              : t("faults.voiceNoteAnon", locale)}
                          </figcaption>
                          <audio controls src={m.url} className="h-10 max-w-[240px]" aria-label={t("faults.playVoiceNote", locale)} />
                        </figure>
                      ))}
                    </div>
                  ) : null}

                  {/* The plain link only where the button below is not shown (a sorted-out
                      fault, or a job card whose status this person cannot read): both at
                      once put "Open job card" on the row twice. */}
                  {f.job_card_id && (resolved || !jobStatus.has(f.job_card_id)) ? <Link href={`/jobcards/${f.job_card_id}`} className="focus-ring mt-3 inline-flex min-h-[44px] items-center rounded text-sm font-medium text-brand-ink underline">{t("jobcards.workflow.openJob", locale)}</Link> : null}
                  {!resolved ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {f.job_card_id && jobStatus.has(f.job_card_id) ? (
                        <Link href={`/jobcards/${f.job_card_id}`} className={buttonVariants({ variant: "secondary" })}>
                          {t("work.openJobCard", locale)}
                        </Link>
                      ) : null}
                      {/*
                        One green action per row, kept on the row. Everything else moved
                        behind it: acknowledge, start, assign and resolve were four more
                        `<form>`s on every row, and the assign form carried a `<Select>`
                        listing every active user on the farm, so eight open faults put
                        forty controls and eight copies of the staff list on one screen.
                        The job-card action stays visible; per-row actions use the same
                        secondary styling as the rest of the list.
                      */}
                      <Link href={`/faults/${f.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>{t("faultView.details", locale)}</Link>
                      {canJob && !f.job_card_id && !requestByFault.has(f.id) ? (
                        <NewJobCard
                          triggerVariant="secondary" triggerSize="sm"
                          actorId={profile.id}
                          machines={[{ id: f.machine_id, farm_id: f.farm_id, name: nameById[f.machine_id] ?? "-", allowExternal: ["owner", "manager", "rr_admin"].includes(roles.get(f.farm_id) ?? "") }]}
                          contractors={contractors} isContractor={profile.role === "workshop"} locale={locale} sourceFault={f}
                        />
                      ) : null}
                      {!f.job_card_id && requestByFault.has(f.id) ? <Link href={`/work/${requestByFault.get(f.id)}`} className="focus-ring rounded text-sm font-medium text-brand-ink underline">{t("jobcards.workflow.openRequest", locale)}</Link> : null}

                      {canJob || canResolve ? (
                        <ActionMenu
                          title={nameById[f.machine_id] ?? "-"}
                          label={t("common.actions", locale)}
                          closeLabel={t("ui.close", locale)}
                        >
                          {canJob && f.status === "open" ? (
                            <form action={acknowledgeFault}>
                              <input type="hidden" name="id" value={f.id} />
                              <SubmitButton look="menuItem">{t("faults.acknowledge", locale)}</SubmitButton>
                            </form>
                          ) : null}
                          {canJob && (f.status === "open" || f.status === "acknowledged") ? (
                            <form action={startFault}>
                              <input type="hidden" name="id" value={f.id} />
                              <SubmitButton look="menuItem">{t("faults.startWork", locale)}</SubmitButton>
                            </form>
                          ) : null}
                          {/* Sorted takes it off the list, so it asks first (6 Dec 2026: it was one
                              tap with no way back); a sorted one can be put back from Sorted out. */}
                          {canResolve && f.status !== "resolved" ? (
                            <DialogForm
                              triggerLook="menuItem"
                              trigger={t("faults.itsSorted", locale)}
                              title={t("faults.itsSorted", locale)}
                              description={nameById[f.machine_id] ?? undefined}
                              closeLabel={t("ui.close", locale)}
                              size="md"
                            >
                              <form action={resolveFault}>
                                <input type="hidden" name="id" value={f.id} />
                                <p className="text-sm text-sand-700">{t("faults.sortedConfirm", locale)}</p>
                                <DialogActions cancelLabel={t("common.cancel", locale)}>
                                  <SubmitButton variant="primary">{t("faults.itsSorted", locale)}</SubmitButton>
                                </DialogActions>
                              </form>
                            </DialogForm>
                          ) : null}


                          {/* The one action with a field of its own, so it gets a dialog
                              rather than a row: a `<Select>` of the whole farm inside a
                              menu row is the clutter this was meant to remove. */}
                          {canResolve && users.length > 0 ? (
                            <DialogForm
                              triggerLook="menuItem"
                              trigger={t("faults.assign", locale)}
                              title={t("faults.assignTo", locale)}
                              description={nameById[f.machine_id] ?? undefined}
                              closeLabel={t("ui.close", locale)}
                              size="md"
                            >
                              <form action={assignFault}>
                                <input type="hidden" name="id" value={f.id} />
                                <DialogFields columns={1}>
                                  <Field label={t("faults.assignTo", locale)} htmlFor={`as-${f.id}`}>
                                    <Select id={`as-${f.id}`} name="assigned_to" defaultValue={f.assigned_to ?? ""}>
                                      <option value="">{t("faults.unassigned", locale)}</option>
                                      {users.map((u) => (
                                        <option key={u.id} value={u.id}>{u.name}</option>
                                      ))}
                                    </Select>
                                  </Field>
                                </DialogFields>
                                <DialogActions cancelLabel={t("common.cancel", locale)}>
                                  <SubmitButton variant="primary">{t("faults.assign", locale)}</SubmitButton>
                                </DialogActions>
                              </form>
                            </DialogForm>
                          ) : null}
                        </ActionMenu>
                      ) : null}
                    </div>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {page > 1 || openCount > page * 50 ? (
        <nav aria-label={t("faults.pages", locale)} className="flex items-center justify-between gap-3">
          {page > 1 ? <Link className="focus-ring inline-flex min-h-[48px] items-center rounded px-3 underline" href={pageHref(page - 1)}>{t("faults.previousPage", locale)}</Link> : <span />}
          {openCount > page * 50 ? <Link className="focus-ring inline-flex min-h-[48px] items-center rounded px-3 underline" href={pageHref(page + 1)}>{t("faults.nextPage", locale)}</Link> : null}
        </nav>
      ) : null}

      {/* History to read, not work to do: collapsed under the active list. */}
      {resolvedFaults.length > 0 ? (
        <Disclosure summary={t("faults.sortedOut", locale)} meta={num(resolvedCount)}>
          <ul className="flex flex-col divide-y divide-sand-100">
            {resolvedFaults.map((f) => (
              <li key={f.id} id={`fault-${f.id}`} className="scroll-mt-24 py-3 first:pt-0">
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <Link href={`/faults/${f.id}`} className="focus-ring rounded font-semibold text-sand-900 hover:underline">{nameById[f.machine_id] ?? "-"}</Link>
                    {f.description ? <p className="mt-0.5 break-words text-sm text-sand-700">{f.description}</p> : null}
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-sand-500">
                      <FaultStatus value={f.status} locale={locale} />
                      <span>{t("faults.sortedWhen", locale).replace("{when}", lowerFirst(relativeDate(sortedAt(f), locale)))}</span>
                      {f.assigned_to ? <span>{`${t("faults.assignedTo", locale)} ${userName.get(f.assigned_to) ?? "-"}`}</span> : null}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {f.job_card_id && jobStatus.has(f.job_card_id) ? (
                      <Link
                        href={`/jobcards/${f.job_card_id}`}
                        className="focus-ring inline-flex min-h-[48px] items-center rounded px-1 text-sm font-medium text-brand-ink underline sm:min-h-[36px]"
                      >
                        {t("work.openJobCard", locale)}
                      </Link>
                    ) : null}
                    {["rr_admin", "owner", "manager", "mechanic"].includes(roles.get(f.farm_id) ?? "") ? (
                      <form action={reopenFault}>
                        <input type="hidden" name="id" value={f.id} />
                        <SubmitButton variant="ghost" size="sm">{t("faults.reopen", locale)}</SubmitButton>
                      </form>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {resolvedCount > resolvedFaults.length ? (
            <p className="mt-2 text-xs text-sand-500">{t("faults.historyLatest", locale).replace("{n}", num(resolvedFaults.length))}</p>
          ) : null}
        </Disclosure>
      ) : null}
    </PageContainer>
  );
}
