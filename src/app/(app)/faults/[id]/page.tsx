import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile, effectiveFarmRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, soft } from "@/lib/supabase/must";
import { signedUrlsByPath } from "@/lib/signed-urls";
import { t } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { whenText } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { fill } from "@/lib/fill";
import { chipOf, faultActions, faultStanding } from "@/lib/fault-standing";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Flash } from "@/components/ui/flash";
import { Photo } from "@/components/ui/photo";
import { GoToLinks } from "@/components/ui/action-bar";
import { NextSteps } from "@/components/ui/next-steps";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { CameraIcon, PinIcon } from "@/components/ui/icons";
import { UrgencyStatus } from "@/components/ui/status";
import { FaultMenu, FaultSorted } from "@/components/faults/fault-actions";
import { UploadDialog } from "@/components/upload/upload-dialog";
import { NewJobCard } from "@/app/(app)/jobcards/new-job-card";
import { reopenFault } from "../actions";
import { addPeopleOnRecord } from "@/lib/people";
import { teamOf } from "@/lib/team";

const SAVED: Record<string, string> = {
  resolved: "faults.savedResolved",
  acknowledged: "faults.savedAcknowledged",
  started: "faults.savedStarted",
  assigned: "faults.savedAssigned",
  reopened: "faults.savedReopened",
};

type Fault = {
  id: string; machine_id: string; farm_id: string; description: string | null;
  urgency: string | null; status: string;
  created_at: string; reporter_name: string | null; job_card_id: string | null;
  assigned_to: string | null; lat: number | null; lng: number | null;
  resolved_at: string | null; checklist_instance_id: string | null;
};

