import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { requireProfile, effectiveFarmRole } from "@/lib/auth";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { createClient } from "@/lib/supabase/server";
import { soft } from "@/lib/supabase/must";
import { signedUrlsByPath } from "@/lib/signed-urls";
import { canEditJobWork, canReviewJob, canReturnJob, needsJobMeter } from "@/lib/jobcard-workflow";
import { jobStanding } from "@/lib/job-standing";
import { lastReadingLine, meterReading, num, shortDate, todayLocal } from "@/lib/format";
import { t } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { Photo } from "@/components/ui/photo";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Flash } from "@/components/ui/flash";
import { buttonVariants } from "@/components/ui/button";
import { GoToLinks } from "@/components/ui/action-bar";
import { CheckIcon, PlusIcon, DownloadIcon, SwapIcon, TrashIcon, UndoIcon } from "@/components/ui/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { JobStatus } from "@/components/ui/status";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui/field";
import { ActionMenu } from "@/components/ui/action-menu";
import { captureError } from "@/lib/observability";
import { Fact, FactList } from "@/components/ui/facts";
import { WarrantyPanel } from "@/components/jobcards/warranty-panel";
import { JobCardMedia } from "@/components/jobcard-media";
import { JobStandingCard } from "@/components/jobcards/job-standing-card";
import { JobLines, type JobLine } from "@/components/jobcards/job-lines";
import { JobFiles } from "@/components/jobcards/job-files";
import { toggleServiceLine, assignJobWorker, removeJobCard, takeJob } from "../actions";
import { LineDraftAcknowledger, LineEntry, type CataloguePart } from "../line-entry";
import { JobCardEditor, type JobDraft } from "../job-card-editor";
import { ServiceKitForm } from "../service-kit-form";
import { IntakeAcknowledgement } from "@/components/jobcards/intake-acknowledgement";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { isUuid } from "@/lib/ids";
import { TickCircle } from "@/components/ui/tick-circle";
import { addPeopleOnRecord, withCurrent } from "@/lib/people";
import { figureBox } from "@/lib/typed-number";
import { teamOf } from "@/lib/team";

type JobCard = {
  id: string; farm_id: string; machine_id: string; type: string; status: string;
  work_mode: string; workshop_id: string | null; external_provider_name: string | null; updated_at: string;
  review_note: string | null; completion_effects_recorded: boolean;
  mechanic_user_id: string | null;
  date_in: string | null; date_out: string | null; meter_reading: number | null;
  reported_problem: string | null; diagnosis: string | null; work_performed: string | null; recommendations: string | null;
  parts_total_cents: number; labour_total_cents: number; other_total_cents: number; total_cents: number;
  vat_rate_bps: number; locked: boolean; approved_at: string | null; approved_by: string | null;
  created_from_fault_id: string | null;
};

/** A part number as the store matches it: case and spaces make no different part (app.part_key). */
const partKey = (p: string | null | undefined) => (p ?? "").replace(/\s+/g, "").toLowerCase();

/** What a save says when it comes back here; anything else says "Saved". */
const SAVED: Record<string, string> = {
  taken: "jobview.takenFlash", left: "jobview.leftFlash", completed: "jobview.doneFlash",
  approved: "jobview.approvedFlash", returned: "jobview.returnedFlash",
};

/** What somebody wrote, under what it is about. */
function Written({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-2.5 first:pt-0">
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-base text-ink">{children}</p>
    </div>
  );
}

/**
 * One job card.
 *
 * One card on top says where the job is, whose it is and what can be done next. Under it stands what the job is about,
 * what was done, what it took and its papers, each only once it means something: nobody has written up the work of a job
 * that has not begun. The workflow behind it (who owns the work, who bills, versions, drafts, receipts) is in
 * `lib/jobcard-workflow.ts`, the actions and the database.
 */
