"use client";

import { useMemo, useState, useRef } from "react";
import { Photo } from "@/components/ui/photo";
import { useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { preparePhoto } from "@/lib/upload/compress";
import { stableRequestId, uploadFile } from "@/lib/upload/client";
import { errorMessage } from "@/lib/errors";
import { ratingMax, isChecklistValueEmpty, type ChecklistFieldType } from "@/lib/checklists";
import { CloseIcon, PlusIcon, ChevronUpIcon, CheckIcon } from "@/components/ui/icons";
import { canQueueOffline, canReachServer, queueMutation } from "@/lib/offline/capture";
import { reportClientError } from "@/lib/client-report";
import { asError, isNavigationSignal } from "@/lib/single-flight";
import { newRequestId } from "@/lib/request-id";
import {
  createChecklistInstance,
  type ChecklistInstanceInput,
  type ChecklistValueInput,
} from "@/app/(app)/machines/[id]/checklists/actions";

export type FormTemplateField = {
  id: string;
  sort_order: number;
  field_type: ChecklistFieldType;
  label: string;
  required: boolean;
  help_text: string | null;
  config: Record<string, unknown> | null;
};

export type FormTemplate = {
  id: string;
  name: string;
  description: string | null;
  fields: FormTemplateField[];
};

/**
 * Checklist fill renderer (mirrors TJ-autovault's inspection-report-form-renderer):
 * pick a template, answer each field by its type (checkbox / text / number / photo /
 * rating / section break), attach an optional per-field note, then save. Photo fields
 * are compressed client-side and ferried to the save action as base64 data URLs.
 */
export function ChecklistForm({
  machineId,
  farmId,
  meterType,
  currentReading,
  templates,
  initialTemplateId,
  locale,
  canCreateTemplates = true,
}: {
  machineId: string;
  farmId: string;
  meterType: string;
  currentReading: number | null;
  templates: FormTemplate[];
  initialTemplateId?: string;
  locale: Lang;
  /** Owners, managers and mechanics make checklists; a driver is told whom to ask instead. */
  canCreateTemplates?: boolean;
}) {
  const router = useRouter();
  const [templateId, setTemplateId] = useState(initialTemplateId ?? templates[0]?.id ?? "");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // Each photo goes straight to Storage under this inspection as soon as it is taken (the
  // upload pipeline): reduced unless kept, checked by the server when the inspection saves.
  const [photos, setPhotos] = useState<Record<string, { preview: string; intentId: string | null; percent: number; code: string | null }>>({});
  const [keepOriginal, setKeepOriginal] = useState(false);
  const instanceId = useRef(crypto.randomUUID());
  const [fieldNotes, setFieldNotes] = useState<Record<string, string>>({});
  const [openNotes, setOpenNotes] = useState<Record<string, boolean>>({});
  const [meterReading, setMeterReading] = useState<string>(currentReading != null ? String(currentReading) : "");
  const [overallNotes, setOverallNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** "yes" = queued; "photos" = queued, and its photos could not come along. */
  const [queuedOffline, setQueuedOffline] = useState<"no" | "yes" | "photos">("no");

  const template = useMemo(() => templates.find((tpl) => tpl.id === templateId), [templateId, templates]);
  const fields = useMemo(() => [...(template?.fields ?? [])].sort((a, b) => a.sort_order - b.sort_order), [template]);

  const inputCls = "rounded-lg border border-sand-300 px-3 py-2 text-sm";

  async function onPhoto(fieldId: string, file: File | undefined) {
    if (!file) return;
    try {
      const prepared = await preparePhoto(file, keepOriginal);
      const preview = URL.createObjectURL(prepared.file);
      setPhotos((cur) => ({ ...cur, [fieldId]: { preview, intentId: null, percent: 0, code: null } }));
      const outcome = await uploadFile({
        file: prepared.file, mime: prepared.mime, mediaClass: "photo", label: "photo", finish: "caller",
        target: { kind: "checklist_instance", id: instanceId.current, farmId },
        requestId: await stableRequestId(`checklist:${instanceId.current}:${fieldId}`, file),
        onProgress: (p) => setPhotos((cur) => cur[fieldId]?.preview === preview
          ? { ...cur, [fieldId]: { ...cur[fieldId], percent: p.total ? Math.round((p.sent / p.total) * 100) : 0 } } : cur),
      });
      setPhotos((cur) => cur[fieldId]?.preview === preview
        ? { ...cur, [fieldId]: { ...cur[fieldId], intentId: outcome.ok ? outcome.intentId : null, code: outcome.ok ? null : outcome.code } } : cur);
    } catch {
      setError(t("checklists.photoFailed", locale));
    }
  }

  // Serialize a field's answer to value_text for the save payload.
  function valueText(field: FormTemplateField): string | null {
    if (field.field_type === "checkbox") return answers[field.id] === "true" ? "true" : "false";
    if (field.field_type === "photo" || field.field_type === "section_break") return null;
    const v = answers[field.id];
    return v != null && v.trim() !== "" ? v.trim() : null;
  }

  // One save at a time, offline queue included: that path never shows a busy button, and
  // two quick taps queued the inspection twice (two sets of defect faults on sync).
  const saving = useRef(false);
  // Kept across failed attempts so a retry is recognised on the server; the page moves to
  // the saved inspection on success, so there is never a second save under one id.
  const requestId = useRef(newRequestId());

  async function save(status: "draft" | "completed") {
    if (saving.current) return;
    saving.current = true;
    try {
      await saveOnce(status);
    } finally {
      saving.current = false;
    }
  }

  async function saveOnce(status: "draft" | "completed") {
    setError(null);
    if (!template) {
      setError(t("checklists.pickTemplate", locale));
      return;
    }
    if (status === "completed") {
      for (const f of fields) {
        if (!f.required) continue;
        const vt = valueText(f);
        if (isChecklistValueEmpty(f.field_type, vt, Boolean(photos[f.id]))) {
          setError(t("checklists.fieldRequired", locale).replace("{field}", f.label));
          return;
        }
      }
    }

    const values: ChecklistValueInput[] = fields.map((f, i) => ({
      template_field_id: f.id,
      sort_order: i,
      field_type: f.field_type,
      label: f.label,
      value_text: valueText(f),
      notes: fieldNotes[f.id]?.trim() || null,
      photo_data_url: null,
      upload_intent_id: f.field_type === "photo" ? (photos[f.id]?.intentId ?? null) : null,
    }));
    // Whether FLEETWISE answers, asked once (7 Dec 2026): the phone's own online flag is not
    // trusted, the Android app reports online with no signal at all.
    const reachable = await canReachServer();
    // A photo still on its way, or refused, is said before anything saves.
    const unsent = fields.find((f) => f.field_type === "photo" && photos[f.id] && !photos[f.id].intentId);
    if (unsent && reachable) {
      const code = photos[unsent.id]?.code;
      setError(code ? errorMessage(code, locale) ?? t("checklists.photoFailed", locale) : t("upload.stillSending", locale));
      return;
    }

    const payload: ChecklistInstanceInput = {
      machine_id: machineId,
      template_id: template.id,
      template_name: template.name,
      status,
      meter_reading: meterReading.trim() !== "" && Number.isFinite(Number(meterReading)) ? Number(meterReading) : null,
      notes: overallNotes.trim() || null,
      values,
      request_id: requestId.current,
      instance_id: instanceId.current,
    };

    // == No signal: keep the inspection ====================================
    // A pre-start check is filled in beside the machine at first light, which is exactly
    // where there is no signal. The answers queue and replay through the same envelope as
    // every other capture (20260920120000), and a failed answer still raises its fault when
    // they land. Two things a queued checklist cannot carry: a DRAFT, which is a local
    // half-finished thing rather than an event, and PHOTOS, because the queue's media path
    // belongs to faults. Both say so rather than failing quietly.
    if (status === "draft" && !reachable) {
      setError(t("checklists.draftNeedsSignal", locale));
      return;
    }
    const keepOnPhone = async () => {
      const hasPhoto = Object.keys(photos).length > 0;
      try {
        await queueMutation({
          type: "submit_checklist",
          scope: "app",
          fields: {
            machine_id: machineId,
            template_id: template.id,
            template_name: template.name,
            meter_reading: payload.meter_reading == null ? "" : String(payload.meter_reading),
            notes: payload.notes ?? "",
            values: JSON.stringify(
              values.map((v) => ({
                template_field_id: v.template_field_id,
                sort_order: v.sort_order,
                field_type: v.field_type,
                label: v.label,
                value_text: v.value_text ?? "",
                notes: v.notes ?? "",
              })),
            ),
          },
        });
      } catch (failure) {
        reportClientError(asError(failure), "checklists:queue");
        setError(t("offline.storageFailed", locale));
        return;
      }
      setQueuedOffline(hasPhoto ? "photos" : "yes");
    };
    if (status === "completed" && !reachable && canQueueOffline()) {
      await keepOnPhone();
      return;
    }

    setSubmitting(true);
    try {
      const res = await createChecklistInstance(payload);
      if (res?.error) {
        setError(res.error === "still-saving" ? t("errors.stillSaving", locale) : res.error);
        setSubmitting(false);
        return;
      }
      router.refresh();
    } catch (failure) {
      // Saved: the action redirects to the new inspection, and Next rejects the awaited call
      // with that redirect after it has already moved the router there. Not a failure.
      if (isNavigationSignal(failure)) return;
      // Not queued here: the save may have landed before the answer was lost, and the queue
      // would not know it for the same inspection. The form keeps every answer to send again.
      if (await canReachServer()) reportClientError(asError(failure), "checklists:save");
      setError(t("checklists.saveFailed", locale));
      setSubmitting(false);
    }
  }

  if (templates.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-sand-300 p-4 text-sm text-sand-600">
        {t(canCreateTemplates ? "checklists.noTemplatesForMachine" : "checklists.noTemplatesAskManager", locale)}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <label className="block text-sm font-medium text-sand-700">
        {t("checklists.template", locale)}
        <select className={`mt-1 w-full ${inputCls}`} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
          {templates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
          ))}
        </select>
      </label>
      {template?.description ? <p className="text-sm text-sand-500">{template.description}</p> : null}

      {fields.length === 0 ? (
        <p className="rounded-lg border border-dashed border-sand-300 p-4 text-sm text-sand-600">{t("checklists.templateNoFields", locale)}</p>
      ) : null}

      <div className="flex flex-col gap-4">
        {fields.map((field) => {
          if (field.field_type === "section_break") {
            return (
              <div key={field.id} className="border-l-4 border-brand-500 bg-sand-50 px-3 py-2">
                <p className="text-sm font-semibold uppercase tracking-wide text-sand-700">{field.label}</p>
              </div>
            );
          }
          const noteOpen = openNotes[field.id] || (fieldNotes[field.id] ?? "").trim() !== "";
          return (
            <div key={field.id} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-sand-800">
                  {field.label}
                  {field.required ? <span className="text-status-overdue"> *</span> : null}
                </span>
                <button
                  type="button"
                  className="focus-ring inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-lg border border-sand-300 px-3 text-xs font-medium text-sand-600 sm:min-h-[36px]"
                  onClick={() => setOpenNotes((cur) => ({ ...cur, [field.id]: !noteOpen }))}
                >
                  {noteOpen ? <ChevronUpIcon /> : <PlusIcon />}
                  {noteOpen ? t("checklists.hideNote", locale) : t("checklists.addNote", locale)}
                </button>
              </div>
              {field.help_text ? <p className="text-xs text-sand-500">{field.help_text}</p> : null}

              {field.field_type === "checkbox" ? (
                <label className="flex items-center gap-2 text-sm text-sand-700">
                  <input
                    type="checkbox"
                    className="h-5 w-5 rounded border-sand-300"
                    checked={answers[field.id] === "true"}
                    onChange={(e) => setAnswers((cur) => ({ ...cur, [field.id]: e.target.checked ? "true" : "false" }))}
                  />
                  {answers[field.id] === "true" ? t("common.yes", locale) : t("common.no", locale)}
                </label>
              ) : null}

              {field.field_type === "text" ? (
                <textarea
                  className={`w-full ${inputCls}`}
                  rows={2}
                  value={answers[field.id] ?? ""}
                  onChange={(e) => setAnswers((cur) => ({ ...cur, [field.id]: e.target.value }))}
                  spellCheck
                  autoCapitalize="sentences"
                />
              ) : null}

              {field.field_type === "number" ? (
                <input
                  type="number"
                  inputMode="decimal"
                  className={`w-full ${inputCls}`}
                  value={answers[field.id] ?? ""}
                  onChange={(e) => setAnswers((cur) => ({ ...cur, [field.id]: e.target.value }))}
                />
              ) : null}

              {field.field_type === "rating" ? (
                <div className="flex flex-wrap gap-1.5">
                  {Array.from({ length: ratingMax(field.config) }, (_, n) => n + 1).map((n) => {
                    const active = Number(answers[field.id]) === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        aria-pressed={active}
                        className={`focus-ring h-9 w-9 rounded-lg border text-sm font-semibold ${active ? "border-brand-600 bg-brand-600 text-white" : "border-sand-300 text-sand-700 hover:bg-sand-50"}`}
                        onClick={() => setAnswers((cur) => ({ ...cur, [field.id]: String(n) }))}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {field.field_type === "photo" ? (
                <div className="flex flex-wrap items-center gap-3">
                  {photos[field.id] ? (
                    <span className="relative">
                      {/* A local object URL, but it still needs a reserved box -
                          without one the form jumps as the preview appears. */}
                      <Photo src={photos[field.id].preview} alt={field.label} size="thumb" priority className="h-20 w-20 rounded-lg ring-1 ring-sand-200" />
                      {/* Was a 24px icon-only "✕". Both halves of the house rule were
                          broken: under the 48px floor, and a glyph with no word. */}
                      <button
                        type="button"
                        className="focus-ring absolute -right-1 -top-1 inline-flex min-h-[48px] items-center gap-1 rounded-full bg-sand-800 px-3 text-xs font-medium text-white sm:min-h-[32px]"
                        onClick={() => setPhotos((cur) => { const n = { ...cur }; delete n[field.id]; return n; })}
                      >
                        <CloseIcon />
                        {t("checklists.removePhoto", locale)}
                      </button>
                    </span>
                  ) : null}
                  {photos[field.id] ? (
                    <p role="status" className="text-xs text-sand-600">
                      {photos[field.id].code
                        ? errorMessage(photos[field.id].code, locale)
                        : photos[field.id].intentId
                          ? t("upload.done", locale)
                          : t("upload.sending", locale).replace("{percent}", String(photos[field.id].percent))}
                    </p>
                  ) : (
                    <label className="flex items-center gap-2 text-xs text-sand-600">
                      <input type="checkbox" checked={keepOriginal} onChange={(e) => setKeepOriginal(e.target.checked)} className="h-4 w-4 rounded border-sand-300" />
                      {t("upload.keepOriginal", locale)}
                    </label>
                  )}
                  {/* The camera, or a photo already on the phone (7 Dec 2026): with `capture` alone
                      the only way in was the camera. */}
                  <label className="focus-ring inline-flex min-h-[48px] cursor-pointer items-center gap-1.5 rounded-lg border border-sand-300 px-3 text-sm font-medium text-sand-700 focus-within:ring-2 focus-within:ring-brand-600 hover:bg-sand-50 sm:min-h-[40px]">
                    {photos[field.id] ? t("checklists.retakePhoto", locale) : t("checklists.takePhoto", locale)}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="sr-only"
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onPhoto(field.id, f); }}
                    />
                  </label>
                  <label className="focus-ring inline-flex min-h-[48px] cursor-pointer items-center gap-1.5 rounded-lg border border-sand-300 px-3 text-sm font-medium text-sand-700 focus-within:ring-2 focus-within:ring-brand-600 hover:bg-sand-50 sm:min-h-[40px]">
                    {t("upload.choosePhoto", locale)}
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onPhoto(field.id, f); }}
                    />
                  </label>
                </div>
              ) : null}

              {noteOpen ? (
                <textarea
                  className={`w-full ${inputCls}`}
                  rows={2}
                  placeholder={t("checklists.notePlaceholder", locale)}
                  value={fieldNotes[field.id] ?? ""}
                  onChange={(e) => setFieldNotes((cur) => ({ ...cur, [field.id]: e.target.value }))}
                  spellCheck
                  autoCapitalize="sentences"
                />
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 border-t border-sand-100 pt-3 sm:grid-cols-2">
        {meterType !== "none" ? (
          <label className="block text-sm font-medium text-sand-700">
            {t("checklists.meterReading", locale)} ({meterType})
            <input
              type="number"
              inputMode="decimal"
              className={`mt-1 w-full ${inputCls}`}
              value={meterReading}
              onChange={(e) => setMeterReading(e.target.value)}
            />
          </label>
        ) : null}
        <label className="block text-sm font-medium text-sand-700 sm:col-span-2">
          {t("checklists.overallNotes", locale)}
          <textarea
            className={`mt-1 w-full ${inputCls}`}
            rows={2}
            value={overallNotes}
            onChange={(e) => setOverallNotes(e.target.value)}
            spellCheck
            autoCapitalize="sentences"
          />
        </label>
      </div>

      {error ? <p className="text-sm text-status-overdue">{error}</p> : null}

      {/* Held on the device. It says so plainly, and says what could not come with it,
          rather than letting somebody walk away believing the photo went too. */}
      {queuedOffline !== "no" ? (
        <p role="status" className="flex items-start gap-2 text-sm font-medium text-status-due">
          <CheckIcon />
          <span>
            {t("offline.savedOffline", locale)}
            {queuedOffline === "photos" ? ` ${t("checklists.offlineNoPhotos", locale)}` : ""}
          </span>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void save("completed")}
          className="focus-ring rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {submitting ? t("checklists.saving", locale) : t("checklists.saveChecklist", locale)}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void save("draft")}
          className="focus-ring rounded-lg border border-sand-300 px-4 py-2 text-sm font-medium text-sand-700 hover:bg-sand-50 disabled:opacity-50"
        >
          {t("checklists.saveDraft", locale)}
        </button>
      </div>
    </div>
  );
}