/**
 * One fault, read in full before anyone opens a job card for it (founder, 16 Dec 2026: "we
 * want to be able to see the details before opening a job card").
 *
 * What is wrong comes first, in the reporter's words, with the one next step under it: start a job card, or go to the one
 * already open. How bad it is and where it stands are the two chips under the name, once (31 Dec 2026). Then the photos,
 * large, and the voice note. Everything else (who looks at it, seen, started) is in the menu, as on the list. Alerts, the
 * dashboard and WhatsApp link here.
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
    .select("id, machine_id, farm_id, description, urgency, status, created_at, reporter_name, job_card_id, assigned_to, lat, lng, resolved_at, checklist_instance_id")
    .eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) throw error;
  const fault = data as Fault | null;
  if (!fault) notFound();

  const isContractor = profile.role === "workshop";
  const role = isContractor ? "workshop" : await effectiveFarmRole(fault.farm_id, profile);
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
    supabase.from("work_requests").select("id, status, workshop_id").eq("created_from_fault_id", id).is("deleted_at", null).limit(1).maybeSingle(),
    canResolve ? teamOf(supabase, fault.farm_id) : Promise.resolve({ data: [], error: null }),
    canJob ? supabase.from("workshop_links").select("workshop_id, farm_id").eq("status", "active").eq("farm_id", fault.farm_id).is("deleted_at", null) : Promise.resolve({ data: [], error: null }),
    canJob ? supabase.from("workshops").select("id, name").is("deleted_at", null) : Promise.resolve({ data: [], error: null }),
  ]);
  const machineName = (must(machineRes, "fault:machine") as { name: string } | null)?.name ?? t("fines.unknownVehicle", locale);
  // Soft: a fault without its photo is still worth reading; a failed read is reported.
  const mediaRows = (soft(mediaRes, "fault:media") as { id: string; kind: string; storage_path: string | null }[] | null) ?? [];
  const job = soft(jobRes, "fault:job-card") as { id: string; status: string } | null;
  const request = soft(requestRes, "fault:work-request") as { id: string; status: string; workshop_id: string | null } | null;
  const users = soft(usersRes, "fault:users") ?? [];
  const providers = new Map(((soft(providerRes, "fault:workshops") as { id: string; name: string }[] | null) ?? []).map((p) => [p.id, p.name]));
  const contractors = ((soft(linkRes, "fault:links") as { workshop_id: string; farm_id: string }[] | null) ?? [])
    .filter((l) => providers.has(l.workshop_id))
    .map((l) => ({ id: l.workshop_id, farm_id: l.farm_id, name: providers.get(l.workshop_id)! }));
  // The driver who reported it may know who is looking at it; a contractor is not told the business's people.
  const userName = await addPeopleOnRecord(supabase, new Map(users.map((u) => [u.id, u.name])), isContractor ? [] : [fault.assigned_to]);
  const assignee = fault.assigned_to ? userName.get(fault.assigned_to) : undefined;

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

  const standing = faultStanding({
    status: fault.status, job: job?.status,
    request: request ? { status: request.status, contractor: !isContractor && request.workshop_id ? providers.get(request.workshop_id) ?? null : null } : null,
    person: assignee ? { name: assignee, you: fault.assigned_to === profile.id } : null,
  }, locale);
  const reported = fault.reporter_name
    ? fill(t("faults.reportedByWhen", locale), { name: fault.reporter_name, when: whenText(fault.created_at, locale) })
    : whenText(fault.created_at, locale);

  const actions = faultActions({ status: fault.status, canJob, canResolve, job: job?.status ?? null, onCard: !!fault.job_card_id, asked: !!request });
  const shown = { fault: { id: fault.id, assignedTo: fault.assigned_to }, title: machineName };
  const openJob = job ? <Link href={`/jobcards/${job.id}`} className={buttonVariants({ variant: resolved ? "secondary" : "primary" })}>{t("work.openJobCard", locale)}</Link> : null;
  const next = openJob ?? (resolved ? null
    : request ? <Link href={`/work/${request.id}`} className={buttonVariants({ variant: "primary" })}>{t("jobcards.workflow.openRequest", locale)}</Link>
      : canJob && !fault.job_card_id ? (
        <NewJobCard
          triggerVariant="primary"
          actorId={profile.id}
          machines={[{ id: fault.machine_id, farm_id: fault.farm_id, name: machineName, allowExternal: ["owner", "manager", "rr_admin"].includes(role ?? "") }]}
          contractors={contractors} isContractor={isContractor} locale={locale} sourceFault={{ id: fault.id, description: fault.description }}
        />
      ) : null);
  const canAddPhoto = !resolved && !isContractor;

  return (
    <PageContainer>
      <PageHeader
        back={{ href: "/faults", label: t("faultView.back", locale) }}
        title={machineName}
        meta={[reported, standing.who, resolved && fault.resolved_at ? fill(t("faults.sortedWhen", locale), { when: whenText(fault.resolved_at, locale) }) : null].filter(Boolean).join(" · ")}
        badge={
          <span className="flex flex-wrap items-center gap-2">
            {!resolved && fault.urgency ? <UrgencyStatus value={fault.urgency} locale={locale} size="md" /> : null}
            <StatusBadge {...chipOf(standing)} size="md" />
          </span>
        }
        menu={<FaultMenu {...shown} actions={actions.filter((a) => a !== "sorted" && a !== "reopen")} team={users} names={userName} here locale={locale} />}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.saved ? t(SAVED[sp.saved] ?? "ui.saved", locale) : undefined} />

      {/* What is wrong, in the words of whoever found it, and the next step. */}
      <Card>
        <CardHeader><CardTitle>{t("faultView.whatsWrong", locale)}</CardTitle></CardHeader>
        <p className="whitespace-pre-wrap break-words text-lg leading-relaxed text-ink">
          {fault.description?.trim() || <span className="text-base text-ink-muted">{t("faultView.noDescription", locale)}</span>}
        </p>
        <NextSteps className="mt-4 sm:justify-start">
          {next}
          {actions.includes("sorted") ? <FaultSorted id={fault.id} title={machineName} here locale={locale} /> : null}
          {actions.includes("reopen") ? (
            <form action={reopenFault}>
              <input type="hidden" name="id" value={fault.id} />
              <input type="hidden" name="from" value="detail" />
              <SubmitButton variant="secondary">{t("faults.reopen", locale)}</SubmitButton>
            </form>
          ) : null}
          {fault.lat != null && fault.lng != null ? (
            <a href={`https://www.google.com/maps?q=${fault.lat},${fault.lng}`} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "secondary" })}>
              <PinIcon aria-hidden /> {t("faults.viewLocation", locale)}
            </a>
          ) : null}
        </NextSteps>
      </Card>

      {/* What it looks and sounds like. A photo can follow the report: one the phone could not send, or a better one. */}
      <Card>
        <CardHeader
          action={canAddPhoto ? (
            <UploadDialog
              trigger={t("faultView.addPhoto", locale)}
              triggerIcon={<CameraIcon />}
              description={t("faultView.addPhotoHint", locale)}
              closeLabel={t("ui.close", locale)}
              field={{
                locale, accept: "photo", capture: true, uploadLabel: "photo", attachmentKind: "photo",
                scope: `fault-photo:${fault.id}`, target: { kind: "fault", id: fault.id, farmId: fault.farm_id },
              }}
            />
          ) : undefined}
        >
          <CardTitle>{t("faultView.photos", locale)}</CardTitle>
        </CardHeader>
        {photos.length > 0 ? (
          <div className={photos.length === 1 ? "grid grid-cols-1" : "grid grid-cols-2 gap-2"}>
            {photos.map((p, i) => (
              <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer" className="focus-ring block overflow-hidden rounded-xl ring-1 ring-edge-soft">
                <Photo src={p.url} alt={t("faultView.photoAlt", locale).replace("{machine}", () => machineName)} size="detail" priority={i === 0} className="aspect-[4/3] w-full" />
              </a>
            ))}
          </div>
        ) : missingMedia > 0 || voices.length === 0 ? (
          <p className="text-sm text-ink-muted">{t(missingMedia > 0 ? "faultView.photoUnavailable" : "faultView.noPhoto", locale)}</p>
        ) : null}
        {voices.map((v, i) => (
          <figure key={v.id} className={i > 0 || photos.length > 0 || missingMedia > 0 ? "mt-4 border-t border-edge-soft pt-3" : undefined}>
            <figcaption className="mb-1.5 text-sm font-medium text-ink-muted">
              {fault.reporter_name ? t("faults.voiceNote", locale).replace("{name}", () => fault.reporter_name!) : t("faults.voiceNoteAnon", locale)}
            </figcaption>
            <audio controls preload="none" src={v.url} className="h-10 w-full max-w-[360px]" aria-label={t("faults.playVoiceNote", locale)} />
          </figure>
        ))}
      </Card>
      {!isContractor ? (
        <GoToLinks label={t("goTo.label", locale)} links={[
          { href: `/machines/${fault.machine_id}`, label: t("faultView.vehicle", locale) },
          ...(fault.checklist_instance_id ? [{ href: `/machines/${fault.machine_id}/checklists/${fault.checklist_instance_id}`, label: t("faultView.openChecklist", locale) }] : []),
        ]} />
      ) : null}
    </PageContainer>
  );
}