export default async function JobCardDetail({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; added?: string }>;
}) {
  const profile = await requireProfile();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const locale = profile.lang;
  const supabase = await createClient();
  const { data, error } = await supabase.from("job_cards_visible").select("*").eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) throw error;
  const jc = data as JobCard | null;
  if (!jc) notFound();
  const [costsVisible, farmRole] = await Promise.all([canViewFarmCosts(supabase, jc.farm_id), effectiveFarmRole(jc.farm_id, profile)]);
  const contractor = profile.role === "workshop";
  const resourceRole = contractor ? "workshop" : farmRole;
  const canWork = canEditJobWork(jc, resourceRole, profile.workshop_id);
  const canApprove = canReviewJob(resourceRole);
  const external = jc.work_mode === "external" || !!jc.workshop_id;
  const working = jc.status === "in_progress" || jc.status === "waiting_parts";
  const finished = jc.status === "completed" || jc.status === "approved";
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const today = todayLocal();

  const [machineRes, lineRes, planRes, coverRes, attachRes, invoiceRes, catalogueRes, kitRes, workRes, providerRes, teamRes] = await Promise.all([
    supabase.from("machines").select("name, type, meter_type, current_reading, current_reading_date").eq("id", jc.machine_id).maybeSingle(),
    supabase.from("job_card_lines_visible").select("id, updated_at, kind, description, part_no, qty, unit_cost_cents, hours, rate_cents, total_cents, stock_item_id").eq("job_card_id", id).is("deleted_at", null).order("created_at"),
    supabase.from("service_plan_lines").select("id, task, status").eq("machine_id", jc.machine_id).is("deleted_at", null),
    supabase.from("job_card_service_lines").select("service_plan_line_id").eq("job_card_id", id),
    supabase.from("attachments").select("id, kind, storage_path").eq("parent_type", "job_card").eq("parent_id", id).is("deleted_at", null).order("created_at", { ascending: false }),
    costsVisible ? supabase.from("cost_entries").select("id, amount_cents, note, occurred_on").eq("source_type", "job_card").eq("source_id", id).eq("type", "invoice").is("deleted_at", null).order("occurred_on", { ascending: false }) : Promise.resolve({ data: [], error: null }),
    supabase.from("parts_catalogue_visible").select("id, part_no, description, typical_cost_cents").or(`farm_id.is.null,farm_id.eq.${jc.farm_id}`).is("deleted_at", null).order("part_no"),
    supabase.from("service_kits").select("id, name, machine_id, machine_type, service_kit_items(id)").eq("farm_id", jc.farm_id).or(`machine_id.eq.${jc.machine_id},machine_id.is.null`).is("deleted_at", null).is("service_kit_items.deleted_at", null).order("created_at"),
    supabase.from("work_requests_visible").select("id, status, invoice_amount_cents").eq("job_card_id", id).is("deleted_at", null).limit(1).maybeSingle(),
    jc.workshop_id ? supabase.from("workshops").select("name").eq("id", jc.workshop_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    teamOf(supabase, external ? null : jc.farm_id),
  ]);
  const machine = machineRes.data as { name: string; type: string; meter_type: string; current_reading: number | null; current_reading_date: string | null } | null;
  const machineName = machine?.name ?? t("jobcards.title", locale);
  const meterType = machine?.meter_type ?? "none";
  const lines = (lineRes.data as JobLine[] | null) ?? [];
  // The store, for "from the store, 3 left" and "take it from the store" (open request 47). Only a
  // farm's own job takes from its shelf; a contractor's parts are their own. A store the person may
  // not read is simply not mentioned.
  // The part numbers come from the catalogue's view (a part may be a shared one, and the table's
  // cost column is not everyone's to read), joined here as the parts page does.
  const storeRes = !external && lines.some((l) => l.kind === "part")
    ? await supabase.from("stock_items").select("id, on_hand, unit, part_catalogue_id").eq("farm_id", jc.farm_id).is("deleted_at", null)
    : { data: [], error: null };
  type StoreRow = { id: string; on_hand: number | null; unit: string | null; part_catalogue_id: string };
  const storeRows = (storeRes.data as StoreRow[] | null) ?? [];
  const storePartRes = storeRows.length > 0
    ? await supabase.from("parts_catalogue_visible").select("id, part_no").in("id", [...new Set(storeRows.map((r) => r.part_catalogue_id))])
    : { data: [], error: null };
  // A failed read only loses the store line under each part; it is reported, never hidden.
  for (const r of [storeRes, storePartRes]) if (r.error) captureError(r.error, { where: "jobcard:store" });
  const storePartNo = new Map(((storePartRes.data as { id: string; part_no: string | null }[] | null) ?? []).map((p) => [p.id, p.part_no]));
  const storeById = new Map(storeRows.map((r) => [r.id, r]));
  const storeByPart = new Map<string, StoreRow>();
  for (const r of storeRows) {
    const key = partKey(storePartNo.get(r.part_catalogue_id));
    if (key && !storeByPart.has(key)) storeByPart.set(key, r);
  }
  /** "3 left", for a part of the store's own or one the store keeps too. */
  const shelf = (line: JobLine) => {
    const row = line.stock_item_id ? storeById.get(line.stock_item_id) : storeByPart.get(partKey(line.part_no));
    return row ? t("jobview.storeLeft", locale).replace("{n}", num(Number(row.on_hand ?? 0), 2)) : null;
  };
  const planLines = (planRes.data as { id: string; task: string; status: string }[] | null) ?? [];
  const covered = new Set(((coverRes.data as { service_plan_line_id: string }[] | null) ?? []).map((c) => c.service_plan_line_id));
  const catalogue = (catalogueRes.data as CataloguePart[] | null) ?? [];
  const kits = ((kitRes.data as { id: string; name: string; machine_id: string | null; machine_type: string | null; service_kit_items: { id: string }[] | null }[] | null) ?? [])
    .filter((k) => (k.machine_id === jc.machine_id || k.machine_type === machine?.type) && (k.service_kit_items ?? []).length > 0);
  const invoices = (invoiceRes.data as { id: string; amount_cents: number; note: string | null; occurred_on: string }[] | null) ?? [];
  const workRequest = workRes.data as { id: string; status: string; invoice_amount_cents: number | null } | null;
  const supplierTotal = workRequest?.invoice_amount_cents ?? (invoices.length ? invoices.reduce((sum, invoice) => sum + invoice.amount_cents, 0) : null);
  const canReturn = canReturnJob(jc, workRequest?.status ?? null, invoices.length > 0 || (attachRes.data ?? []).some((a) => a.kind === "invoice"));
  const provider = (providerRes.data as { name: string } | null)?.name ?? jc.external_provider_name;
  // Signed in one request; a file that will not sign is left out.
  const attachmentRows = ((attachRes.data as { id: string; kind: string; storage_path: string | null }[] | null) ?? [])
    .filter((a) => costsVisible || a.kind === "photo");
  const attachmentUrls = (await signedUrlsByPath(supabase, "jobcard-photos", attachmentRows.map((a) => a.storage_path), 3600)).urls;
  const attachments = attachmentRows.map((a) => ({ id: a.id, kind: a.kind, url: (a.storage_path && attachmentUrls.get(a.storage_path)) || null }));
  // The fault this card was opened from: its photo and voice note, so the mechanic hears
  // the driver where the work is done rather than only on the faults list. Soft: a missing
  // file or an unread list leaves this out, never the job card itself.
  const faultMediaRes = jc.created_from_fault_id
    ? await supabase.from("attachments").select("id, kind, storage_path")
        .eq("parent_type", "fault").eq("parent_id", jc.created_from_fault_id)
        .in("kind", ["photo", "voice"]).is("deleted_at", null).order("created_at")
    : { data: [], error: null };
  const faultMediaRows = (soft(faultMediaRes, "jobcards:fault-media") as { id: string; kind: string; storage_path: string | null }[] | null) ?? [];
  const faultBucket = (a: { kind: string }) => (a.kind === "voice" ? "fault-voice" : "fault-photos");
  const [faultVoiceUrls, faultPhotoUrls] = await Promise.all(
    (["fault-voice", "fault-photos"] as const).map(async (bucket) => {
      const batch = await signedUrlsByPath(supabase, bucket, faultMediaRows.filter((a) => faultBucket(a) === bucket).map((a) => a.storage_path), 3600);
      if (batch.error) soft({ data: null, error: batch.error }, "jobcards:fault-media-url");
      return batch.urls;
    }),
  );
  const faultMedia = faultMediaRows.flatMap((a) => {
    const url = a.storage_path ? (faultBucket(a) === "fault-voice" ? faultVoiceUrls : faultPhotoUrls).get(a.storage_path) : undefined;
    return url ? [{ id: a.id, kind: a.kind, url }] : [];
  });
  const loadError = [machineRes, lineRes, planRes, coverRes, attachRes, invoiceRes, catalogueRes, kitRes, workRes, providerRes, teamRes].find((result) => result.error)?.error;
  const team = teamRes.data.filter((person) => person.role !== "operator");
  const people = await addPeopleOnRecord(supabase, new Map((teamRes.data ?? []).map((person) => [person.id, person.name])), [external ? null : jc.mechanic_user_id, jc.approved_by]);

  // Whose job it is: a person of the farm's own, or the company that does it.
  const assignedContractor = contractor && !!jc.workshop_id && profile.workshop_id === jc.workshop_id;
  const mine = external ? assignedContractor : jc.mechanic_user_id === profile.id;
  const name = external
    ? provider ?? t("jobview.new.outside", locale)
    : jc.mechanic_user_id ? people.get(jc.mechanic_user_id) ?? t("jobview.ours", locale) : null;
  const sentence = jobStanding({
    status: jc.status, mine, name, canApprove, approvedOn: jc.approved_at, approvedBy: jc.approved_by ? people.get(jc.approved_by) ?? null : null,
  }, locale);

  const canInvoice = external && costsVisible && finished && (canApprove || assignedContractor);
  const canRecordAmount = canInvoice && !workRequest && (assignedContractor || !jc.workshop_id);
  const canEditWork = canWork && working;
  const service = jc.type === "scheduled_service";
  /** While the job is worked on, every task that can be ticked; else the ones it is for, or did. */
  const taskLines = service ? planLines.filter((line) => canEditWork || covered.has(line.id)) : [];
  const noTaskTicked = service && planLines.length > 0 && !planLines.some((line) => covered.has(line.id));
  const mayRemove = canWork && !workRequest && invoices.length === 0 && (farmRole !== "mechanic" || (!working && lines.length === 0));

  const initial: JobDraft = {
    date_in: jc.date_in ?? "", date_out: jc.date_out ?? "", meter_reading: figureBox(jc.meter_reading),
    reported_problem: jc.reported_problem ?? "", diagnosis: jc.diagnosis ?? "", work_performed: jc.work_performed ?? "", recommendations: jc.recommendations ?? "",
  };
  const editor = (section: "intake" | "work" | "done") => (
    <JobCardEditor
      id={id} actorId={profile.id} updatedAt={jc.updated_at} section={section} started={working} today={today} initial={initial} locale={locale}
      meterType={meterType} meterRequired={needsJobMeter(jc.type, meterType)}
      lastReading={machine ? lastReadingLine(machine.current_reading, meterType, machine.current_reading_date, locale) : null}
      note={section === "done" && noTaskTicked ? t("jobview.noTaskTicked", locale) : undefined}
    />
  );
  /** Opens one part of the card to write in; the button, the pop-up and what is saved carry one name. */
  const write = (section: "intake" | "work", title: string, trigger = title) => (
    <DialogForm trigger={trigger} title={title} description={machineName} triggerVariant="secondary" triggerSize="sm" closeLabel={closeLabel} size="md">
      {editor(section)}
    </DialogForm>
  );
  const give = (look: "button" | "menuItem") => (
    <DialogForm
      trigger={t(jc.mechanic_user_id ? "jobview.giveOther" : "jobview.give", locale)} triggerLook={look} triggerVariant="secondary"
      triggerIcon={look === "menuItem" ? <SwapIcon /> : undefined} title={t("jobview.giveTitle", locale)} description={machineName} closeLabel={closeLabel} size="md"
    >
      <form action={assignJobWorker}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="updated_at" value={jc.updated_at} />
        <Field label={t("jobview.giveTitle", locale)} htmlFor="job-assignee">
          <Select id="job-assignee" name="mechanic_user_id" defaultValue={jc.mechanic_user_id ?? ""}>
            <option value="">{t("jobview.nobodyYet", locale)}</option>
            {withCurrent(team, jc.mechanic_user_id, people).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </Select>
        </Field>
        <DialogActions cancelLabel={cancelLabel}><SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton></DialogActions>
      </form>
    </DialogForm>
  );
  const ownWork = canWork && !external;
  const menuRows = [
    ownWork && canApprove && jc.mechanic_user_id ? <div key="give">{give("menuItem")}</div> : null,
    ownWork && mine ? (
      <form key="leave" action={takeJob}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="on" value="0" />
        <SubmitButton look="menuItem" leftIcon={<UndoIcon />}>{t("jobview.leave", locale)}</SubmitButton>
      </form>
    ) : null,
    mayRemove ? (
      <ConfirmDialog
        key="remove" action={removeJobCard} triggerLook="menuItem" triggerIcon={<TrashIcon />} triggerLabel={t("jobview.remove", locale)}
        title={t("jobview.removeTitle", locale)} intro={t("jobview.removeIntro", locale)}
        consequences={[
          ...(lines.length > 0 ? [t("jobview.removeCost", locale)] : []),
          ...(lines.some((line) => line.stock_item_id) ? [t("jobview.removeShelf", locale)] : []),
          ...(jc.created_from_fault_id ? [t("jobview.removeProblem", locale)] : []),
        ]}
        confirmLabel={t("jobview.removeYes", locale)} cancelLabel={t("confirm.keepIt", locale)} closeLabel={closeLabel}
      >
        <input type="hidden" name="id" value={id} />
      </ConfirmDialog>
    ) : null,
  ].filter(Boolean);

  const about = jc.reported_problem?.trim();
  const repair = jc.type === "repair" || !!jc.created_from_fault_id;
  const aboutTitle = t(repair ? "jobview.section.wrong" : "jobview.section.job", locale);
  const hasWorkText = !!(jc.diagnosis?.trim() || jc.work_performed?.trim() || jc.recommendations?.trim());
  const booked = jc.date_in != null && jc.date_in > today;
  const workFacts = [
    { label: "jobcards.cameIn", value: finished && jc.date_in ? shortDate(jc.date_in, locale) : null },
    { label: "jobcards.wentOut", value: jc.date_out ? shortDate(jc.date_out, locale) : null },
    { label: "jobcards.meterReading", value: jc.meter_reading != null && meterType !== "none" ? meterReading(jc.meter_reading, meterType, locale) : null },
  ].filter((fact) => fact.value);
  const canAddFile = (canWork && working) || canInvoice;
  const addFile = t(canInvoice ? "jobview.addInvoice" : external ? "jobview.addPhotoQuote" : "jobview.addPhoto", locale);

  return (
    <PageContainer>
      <LineDraftAcknowledger actorId={profile.id} jobCardId={id} />
      <IntakeAcknowledgement actorId={profile.id} />
      <PageHeader
        back={{ href: "/jobcards", label: t("jobcards.back", locale) }}
        title={machineName}
        meta={[
          t(`jobType.${jc.type}`, locale),
          finished ? name : null,
          jc.date_in ? t(booked ? "jobview.bookedFor" : "jobview.cameInOn", locale).replace("{date}", shortDate(jc.date_in, locale)) : null,
        ].filter(Boolean).join(" · ")}
        badge={jc.status === "waiting_parts" ? <JobStatus value={jc.status} locale={locale} /> : undefined}
        menu={
          // The PDF in sight beside More (7 Dec 2026): as "Print" inside the menu, nobody found it.
          <div className="flex items-center gap-2">
            <DownloadLink href={`/jobcards/${id}/pdf`} className={buttonVariants({ variant: "secondary", size: "md", className: "gap-1.5" })} labels={downloadLabels(locale)}>
              <DownloadIcon className="text-base" />
              {t("jobcards.pdf", locale)}
            </DownloadLink>
            {menuRows.length > 0 ? <ActionMenu title={machineName} label={t("nav.more", locale)} closeLabel={closeLabel}>{menuRows}</ActionMenu> : null}
          </div>
        }
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="error" message={loadError ? t("jobcards.workflow.loadError", locale) : undefined} />
      <Flash tone="success" message={sp.saved ? t(SAVED[sp.saved] ?? "ui.saved", locale) : undefined} />

      <JobStandingCard
        job={jc} sentence={sentence} name={machineName} locale={locale}
        canWork={canWork} canApprove={canApprove} canReturn={canReturn}
        canTake={ownWork && !canApprove && !jc.mechanic_user_id}
        give={ownWork && canApprove && !jc.mechanic_user_id ? give("button") : undefined}
        finish={(variant) => (
          <DialogForm trigger={t("jobcards.jobDone", locale)} triggerVariant={variant} title={t("jobview.finishTitle", locale)} description={machineName} closeLabel={closeLabel} size="md">
            {editor("done")}
          </DialogForm>
        )}
        requestHref={workRequest ? `/work/${workRequest.id}` : undefined}
      />

      {/* A service is its tasks, so they come first. */}
      {taskLines.length > 0 ? (
        <Card id="tasks" className="scroll-mt-24">
          <CardHeader>
            <CardTitle>{t("jobview.section.tasks", locale)}</CardTitle>
            {canEditWork ? <p className="mt-1 text-sm text-ink-muted">{t("jobview.tasksHint", locale)}</p> : null}
          </CardHeader>
          <ul className="flex flex-col">
            {taskLines.map((line) => (
              <li key={line.id}>
                {canEditWork ? (
                  <form action={toggleServiceLine}>
                    <input type="hidden" name="job_card_id" value={id} />
                    <input type="hidden" name="farm_id" value={jc.farm_id} />
                    <input type="hidden" name="service_plan_line_id" value={line.id} />
                    <input type="hidden" name="on" value={covered.has(line.id) ? "0" : "1"} />
                    <SubmitButton look="plain" spinner={false} pendingText={<><TickCircle on={!covered.has(line.id)} /><span>{line.task}</span></>} aria-pressed={covered.has(line.id)}
                      className="group/tick focus-ring -mx-2 flex min-h-[48px] w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 text-left text-sm text-sand-900 hover:bg-sand-50 sm:min-h-[44px]">
                      <TickCircle on={covered.has(line.id)} />
                      <span>{line.task}</span>
                    </SubmitButton>
                  </form>
                ) : (
                  <p className="flex min-h-[44px] items-center gap-3 text-sm text-sand-900">
                    {finished ? <CheckIcon className="text-lg text-status-ok" /> : <TickCircle on={false} />} {line.task}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* What it is about, in the words of whoever reported it, with their photo and voice note in sight (16 Dec 2026:
          the founder opened a card and saw no photo). */}
      {about || repair || faultMedia.length > 0 || (canWork && !service) ? (
        <Card>
          <CardHeader action={canWork && about ? write("intake", aboutTitle, t("common.edit", locale)) : undefined}><CardTitle>{aboutTitle}</CardTitle></CardHeader>
          <div className="flex flex-col gap-3">
            {about ? <p className="whitespace-pre-wrap break-words text-base text-ink">{about}</p> : <p className="text-sm text-ink-muted">{t("jobview.notYet", locale)}</p>}
            {faultMedia.length > 0 ? (
              <div className="flex flex-wrap items-start gap-2">
                {faultMedia.map((m) => m.kind === "voice" ? (
                  <audio key={m.id} controls preload="none" src={m.url} className="h-10 min-w-0 max-w-[260px]" aria-label={t("faults.playVoiceNote", locale)} />
                ) : (
                  <a key={m.id} href={m.url} target="_blank" rel="noreferrer" className="focus-ring block overflow-hidden rounded-xl ring-1 ring-sand-200">
                    <Photo src={m.url} alt={t("jobcards.attachment", locale)} size="card" className="h-40 w-52 sm:h-44 sm:w-60" />
                  </a>
                ))}
              </div>
            ) : null}
            {(canWork && !about) || jc.created_from_fault_id ? (
              <div className="flex flex-wrap gap-2">
                {canWork && !about ? write("intake", aboutTitle, t(repair ? "jobview.writeWrong" : "common.edit", locale)) : null}
                {jc.created_from_fault_id ? <Link href={`/faults/${jc.created_from_fault_id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("faultView.seeFault", locale)}</Link> : null}
              </div>
            ) : null}
          </div>
        </Card>
      ) : null}

      {working || finished || hasWorkText ? (
        <Card>
          <CardHeader action={canEditWork && hasWorkText ? write("work", t("jobview.writeUp", locale), t("common.edit", locale)) : undefined}><CardTitle>{t("jobview.section.work", locale)}</CardTitle></CardHeader>
          {hasWorkText ? (
            <div className="divide-y divide-edge-soft">
              {jc.diagnosis?.trim() ? <Written label={t("jobview.found", locale)}>{jc.diagnosis}</Written> : null}
              {jc.work_performed?.trim() ? <Written label={t("jobview.did", locale)}>{jc.work_performed}</Written> : null}
              {jc.recommendations?.trim() ? <Written label={t("jobview.watch", locale)}>{jc.recommendations}</Written> : null}
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-ink-muted">{t("jobview.notYet", locale)}</p>
              {canEditWork ? write("work", t("jobview.writeUp", locale)) : null}
            </div>
          )}
          {workFacts.length > 0 ? (
            <FactList className="mt-2 border-t border-edge-soft pt-1">
              {workFacts.map((fact) => <Fact key={fact.label} label={t(fact.label, locale)} value={fact.value} />)}
            </FactList>
          ) : null}
        </Card>
      ) : null}

      {working || finished || lines.length > 0 ? (
        <JobLines
          data-span="half" jobId={id} lines={lines} shelf={shelf} costsVisible={costsVisible} locale={locale}
          totals={{ parts: jc.parts_total_cents, labour: jc.labour_total_cents, other: jc.other_total_cents, all: jc.total_cents }}
          sumLabel={t(assignedContractor ? "jobcards.thisJobSoFar" : external ? "jobview.estimate" : "jobview.cost", locale)}
          invoiced={external ? supplierTotal : null}
          edit={canEditWork ? (line) => (
            <LineEntry actorId={profile.id} jobCardId={id} farmId={jc.farm_id} vatRateBps={jc.vat_rate_bps} locale={locale} catalogue={catalogue} costsVisible={costsVisible} line={line} />
          ) : undefined}
          add={canEditWork ? (
            <DialogForm
              defaultOpen={sp.added === "1"} trigger={t("jobview.add", locale)} triggerIcon={<PlusIcon />} title={t("jobcards.workflow.addLine", locale)}
              description={machineName} triggerVariant="secondary" triggerSize="sm" closeLabel={closeLabel} size="md"
            >
              <LineEntry actorId={profile.id} jobCardId={id} farmId={jc.farm_id} vatRateBps={jc.vat_rate_bps} locale={locale} catalogue={catalogue} costsVisible={costsVisible} />
            </DialogForm>
          ) : undefined}
          kit={canEditWork && costsVisible && kits.length > 0 ? (
            <DialogForm trigger={t("jobview.useKit", locale)} title={t("jobview.useKit", locale)} description={machineName} triggerVariant="secondary" triggerSize="sm" closeLabel={closeLabel} size="md">
              <ServiceKitForm jobId={id} farmId={jc.farm_id} actorId={profile.id} kits={kits} locale={locale} />
            </DialogForm>
          ) : undefined}
        />
      ) : null}

      <JobFiles
        data-span="half" files={attachments} invoices={invoices} locale={locale}
        add={canAddFile ? (
          <DialogForm trigger={t("jobview.add", locale)} triggerLabel={addFile} triggerIcon={<PlusIcon />} title={addFile} description={machineName} triggerVariant="secondary" triggerSize="sm" closeLabel={closeLabel} size="md">
            <JobCardMedia actorId={profile.id} jobCardId={id} farmId={jc.farm_id} locale={locale} allowedKinds={canInvoice ? ["invoice"] : external ? ["photo", "quote"] : ["photo"]} canRecordAmount={canRecordAmount} />
          </DialogForm>
        ) : undefined}
      />
      <WarrantyPanel data-span="half" jobCardId={id} machineId={jc.machine_id} locale={locale} canManage={canApprove} />
      {/* The next place this work usually needs (12 Dec 2026, "smart buttons"). */}
      <GoToLinks label={t("goTo.label", locale)} links={[
        { href: `/machines/${jc.machine_id}${contractor ? "" : "?tab=servicing"}`, label: t(contractor ? "jobcards.openMachine" : "goTo.thisVehicle", locale) },
        ...(!contractor && farmRole !== "operator" ? [{ href: "/parts?view=shelf", label: t("goTo.partsShelf", locale) }] : []),
        ...(contractor ? [] : [{ href: "/faults", label: t("nav.faults", locale) }]),
      ]} />
    </PageContainer>
  );
}
