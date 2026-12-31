import Link from "next/link";
import { Photo } from "@/components/ui/photo";
import { notFound } from "next/navigation";
import { requireProfile, roleOn } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { formatChecklistValue, questionOf, savedAnswerWrong, type AskedQuestion, type ChecklistFieldType } from "@/lib/checklists";
import { signChecklistPhotos } from "@/lib/checklist-media";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ArrowRightIcon, DownloadIcon, TrashIcon, WarningIcon } from "@/components/ui/icons";
import { buttonVariants } from "@/components/ui/button";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { withTab } from "@/components/ui/tabs-url";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { deleteChecklistInstance } from "../actions";
import { countLabel, meterReading, shortDate, whenText } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { ActionMenu } from "@/components/ui/action-menu";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { chipOf, faultStanding } from "@/lib/fault-standing";

type Instance = {
  id: string; farm_id: string; machine_id: string; template_id: string | null; template_name: string; status: string;
  meter_reading: number | null; notes: string | null; performed_by: string | null;
  completed_at: string | null; created_at: string;
};
type ValueRow = {
  id: string; sort_order: number; field_type: string; label: string;
  value_text: string | null; notes: string | null; attachment_id: string | null; template_field_id: string | null;
};
type Problem = { id: string; description: string | null; status: string; urgency: string | null };

