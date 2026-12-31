import { removeMachinePhoto, clearPrimaryPhoto, setPrimaryPhoto } from "@/app/(app)/machines/actions";
import { UploadDialog } from "@/components/upload/upload-dialog";
import { CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogForm } from "@/components/ui/dialog-form";
import { CameraIcon, PictureIcon, TrashIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { fill } from "@/lib/fill";
import { t, type Lang } from "@/lib/i18n";
import { Photo } from "@/components/ui/photo";

/** One photo; no address when its file could not be reached. */
export type MachinePhoto = { id: string; url: string | null };

/**
 * A vehicle's photos, the main one first: it stands beside the name on every list (machines.primary_attachment_id, 0280).
 *
 * A tap opens a photo large, with what can be done to it. "Set primary" used to show only under a mouse, so on a phone
 * no photo could be made the main one, and a wrong photo could never be taken off (31 Dec 2026, open request 48). The
 * page reads the photos with everything else, so a new or removed one shows without the gallery asking for itself.
 */
export function MachinePhotos({
  farmId,
  machineId,
  machineName,
  photos,
  canEdit,
  primaryAttachmentId = null,
  locale = "en",
}: {
  farmId: string;
  machineId: string;
  machineName: string;
  /** Null when they could not be read, which is not the same as none. */
  photos: MachinePhoto[] | null;
  canEdit: boolean;
  primaryAttachmentId?: string | null;
  locale?: Lang;
}) {
  const closeLabel = t("ui.close", locale);
  const shown = (photos ?? []).filter((p): p is { id: string; url: string } => p.url != null)
    .sort((a, b) => Number(b.id === primaryAttachmentId) - Number(a.id === primaryAttachmentId));
  const missing = (photos ?? []).length > shown.length;
  const title = fill(t("machine.photoTitle", locale), { machine: machineName });

  return (
    <>
      <CardHeader
        action={canEdit ? (
          <UploadDialog
            trigger={t("machine.addPhoto", locale)}
            triggerIcon={<CameraIcon />}
            closeLabel={closeLabel}
            field={{
              locale, accept: "photo", capture: true, uploadLabel: "photo", attachmentKind: "photo",
              scope: `machine-photo:${machineId}`, target: { kind: "machine", id: machineId, farmId },
            }}
          />
        ) : undefined}
      >
        <CardTitle>{t("machine.photos", locale)}</CardTitle>
      </CardHeader>
      {photos == null || missing ? (
        <p role="status" className="mb-3 rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm text-callout-warn-ink">
          {t(photos == null ? "machine.photosUnread" : "machine.somePhotosMissing", locale)}
        </p>
      ) : null}
      {photos?.length === 0 ? <p className="text-sm text-ink-muted">{t("machine.noPhotos", locale)}</p> : null}
      {shown.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2">
          {shown.map((p, i) => {
            const isMain = p.id === primaryAttachmentId;
            return (
              <li key={p.id} className="min-w-0">
                <DialogForm
                  triggerLook="bare"
                  triggerLabel={fill(t("machine.photoOpen", locale), { n: String(i + 1) })}
                  triggerClassName="focus-ring group relative block w-full overflow-hidden rounded-xl bg-surface-sunken"
                  trigger={
                    <>
                      <Photo src={p.url} alt="" size="card" className="aspect-square w-full" imgClassName="transition-transform duration-150 group-active:scale-[0.98]" />
                      {isMain ? (
                        <span className="absolute left-1.5 top-1.5 rounded-full bg-brand-600 px-2 py-0.5 text-2xs font-semibold text-white">
                          {t("machine.primaryBadge", locale)}
                        </span>
                      ) : null}
                    </>
                  }
                  title={title}
                  closeLabel={closeLabel}
                >
                  <Photo src={p.url} alt={title} size="full" fit="contain" priority className="h-[55dvh] w-full rounded-xl" />
                  {isMain ? <p className="mt-3 text-sm text-ink-muted">{t("machine.photoMain", locale)}</p> : null}
                  {canEdit ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <form action={isMain ? clearPrimaryPhoto : setPrimaryPhoto}>
                        <input type="hidden" name="machine_id" value={machineId} />
                        <input type="hidden" name="attachment_id" value={p.id} />
                        <SubmitButton variant="secondary" leftIcon={<PictureIcon />}>
                          {t(isMain ? "machine.unsetPrimary" : "machine.setPrimary", locale)}
                        </SubmitButton>
                      </form>
                      <ConfirmDialog
                        action={removeMachinePhoto}
                        triggerLabel={t("common.remove", locale)}
                        triggerIcon={<TrashIcon />}
                        title={t("machine.photoRemoveTitle", locale)}
                        intro={t("machine.photoRemoveIntro", locale)}
                        confirmLabel={t("common.remove", locale)}
                        cancelLabel={t("confirm.keepIt", locale)}
                        closeLabel={closeLabel}
                      >
                        <input type="hidden" name="machine_id" value={machineId} />
                        <input type="hidden" name="attachment_id" value={p.id} />
                      </ConfirmDialog>
                    </div>
                  ) : null}
                </DialogForm>
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}
