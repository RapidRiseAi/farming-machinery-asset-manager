"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogActions, useDialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { ReportPending } from "@/components/ui/pending-guard";
import { fetchWithTimeout } from "@/lib/fetch-timeout";
import { UploadField } from "@/components/upload/upload-field";
import { newRequestId, REQUEST_FIELD } from "@/lib/request-id";
import { chipClass } from "@/components/ui/chip";

/**
 * Uploader for work-request quote / invoice / proof attachments. Recording an invoice
 * with an amount also books an `invoice` cost entry server-side (0311 → TCO, no
 * double-count). The file goes straight to Storage first (UploadField), then the form posts
 * its upload id and the amount to /api/work/media, which judges the file and saves it once,
 * then refreshes the server component so the new attachment / status / cost appear.
 */
export function WorkRequestMedia({ workRequestId, farmId, locale = "en", allowedKinds = ["photo"], amountKinds = [] }: {
  workRequestId: string; farmId: string; locale?: Lang;
  allowedKinds?: ("photo" | "quote" | "invoice")[];
  amountKinds?: ("quote" | "invoice")[];
}) {
  const router = useRouter();
  const { close } = useDialogForm();
  const [kind, setKind] = useState<"photo" | "quote" | "invoice">(allowedKinds[0] ?? "photo");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // One id for this capture until it is saved: a retry after a lost answer is the same save.
  const attempt = useRef<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Already uploading: a second submit would upload the same file again.
    if (busy) return;
    const formEl = e.currentTarget;
    const fd = new FormData(formEl);
    fd.set("work_request_id", workRequestId);
    fd.set("kind", kind);
    attempt.current ??= newRequestId();
    fd.set(REQUEST_FIELD, attempt.current);
    // A file still on its way would be sent without it: wait for it, or remove it.
    if (formEl.querySelector("[data-upload-pending]")) { setErr(t("upload.stillSending", locale)); return; }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetchWithTimeout("/api/work/media", { method: "POST", body: fd });
      const result = await res.json();
      if (!res.ok) {
        if (result.stored) {
          const input = formEl.elements.namedItem("file");
          if (input instanceof HTMLInputElement) input.value = "";
          router.refresh();
        }
        setErr(errorMessage(result.error, locale) ?? t("work.mediaError", locale));
        return;
      }
      attempt.current = null;
      formEl.reset();
      router.refresh();
      close();
    } catch {
      setErr(t("work.mediaError", locale));
    } finally {
      setBusy(false);
    }
  }

  const showAmount = (kind === "invoice" || kind === "quote") && amountKinds.includes(kind);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <ReportPending pending={busy} />
      {/* One kind is no choice. */}
      {allowedKinds.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {allowedKinds.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              aria-pressed={kind === k}
              disabled={busy}
              className={chipClass(kind === k, "disabled:opacity-50")}
            >
              {t(`work.kind_${k}`, locale)}
            </button>
          ))}
        </div>
      ) : null}

      {showAmount ? (
        <>
          <Field label={kind === "invoice" ? t("work.invoiceAmount", locale) : t("work.quoteAmount", locale)} htmlFor="wr-amount">
            <Input id="wr-amount" name="amount" type="number" inputMode="decimal" step="0.01" min={0} placeholder="0.00" />
          </Field>
          <Checkbox name="incl_vat" value="1" label={t("work.inclVat", locale)} />
          <Field label={t("work.note", locale)} htmlFor="wr-note">
            <Input id="wr-note" name="note" placeholder={t("work.notePlaceholder", locale)} />
          </Field>
        </>
      ) : null}

      <UploadField
        key={kind}
        locale={locale}
        label={t("work.file", locale)}
        accept={kind === "photo" ? "photo" : "document"}
        capture={kind === "photo"}
        uploadLabel={kind}
        finish="caller"
        scope={`work:${workRequestId}:${kind}`}
        target={{ kind: "work_request", id: workRequestId, farmId }}
        disabled={busy}
      />

      {err ? <p role="alert" className="text-sm text-status-overdue">{err}</p> : null}

      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <Button type="submit" variant="primary" loading={busy}>
          {busy ? t("work.uploading", locale) : t("work.uploadFile", locale)}
        </Button>
      </DialogActions>
    </form>
  );
}
