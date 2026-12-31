"use client";

import { t, type Lang } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { captureTileClass } from "@/components/ui/capture-tile";
import { Checkbox } from "@/components/ui/checkbox";
import { CameraIcon, PictureIcon } from "@/components/ui/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { Photo } from "@/components/ui/photo";

/** The photo that answers a question: just taken and on its way, or saved with an unfinished checklist before. */
export type TakenPhoto = {
  /** The file just chosen, or the saved photo's own address; null when that could not be read. */
  preview: string | null;
  /** What it was sent as; null while it is still on its way, and for one saved before. */
  intentId: string | null;
  /** The photo an unfinished checklist already has. */
  attachmentId: string | null;
  percent: number;
  code: string | null;
  /** The file as it came from the phone, to send it again at full size. */
  file: File | null;
  /** It was made smaller to send. */
  reduced: boolean;
  fullSize: boolean;
};

/**
 * A photo question. The camera, or a photo already on the phone (7 Dec 2026): with `capture` alone the only way in was the
 * camera. "Send it at full size" is asked beside a photo that was made smaller; it stood at the bottom of every checklist
 * before any photo was taken.
 */
export function PhotoAnswer({ photo, label, locale, onFile, onRemove, onFullSize }: {
  photo: TakenPhoto | undefined;
  label: string;
  locale: Lang;
  onFile: (file: File) => void;
  onRemove: () => void;
  onFullSize: (on: boolean) => void;
}) {
  const said = !photo ? null
    : photo.code ? errorMessage(photo.code, locale)
      : photo.intentId || photo.attachmentId ? t("upload.done", locale)
        : t("upload.sending", locale).replace("{percent}", String(photo.percent));
  return (
    <>
      {photo ? (
        <div className="flex items-center gap-3">
          {/* It has a reserved box: without one the form jumps as the picture appears. */}
          <Photo src={photo.preview} alt={label} size="thumb" priority className="h-20 w-20 shrink-0 rounded-xl ring-1 ring-sand-200" />
          <div className="flex min-w-0 flex-col items-start gap-1">
            <p role="status" className="text-sm text-ink-muted">{said}</p>
            <Button variant="ghost" size="sm" onClick={onRemove}>{t("checklists.removePhoto", locale)}</Button>
          </div>
        </div>
      ) : null}
      {photo?.file && (photo.reduced || photo.fullSize) ? (
        <div className="flex items-center gap-1">
          <Checkbox checked={photo.fullSize} onChange={(e) => onFullSize(e.target.checked)} label={t("upload.keepOriginal", locale)} />
          <InfoTip>{t("upload.keepOriginalHint", locale)}</InfoTip>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
        {([
          ["camera", photo ? "checklists.retakePhoto" : "checklists.takePhoto"],
          ["file", "upload.choosePhoto"],
        ] as const).map(([from, words]) => (
          <label key={from} className={captureTileClass()}>
            {from === "camera" ? <CameraIcon className="text-xl" /> : <PictureIcon className="text-xl" />}
            <span className="min-w-0 break-words">{t(words, locale)}</span>
            <input
              type="file"
              accept="image/*"
              capture={from === "camera" ? "environment" : undefined}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) onFile(file);
              }}
            />
          </label>
        ))}
      </div>
    </>
  );
}
