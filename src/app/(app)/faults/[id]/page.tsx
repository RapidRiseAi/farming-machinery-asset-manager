import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile, effectiveFarmRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, soft } from "@/lib/supabase/must";
import { signedUrlsByPath } from "@/lib/signed-urls";
import { t } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { relativeDate, shortDate, whenText } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Flash } from "@/components/ui/flash";
import { Photo } from "@/components/ui/photo";
import { Fact, FactList } from "@/components/ui/facts";
import { GoToLinks } from "@/components/ui/action-bar";
import { buttonVariants } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/action-menu";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { UrgencyStatus, FaultStatus, JobStatus } from "@/components/ui/status";
import { NewJobCard } from "@/app/(app)/jobcards/new-job-card";
import { AddFaultPhoto } from "@/components/faults/add-fault-photo";
import { resolveFault, reopenFault, acknowledgeFault, startFault, assignFault } from "../actions";

const SAVED: Record<string, string> = {
  resolved: "faults.savedResolved",
  acknowledged: "faults.savedAcknowledged",
  started: "faults.savedStarted",
  assigned: "faults.savedAssigned",
  reopened: "faults.savedReopened",
};

type Fault = {
  id: string; machine_id: string; farm_id: string; description: string | null;
  category: string | null; urgency: string | null; status: string;
  created_at: string; reporter_name: string | null; job_card_id: string | null;
  assigned_to: string | null; lat: number | null; lng: number | null;
  resolved_at: string | null; checklist_instance_id: string | null;
};

/**
 * One fault, read in full before anyone opens a job card for it (founder, 16 Dec 2026: "we
 * want to be able to see the details before opening a job card").
 *
 * The photo comes first and large: it is usually the fastest way to judge how bad it is. Then
 * what is wrong in the reporter's words, who reported it and when, and the one next step: open a
 * job card, or go to the one already open. Everything else (seen, started, assign, sorted) sits
 * in More, as on the list. Alerts, the dashboard and WhatsApp link here.
 */