export default async function ChecklistInstancePage({ params }: { params: Promise<{ id: string; instanceId: string }> }) {
  const profile = await requireProfile();
  const locale = profile.lang;
  const { id: machineId, instanceId } = await params;
  if (!isUuid(machineId) || !isUuid(instanceId)) notFound();

  const supabase = await createClient();
  const results = await Promise.all([
    supabase
      .from("checklist_instances")
      .select("id, farm_id, machine_id, template_id, template_name, status, meter_reading, notes, performed_by, completed_at, created_at")
      .eq("id", instanceId)
      .is("deleted_at", null)
      .maybeSingle(),
    supabase.from("machines").select("id, name, meter_type").eq("id", machineId).maybeSingle(),
  ]);
  // A failed read is the error screen, not a 404 for an inspection that exists.
  mustAll(results, "checklist-instance");
  const [{ data: instData }, { data: mData }] = results;
  const instance = instData as Instance | null;
  const machine = mData as { id: string; name: string; meter_type: string } | null;
  if (!instance || !machine || instance.machine_id !== machineId) notFound();
  const role = (await roleOn(instance.farm_id, profile)) ?? "";
  const canEdit = ["owner", "manager", "mechanic"].includes(role);
  /** Who may fill one in may finish it, whoever began it: the vehicle is in front of them. */
  const canFill = ["owner", "manager", "mechanic", "workshop", "operator"].includes(role);

  const vData = must(await supabase
    .from("checklist_instance_values")
    .select("id, sort_order, field_type, label, value_text, notes, attachment_id, template_field_id")
    .eq("instance_id", instanceId)
    .is("deleted_at", null)
    .order("sort_order"), "checklist-instance:values");
  const values = (vData as ValueRow[] | null) ?? [];

  // Which answers mean something is wrong, and the problems this checklist reported. Both only point at what the
  // answers already say, so a failed read leaves them out.
  const [askedRows, problemRows] = await Promise.all([
    instance.template_id
      ? supabase.from("checklist_template_fields").select("id, field_type, label, config, fail_when, fail_threshold").eq("template_id", instance.template_id).is("deleted_at", null).order("sort_order").limit(500)
      : Promise.resolve({ data: [], error: null }),
    supabase.from("faults").select("id, description, status, urgency").eq("checklist_instance_id", instanceId).is("deleted_at", null).order("created_at").limit(50),
  ]);
  const asked = (soft(askedRows, "checklist-instance:questions") ?? []) as AskedQuestion[];
  const problems = (soft(problemRows, "checklist-instance:problems") ?? []) as Problem[];
  const finished = instance.status === "completed";
  const reported = { template: instance.template_name, problems: problems.map((p) => p.description) };
  const wrong = new Set(values.filter((v) => savedAnswerWrong(v, asked, reported)).map((v) => v.id));
  const found = Math.max(wrong.size, problems.length);

  // Resolve performer name + photo signed URLs.
  let performerName: string | null = null;
  if (instance.performed_by) {
    // Only the header's "by" line: without it the line is left out, which is honest.
    const u = soft(await supabase.from("users").select("name").eq("id", instance.performed_by).maybeSingle(), "checklist-instance:performer");
    performerName = (u as { name: string } | null)?.name ?? null;
  }
  const attIds = values.map((v) => v.attachment_id).filter((x): x is string => Boolean(x));
  const pathById = new Map<string, string | null>();
  if (attIds.length > 0) {
    // Not soft: a missing path shows "No photo" on a field that has one.
    const atts = must(await supabase.from("attachments").select("id, storage_path").in("id", attIds).is("deleted_at", null), "checklist-instance:attachments");
    for (const a of (atts as { id: string; storage_path: string | null }[] | null) ?? []) pathById.set(a.id, a.storage_path);
  }
  const orderedAttIds = values.map((v) => (v.attachment_id ? pathById.get(v.attachment_id) ?? null : null));
  const signed = await signChecklistPhotos(supabase, orderedAttIds);
  const photoUrlByValueIdx = new Map<number, string | null>();
  values.forEach((_, i) => photoUrlByValueIdx.set(i, signed[i]));

  const dateStr = shortDate(instance.completed_at ?? instance.created_at, locale);

  return (
    <PageContainer>
      <PageHeader
        back={{ href: withTab(`/machines/${machine.id}`, "history"), label: machine.name }}
        title={instance.template_name}
        badge={!finished ? (
          <Badge tone="warning">{t("checklists.statusDraft", locale)}</Badge>
        ) : found > 0 ? (
          <Badge tone="danger">{countLabel(found, "checklists.foundOne", "checklists.foundMany", locale)}</Badge>
        ) : (
          <Badge tone="ok">{t("checklists.statusCompleted", locale)}</Badge>
        )}
        meta={[
          machine.name,
          !finished && performerName
            ? t("checklists.startedBy", locale).replace("{name}", () => performerName).replace("{when}", whenText(instance.created_at, locale))
            : [dateStr, performerName ? `${t("checklists.by", locale)} ${performerName}` : null].filter(Boolean).join(" "),
          instance.meter_reading != null ? meterReading(instance.meter_reading, machine.meter_type, locale) : null,
        ].filter(Boolean).join(" · ")}
        actions={!finished ? (
          canFill ? (
            <Link href={`/machines/${machine.id}/checklists/new?draft=${instance.id}`} className={buttonVariants({ variant: "primary" })}>
              {t("checklists.carryOn", locale)}
              <ArrowRightIcon className="text-base" />
            </Link>
          ) : undefined
        ) : (
          // The filled checklist as a PDF (12 Dec 2026), for the file or the auditor.
          <DownloadLink href={`/machines/${machine.id}/checklists/${instance.id}/pdf`} className={buttonVariants({ variant: "secondary" })} labels={downloadLabels(locale)}>
            <DownloadIcon className="text-base" />
            {t("checklistPdf.download", locale)}
          </DownloadLink>
        )}
        menu={canEdit ? (
          <ActionMenu title={instance.template_name} label={t("common.actions", locale)} closeLabel={t("ui.close", locale)}>
            <ConfirmDialog
              action={deleteChecklistInstance}
              triggerLook="menuItem"
              triggerIcon={<TrashIcon />}
              triggerLabel={t("common.delete", locale)}
              title={t("confirm.deleteChecklistInstanceTitle", locale)}
              intro={t("confirm.deleteChecklistInstanceIntro", locale).replace("{date}", dateStr)}
              footnote={t("confirm.softDeleteNote", locale)}
              confirmLabel={t("confirm.deleteChecklistInstanceYes", locale)}
              cancelLabel={t("confirm.keepIt", locale)}
              closeLabel={t("ui.close", locale)}
            >
              <input type="hidden" name="id" value={instance.id} />
              <input type="hidden" name="machine_id" value={machine.id} />
            </ConfirmDialog>
          </ActionMenu>
        ) : undefined}
      />

      {problems.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>{t("checklists.problemsTitle", locale)}</CardTitle></CardHeader>
          <RowList bleed>
            {problems.map((p) => (
              <LinkRow
                key={p.id}
                href={`/faults/${p.id}`}
                // Its words start with the checklist's name, which is this page's title.
                title={(p.description ?? "").replace(`${instance.template_name}, `, "") || t("faultView.noDescription", locale)}
                badges={<StatusBadge {...chipOf(faultStanding(p, locale))} />}
                meta={p.urgency ? t(`urgency.${p.urgency}`, locale) : undefined}
              />
            ))}
          </RowList>
        </Card>
      ) : null}

      <Card>
        <CardHeader><CardTitle>{t("checklists.results", locale)}</CardTitle></CardHeader>
        {values.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("checklists.noValues", locale)}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-edge-soft">
            {values.map((v, i) => {
              const ft = v.field_type as ChecklistFieldType;
              if (ft === "section_break") {
                return (
                  <li key={v.id} className="pb-2 pt-5 first:pt-0">
                    <h3 className="font-semibold text-ink">{v.label}</h3>
                  </li>
                );
              }
              const url = photoUrlByValueIdx.get(i) ?? null;
              const bad = wrong.has(v.id);
              const said = formatChecklistValue(ft, v.value_text, locale, questionOf(v, asked));
              const empty = !v.value_text;
              // A sentence somebody typed goes under its question; a yes, a figure or a score beside it.
              const words = ft === "text" && said.length > 16;
              return (
                <li key={v.id} className="flex flex-col gap-1 py-3 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 break-words text-sm text-ink">{v.label}</span>
                    {ft === "photo" || words ? null : bad ? (
                      <Badge tone="danger"><WarningIcon aria-hidden className="text-sm" />{said}</Badge>
                    ) : empty ? (
                      <span className="shrink-0 text-right text-sm text-ink-muted">{said}</span>
                    ) : ft === "checkbox" ? (
                      <Badge tone={v.value_text === "true" ? "ok" : "neutral"}>{said}</Badge>
                    ) : (
                      <span className="shrink-0 text-right text-sm font-semibold tabular-nums text-ink">{said}</span>
                    )}
                  </div>
                  {words ? <p className="break-words text-sm font-semibold text-ink">{said}</p> : null}
                  {ft === "photo" && url ? (
                    <Photo src={url} alt={v.label} size="detail" className="mt-1 max-h-64 w-full max-w-xs rounded-xl ring-1 ring-sand-200" />
                  ) : null}
                  {ft === "photo" && !url ? <span className="text-sm text-ink-muted">{t("checklists.noPhoto", locale)}</span> : null}
                  {v.notes ? <p className="break-words text-sm text-ink-muted">{v.notes}</p> : null}
                </li>
              );
            })}
          </ul>
        )}
        {instance.notes ? (
          <div className="mt-3 border-t border-edge-soft pt-3">
            <p className="text-sm text-ink-muted">{t("checklists.overallNotes", locale)}</p>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-sm font-medium text-ink">{instance.notes}</p>
          </div>
        ) : null}
      </Card>
    </PageContainer>
  );
}
