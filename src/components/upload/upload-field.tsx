"use client";

import { useEffect, useId, useRef, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { Button, buttonVariants } from "@/components/ui/button";
import { CameraIcon, DocumentsIcon, PictureIcon } from "@/components/ui/icons";
import { cn } from "@/components/ui/cn";
import { InfoTip } from "@/components/ui/info-tip";
import type { UploadTarget, UploadOutcome } from "@/lib/upload/client";
import { useDirectUpload, type DirectUploadState } from "./use-direct-upload";
import { Checkbox } from "@/components/ui/checkbox";
import { num } from "@/lib/num";

export type UploadAccept = "photo" | "document" | "voice";

const ACCEPT: Record<UploadAccept, string> = {
  photo: "image/*",
  document: "image/*,application/pdf",
  voice: "audio/*",
};

function size(bytes: number): string {
  return bytes >= 1_000_000 ? `${num(bytes / 1_000_000)} MB` : `${Math.max(1, Math.round(bytes / 1000))} kB`;
}

/**
 * The reusable upload control (BRIEF section 10): choose a file, see it reduced (a photo,
 * unless "Send it at full size" is ticked), watch it send with a percentage, pause and carry
 * on, try again after a dropped connection, and read a plain sentence when it is refused.
 * The chosen file and the rest of the form stay as they were on every failure.
 *
 * `finish="generic"` saves an ordinary attachment itself once the file is checked;
 * `finish="caller"` puts the upload's id in a hidden field named `name`, for the form's own
 * route to judge and save with its record (a job card's invoice, a supplier document).
 * There "Send it at full size" is asked once a photo was made smaller, and sends the same photo again: a box to tick
 * before anything was chosen stood under every photo button of the app (30 Dec 2026). A generic one is saved the moment
 * it arrives, so it is still asked first there, and never for a paper, which is nearly always a PDF.
 * While a file is still on its way the wrapper carries `data-upload-pending`, and
 * `onStateChange` tells the form, so it can hold its submit.
 */
export function UploadField({
  locale, label, accept, target, finish, scope, name = "upload_intent_id", attachmentKind, uploadLabel,
  capture, onDone, onStateChange, className, disabled, file,
}: {
  locale: Lang;
  label?: string;
  accept: UploadAccept;
  target: UploadTarget | null;
  finish: "generic" | "caller";
  scope: string;
  name?: string;
  attachmentKind?: "photo" | "voice" | "doc" | "invoice";
  /** The word in the stored name (photo, quote, invoice, document, receipt, proof, voice). */
  uploadLabel: string;
  /** Put "Take a photo" first (a photo of the job). Both ways are always offered. */
  capture?: boolean;
  onDone?: (outcome: Extract<UploadOutcome, { ok: true }>) => void;
  onStateChange?: (state: DirectUploadState) => void;
  className?: string;
  disabled?: boolean;
  /** A locally recorded file uses the identical upload, retry and validation path. */
  file?: File;
}) {
  const inputId = useId();
  const keepId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [keepOriginal, setKeepOriginal] = useState(false);
  const upload = useDirectUpload({ target, label: uploadLabel, finish, attachmentKind, scope, onDone });
  const { start } = upload;
  useEffect(() => { if (file) void start(file); }, [file, start]);
  const { state } = upload;
  const lastReported = useRef<DirectUploadState | null>(null);
  if (onStateChange && lastReported.current !== state) {
    lastReported.current = state;
    queueMicrotask(() => onStateChange(state));
  }

  const percent = state.total > 0 ? Math.min(100, Math.round((state.sent / state.total) * 100)) : 0;
  const status = (() => {
    switch (state.phase) {
      case "preparing": return t("upload.preparing", locale);
      case "starting": return t("upload.starting", locale);
      case "sending": return t("upload.sending", locale).replace("{percent}", String(percent));
      case "checking": return t("upload.checking", locale);
      case "paused": return t("upload.paused", locale).replace("{percent}", String(percent));
      case "done": return t("upload.done", locale);
      default: return null;
    }
  })();
  /** The file that was made smaller, so the choice stays in sight while it is sent again. */
  const smaller = useRef<File | null>(null);
  if (state.prepared?.reduced) smaller.current = state.file;
  const asksFullSize = finish === "caller" ? state.file != null && smaller.current === state.file : accept === "photo" && !state.file;

  const off = Boolean(disabled || upload.busy || !target);
  const choose = (file: File | undefined) => {
    if (!file) return;
    void upload.start(file, keepOriginal);
  };

  return (
    <div className={cn("flex flex-col gap-2", className)} data-upload-pending={upload.busy || state.phase === "paused" ? "1" : undefined}>
      {finish === "caller" && state.phase === "done" && state.intentId ? (
        <input type="hidden" name={name} value={state.intentId} />
      ) : null}
      {label ? <label htmlFor={inputId} className="text-sm font-medium text-sand-800">{label}</label> : null}
      {/* Two plain buttons, never the phone's own file box (7 Dec 2026). A file input with
          `capture` goes straight to the camera on Android, and in the FLEETWISE app one
          without it offers only files: "Upload file" opened the camera and a PDF quote
          could not be chosen at all. So the camera and the phone's files are each a button
          of their own, saying what they do. */}
      <div className="flex flex-wrap gap-2">
        {(capture ? ["camera", "files"] as const : ["files", "camera"] as const).map((way) =>
          way === "camera" && accept === "voice" ? null : (
            <label
              key={way}
              aria-disabled={off || undefined}
              className={cn(
                buttonVariants({ variant: "secondary", size: "md" }),
                "gap-2 focus-within:ring-2 focus-within:ring-brand-600",
                off ? "cursor-not-allowed opacity-60" : "cursor-pointer",
              )}
            >
              {way === "camera" ? <CameraIcon className="shrink-0 text-lg" /> : accept === "photo" ? <PictureIcon className="shrink-0 text-lg" /> : <DocumentsIcon className="shrink-0 text-lg" />}
              {way === "camera" ? t("upload.takePhoto", locale) : t(accept === "photo" ? "upload.choosePhoto" : "upload.chooseFile", locale)}
              <input
                ref={way === "files" ? inputRef : undefined}
                id={way === "files" ? inputId : undefined}
                type="file"
                accept={way === "camera" ? "image/*" : ACCEPT[accept]}
                capture={way === "camera" ? "environment" : undefined}
                disabled={off}
                onChange={(event) => {
                  choose(event.target.files?.[0]);
                  event.target.value = "";
                }}
                className="sr-only"
              />
            </label>
          ),
        )}
      </div>
      {state.file ? (
        <p className="text-xs text-sand-600">
          {t("upload.selected", locale).replace("{name}", state.file.name).replace("{size}", size(state.prepared?.file.size ?? state.file.size))}
        </p>
      ) : null}
      {status ? (
        <div className="flex flex-col gap-1" role="status" aria-live="polite">
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-sand-100"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label={status}
          >
            <div className={cn("h-full rounded-full", state.phase === "done" ? "bg-status-ok" : "bg-brand-600")} style={{ width: `${state.phase === "done" ? 100 : percent}%` }} />
          </div>
          <p className="text-sm text-sand-700">{status}</p>
        </div>
      ) : null}
      {asksFullSize ? (
        // The why behind an info icon (5 Dec 2026): two lines of small print under every
        // upload. Outside the label, so opening the tip never ticks the box.
        <div className="flex items-center gap-1">
          <Checkbox
            id={keepId}
            checked={keepOriginal}
            disabled={disabled}
            onChange={(event) => {
              setKeepOriginal(event.target.checked);
              if (state.file) void upload.start(state.file, event.target.checked);
            }}
            label={t("upload.keepOriginal", locale)}
          />
          <InfoTip>{t("upload.keepOriginalHint", locale)}</InfoTip>
        </div>
      ) : null}
      {state.phase === "failed" && state.code ? (
        <p role="alert" className="text-sm text-status-overdue">{errorMessage(state.code, locale)}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {state.phase === "sending" ? (
          <Button type="button" variant="secondary" size="sm" onClick={upload.pause}>{t("upload.pause", locale)}</Button>
        ) : null}
        {state.phase === "paused" ? (
          <Button type="button" variant="secondary" size="sm" onClick={() => void upload.resume()}>{t("upload.resume", locale)}</Button>
        ) : null}
        {state.phase === "failed" && state.code !== "upload-wrong-type" && state.code !== "upload-too-large" ? (
          <Button type="button" variant="secondary" size="sm" onClick={() => void upload.retry()}>{t("upload.retry", locale)}</Button>
        ) : null}
        {state.phase !== "idle" && !upload.busy ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => { upload.reset(); setKeepOriginal(false); if (inputRef.current) inputRef.current.value = ""; }}>
            {t("upload.remove", locale)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