export default async function FaultDetail({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const profile = await requireProfile();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const locale = profile.lang;
  const supabase = await createClient();

  const { data, error } = await supabase.from("faults")
    .select("id, machine_id, farm_id, description, category, urgency, status, created_at, reporter_name, job_card_id, assigned_to, lat, lng, resolved_at, checklist_instance_id")
    .eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) throw error;
  const fault = data as Fault | null;
  if (!fault) notFound();

  const role = profile.role === "workshop" ? "workshop" : await effectiveFarmRole(fault.farm_id, profile);
  const canJob = ["rr_admin", "owner", "manager", "mechanic", "workshop"].includes(role ?? "");
  const canResolve = ["rr_admin", "owner", "manager", "mechanic"].includes(role ?? "");
  const resolved = fault.status === "resolved";

  const [machineRes, mediaRes, jobRes, requestRes, usersRes, linkRes, providerRes] = await Promise.all([
    supabase.from("machines").select("id, name").eq("id", fault.machine_id).maybeSingle(),
    supabase.from("attachments").select("id, kind, storage_path").eq("parent_type", "fault").eq("parent_id", id)
      .in("kind", ["photo", "voice"]).is("deleted_at", null).order("created_at").limit(24),
    fault.job_card_id
      ? supabase.from("job_cards_visible").select("id, status").eq("id", fault.job_card_id).is("deleted_at", null).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase.from("work_requests").select("id").eq("created_from_fault_id", id).is("deleted_at", null).limit(1).maybeSingle(),
    canResolve ? supabase.from("users").select("id, name").eq("active", true).is("deleted_at", null).order("name") : Promise.resolve({ data: [], error: null }),
    canJob ? supabase.from("workshop_links").select("workshop_id, farm_id").eq("status", "active").eq("farm_id", fault.farm_id).is("deleted_at", null) : Promise.resolve({ data: [], error: null }),
    canJob ? supabase.from("workshops").select("id, name").is("deleted_at", null) : Promise.resolve({ data: [], error: null }),
  ]);
  const machineName = (must(machineRes, "fault:machine") as { name: string } | null)?.name ?? "-";
  // Soft: a fault without its photo is still worth reading; a failed read is reported.
  const mediaRows = (soft(mediaRes, "fault:media") as { id: string; kind: string; storage_path: string | null }[] | null) ?? [];
  const job = soft(jobRes, "fault:job-card") as { id: string; status: string } | null;
  const requestId = (soft(requestRes, "fault:work-request") as { id: string } | null)?.id ?? null;
  const users = (soft(usersRes, "fault:users") as { id: string; name: string }[] | null) ?? [];
  const providers = new Map(((soft(providerRes, "fault:workshops") as { id: string; name: string }[] | null) ?? []).map((p) => [p.id, p.name]));
  const contractors = ((soft(linkRes, "fault:links") as { workshop_id: string; farm_id: string }[] | null) ?? [])
    .filter((l) => providers.has(l.workshop_id))
    .map((l) => ({ id: l.workshop_id, farm_id: l.farm_id, name: providers.get(l.workshop_id)! }));
  const assignee = fault.assigned_to ? users.find((u) => u.id === fault.assigned_to)?.name ?? null : null;

  const bucketOf = (kind: string) => (kind === "voice" ? "fault-voice" : "fault-photos");
  const [voiceUrls, photoUrls] = await Promise.all((["fault-voice", "fault-photos"] as const).map(async (bucket) => {
    const batch = await signedUrlsByPath(supabase, bucket, mediaRows.filter((a) => bucketOf(a.kind) === bucket).map((a) => a.storage_path), 3600);
    if (batch.error) soft({ data: null, error: batch.error }, "fault:media-url");
    return batch.urls;
  }));
  const photos = mediaRows.filter((a) => a.kind === "photo" && a.storage_path && photoUrls.has(a.storage_path))
    .map((a) => ({ id: a.id, url: photoUrls.get(a.storage_path!)! }));
  const voices = mediaRows.filter((a) => a.kind === "voice" && a.storage_path && voiceUrls.has(a.storage_path))
    .map((a) => ({ id: a.id, url: voiceUrls.get(a.storage_path!)! }));
  const missingMedia = mediaRows.length - photos.length - voices.length;

  const reported = fault.reporter_name
    ? t("faults.reportedByWhen", locale).replace("{name}", fault.reporter_name).replace("{when}", whenText(fault.created_at, locale))
    : relativeDate(fault.created_at, locale);
  const closeLabel = t("ui.close", locale);

  const next = resolved
    ? null
    : job
      ? <Link href={`/jobcards/${job.id}`} className={buttonVariants({ variant: "primary" })}>{t("work.openJobCard", locale)}</Link>
      : requestId
        ? <Link href={`/work/${requestId}`} className={buttonVariants({ variant: "primary" })}>{t("jobcards.workflow.openRequest", locale)}</Link>
        : canJob
          ? (
            <NewJobCard
              triggerVariant="primary"
              actorId={profile.id}
              machines={[{ id: fault.machine_id, farm_id: fault.farm_id, name: machineName, allowExternal: ["owner", "manager", "rr_admin"].includes(role ?? "") }]}
              contractors={contractors} isContractor={profile.role === "workshop"} locale={locale} sourceFault={fault}
            />
          )
          : null;

  const menu = canJob || canResolve ? (
    <ActionMenu title={machineName} label={t("common.actions", locale)} closeLabel={closeLabel}>
      {canJob && fault.status === "open" ? (
        <form action={acknowledgeFault}>
          <input type="hidden" name="id" value={fault.id} />
          <input type="hidden" name="from" value="detail" />
          <SubmitButton look="menuItem">{t("faults.acknowledge", locale)}</SubmitButton>
        </form>
      ) : null}
      {canJob && (fault.status === "open" || fault.status === "acknowledged") ? (
        <form action={startFault}>
          <input type="hidden" name="id" value={fault.id} />
          <input type="hidden" name="from" value="detail" />
          <SubmitButton look="menuItem">{t("faults.startWork", locale)}</SubmitButton>
        </form>
      ) : null}
      {canResolve && users.length > 0 && !resolved ? (
        <DialogForm triggerLook="menuItem" trigger={t("faults.assign", locale)} title={t("faults.assignTo", locale)} description={machineName} closeLabel={closeLabel} size="md">
          <form action={assignFault}>
            <input type="hidden" name="id" value={fault.id} />
            <input type="hidden" name="from" value="detail" />
            <DialogFields columns={1}>
              <Field label={t("faults.assignTo", locale)} htmlFor="fault-assignee">
                <Select id="fault-assignee" name="assigned_to" defaultValue={fault.assigned_to ?? ""}>
                  <option value="">{t("faults.unassigned", locale)}</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </Select>
              </Field>
            </DialogFields>
            <DialogActions cancelLabel={t("common.cancel", locale)}>
              <SubmitButton variant="primary">{t("faults.assign", locale)}</SubmitButton>
            </DialogActions>
          </form>
        </DialogForm>
      ) : null}
      {canResolve && !resolved ? (
        <DialogForm triggerLook="menuItem" trigger={t("faults.itsSorted", locale)} title={t("faults.itsSorted", locale)} description={machineName} closeLabel={closeLabel} size="md">
          <form action={resolveFault}>
            <input type="hidden" name="id" value={fault.id} />
            <input type="hidden" name="from" value="detail" />
            <p className="text-sm text-sand-700">{t("faults.sortedConfirm", locale)}</p>
            <DialogActions cancelLabel={t("common.cancel", locale)}>
              <SubmitButton variant="primary">{t("faults.itsSorted", locale)}</SubmitButton>
            </DialogActions>
          </form>
        </DialogForm>
      ) : null}
      {canResolve && resolved ? (
        <form action={reopenFault}>
          <input type="hidden" name="id" value={fault.id} />
          <input type="hidden" name="from" value="detail" />
          <SubmitButton look="menuItem">{t("faults.reopen", locale)}</SubmitButton>
        </form>
      ) : null}
    </ActionMenu>
  ) : null;

  return (
    <PageContainer>
      <PageHeader
        back={{ href: "/faults", label: t("faultView.back", locale) }}
        title={machineName}
        meta={reported}
        badge={!resolved && fault.urgency ? <UrgencyStatus value={fault.urgency} locale={locale} /> : <FaultStatus value={fault.status} locale={locale} />}
        menu={menu}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t(SAVED[sp.saved] ?? "ui.saved", locale) : undefined} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        {/* What it looks like: the photo first and large. */}
        <Card className="flex flex-col gap-3">
          <CardHeader><CardTitle>{t("faultView.photos", locale)}</CardTitle></CardHeader>
          {photos.length > 0 ? (
            <div className={photos.length === 1 ? "grid grid-cols-1" : "grid grid-cols-2 gap-2"}>
              {photos.map((p, i) => (
                <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer" className="focus-ring block overflow-hidden rounded-xl ring-1 ring-sand-200">
                  <Photo src={p.url} alt={t("faultView.photoAlt", locale).replace("{machine}", machineName)} size="detail" priority={i === 0} className="aspect-[4/3] w-full" />
                </a>
              ))}
            </div>
          ) : (
            <p className="text-sm text-sand-500">{missingMedia > 0 ? t("faultView.photoUnavailable", locale) : t("faultView.noPhoto", locale)}</p>
          )}
          {/* A photo can follow the report (one the phone could not send, or a better one). */}
          {!resolved && profile.role !== "workshop" ? (
            <DialogForm
              trigger={t("faultView.addPhoto", locale)}
              triggerVariant="secondary"
              triggerSize="sm"
              title={t("faultView.addPhoto", locale)}
              description={t("faultView.addPhotoHint", locale)}
              closeLabel={t("ui.close", locale)}
              size="md"
            >
              <AddFaultPhoto locale={locale} faultId={fault.id} farmId={fault.farm_id} />
            </DialogForm>
          ) : null}
          {voices.map((v) => (
            <figure key={v.id} className="rounded-xl border border-sand-200 bg-sand-50 p-2.5">
              <figcaption className="mb-1.5 text-xs font-medium text-sand-600">
                {fault.reporter_name ? t("faults.voiceNote", locale).replace("{name}", fault.reporter_name) : t("faults.voiceNoteAnon", locale)}
              </figcaption>
              <audio controls preload="none" src={v.url} className="h-10 w-full max-w-[360px]" aria-label={t("faults.playVoiceNote", locale)} />
            </figure>
          ))}
        </Card>

        {/* What is wrong, and the next step. */}
        <Card className="flex flex-col gap-3">
          <CardHeader><CardTitle>{t("faultView.whatsWrong", locale)}</CardTitle></CardHeader>
          <p className="whitespace-pre-wrap break-words text-base text-sand-900">
            {fault.description?.trim() || <span className="text-sand-500">{t("faultView.noDescription", locale)}</span>}
          </p>
          <FactList>
            <Fact label={t("faultView.status", locale)} value={<FaultStatus value={fault.status} locale={locale} />} />
            <Fact label={t("faultView.reported", locale)} value={`${fault.reporter_name ? `${fault.reporter_name}, ` : ""}${shortDate(fault.created_at, locale)}`} />
            {fault.urgency ? <Fact label={t("faultView.urgency", locale)} value={t(`urgency.${fault.urgency}`, locale)} /> : null}
            {!job ? <Fact label={t("faults.assignTo", locale)} value={assignee ?? t("faults.unassigned", locale)} muted={!assignee} /> : null}
            {job ? <Fact label={t("work.jobCard", locale)} value={<JobStatus value={job.status} locale={locale} />} /> : null}
            {resolved && fault.resolved_at ? <Fact label={t("faultView.sorted", locale)} value={shortDate(fault.resolved_at, locale)} /> : null}
            {fault.checklist_instance_id ? <Fact label={t("faultView.source", locale)} value={t("faultView.fromChecklist", locale)} /> : null}
          </FactList>
          {fault.lat != null && fault.lng != null ? (
            <a href={`https://www.google.com/maps?q=${fault.lat},${fault.lng}`} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "secondary", size: "sm" })}>
              {t("faults.viewLocation", locale)}
            </a>
          ) : null}
          {next ? (
            <div className="flex flex-col gap-2 border-t border-sand-100 pt-3">
              {!job && !requestId && canJob ? <p className="text-sm text-sand-600">{t("faultView.nextHint", locale)}</p> : null}
              <div className="flex flex-wrap items-center gap-2">{next}</div>
            </div>
          ) : null}
        </Card>
      </div>
      {profile.role !== "workshop" ? (
        <GoToLinks label={t("goTo.label", locale)} links={[
          ...(fault.checklist_instance_id ? [{ href: `/machines/${fault.machine_id}/checklists/${fault.checklist_instance_id}`, label: t("faultView.openChecklist", locale) }] : []),
          { href: `/machines/${fault.machine_id}`, label: t("faultView.vehicle", locale) },
          { href: "/faults", label: t("faultView.allFaults", locale) },
        ]} />
      ) : null}
    </PageContainer>
  );
}
