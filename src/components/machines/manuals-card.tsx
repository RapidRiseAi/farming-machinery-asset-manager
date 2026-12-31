import { createClient } from "@/lib/supabase/server";
import { soft } from "@/lib/supabase/must";
import { fill } from "@/lib/fill";
import { countLabel, shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { downloadLabels } from "@/lib/interaction-labels";
import { UploadDialog } from "@/components/upload/upload-dialog";
import { ActionMenu } from "@/components/ui/action-menu";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { DownloadLink } from "@/components/ui/download-link";
import { TextField } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { DocumentsIcon, DownloadIcon, SearchIcon, TrashIcon } from "@/components/ui/icons";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { RowHead } from "@/components/ui/row-head";
import { SubmitButton } from "@/components/ui/submit-button";
import { deleteManual, indexManual, removeManual } from "@/app/(app)/machines/manual-actions";

type Doc = { id: string; created_at: string };
type Indexed = { attachment_id: string; title: string; pages: number };

/** What the last thing done to a manual did, said as a notice. */
const SAID: Record<string, string> = {
  indexed: "manuals.indexed",
  "indexed-part": "manuals.indexedPart",
  removed: "manuals.removed",
  deleted: "manuals.deleted",
};

/**
 * An asset's manuals and whether the assistant can answer from each (task B5). Shown only where questions over
 * manuals are on for this business (Complete, the flag); a text PDF is read on our server, a scan by the AI reader
 * (17 Dec 2026). Owners and managers have a manual read, read again, or taken out of the assistant's hands.
 *
 * Each can be opened here and taken off the vehicle: it could be uploaded and never seen again (31 Dec 2026).
 */
export async function ManualsCard({ farmId, machineId, canEdit, locale, result }: { farmId: string; machineId: string; canEdit: boolean; locale: Lang; result?: string }) {
  const supabase = await createClient();
  const { data: on } = await supabase.rpc("manual_questions_available", { p_farm: farmId });
  if (on !== true) return null;

  const docs = (soft(await supabase.from("attachments").select("id, created_at")
    .eq("parent_type", "machine").eq("parent_id", machineId).eq("kind", "doc").is("deleted_at", null)
    .order("created_at", { ascending: false }).limit(50), "machine:manuals") ?? []) as Doc[];
  const indexed = docs.length
    ? (soft(await supabase.from("manual_index").select("attachment_id, title, pages")
        .in("attachment_id", docs.map((d) => d.id)), "machine:manual-index") ?? []) as Indexed[]
    : [];
  const byId = new Map(indexed.map((i) => [i.attachment_id, i]));
  const closeLabel = t("ui.close", locale);
  const said = Object.keys(SAID).find((key) => key === result);

  /** The form that has the assistant read it: a button on a manual nobody has had read, a menu row on one that was. */
  const readForm = (d: Doc, ix: Indexed | undefined) => (
    <DialogForm
      key={`read-${d.id}`}
      trigger={t(ix ? "manuals.readAgain" : "manuals.makeSearchable", locale)}
      triggerIcon={<SearchIcon />}
      triggerVariant="secondary"
      triggerSize="sm"
      triggerLook={ix ? "menuItem" : "button"}
      title={t("manuals.makeSearchable", locale)}
      description={t("manuals.makeSearchableLead", locale)}
      closeLabel={closeLabel}
      size="md"
    >
      <form action={indexManual}>
        <RequestIdInput action="manuals:index" />
        <input type="hidden" name="machine_id" value={machineId} />
        <input type="hidden" name="attachment_id" value={d.id} />
        <DialogFields columns={1}>
          <TextField name="title" label={t("manuals.docTitle", locale)} hint={t("manuals.docTitleHint", locale)} required maxLength={80} defaultValue={ix?.title} />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton>{t("manuals.read", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );

  return (
    <Card>
      <CardHeader
        action={canEdit ? (
          <UploadDialog
            trigger={t("manuals.upload", locale)}
            triggerIcon={<DocumentsIcon />}
            description={t("manuals.uploadHint", locale)}
            closeLabel={closeLabel}
            field={{
              locale, accept: "document", uploadLabel: "manual", attachmentKind: "doc",
              scope: `machine-manual:${machineId}`, target: { kind: "machine", id: machineId, farmId },
            }}
          />
        ) : undefined}
      >
        <CardTitle>{t("manuals.title", locale)}</CardTitle>
      </CardHeader>
      <Flash tone="success" message={said ? t(SAID[said], locale) : undefined} />
      <p className="text-sm text-ink-muted">{t(docs.length === 0 ? "manuals.empty" : "manuals.lead", locale)}</p>
      {docs.length > 0 ? (
        <ul className="mt-1 flex flex-col divide-y divide-edge-soft">
          {docs.map((d) => {
            const ix = byId.get(d.id);
            const name = ix?.title ?? t("manuals.untitled", locale);
            return (
              <li key={d.id} className="py-3.5 last:pb-0">
                <RowHead
                  badges={ix
                    ? <StatusBadge tone="ok" shape="check" label={t("manuals.searchable", locale)} />
                    : <StatusBadge tone="neutral" shape="ring" label={t("manuals.notSearchable", locale)} />}
                  menu={canEdit ? (
                    <ActionMenu title={name} label={t("common.actions", locale)} closeLabel={closeLabel}>
                      {ix ? readForm(d, ix) : null}
                      {ix ? (
                        <form action={removeManual}>
                          <input type="hidden" name="machine_id" value={machineId} />
                          <input type="hidden" name="attachment_id" value={d.id} />
                          <SubmitButton look="menuItem" leftIcon={<TrashIcon />}>{t("manuals.remove", locale)}</SubmitButton>
                        </form>
                      ) : null}
                      <ConfirmDialog
                        action={deleteManual}
                        triggerLook="menuItem"
                        triggerIcon={<TrashIcon />}
                        triggerLabel={t("manuals.delete", locale)}
                        title={t("manuals.deleteTitle", locale)}
                        intro={t("manuals.deleteIntro", locale)}
                        confirmLabel={t("common.remove", locale)}
                        cancelLabel={t("confirm.keepIt", locale)}
                        closeLabel={closeLabel}
                      >
                        <input type="hidden" name="machine_id" value={machineId} />
                        <input type="hidden" name="attachment_id" value={d.id} />
                      </ConfirmDialog>
                    </ActionMenu>
                  ) : undefined}
                >
                  <p className="break-words font-semibold text-ink">{name}</p>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {[ix ? countLabel(ix.pages, "manuals.sizeOne", "manuals.size", locale) : null, fill(t("manuals.added", locale), { date: shortDate(d.created_at, locale) })].filter(Boolean).join(" · ")}
                  </p>
                </RowHead>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <DownloadLink href={`/api/machines/document/${d.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })} labels={downloadLabels(locale)}>
                    <DownloadIcon />
                    {t("manuals.open", locale)}
                  </DownloadLink>
                  {canEdit && !ix ? readForm(d, undefined) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Card>
  );
}
