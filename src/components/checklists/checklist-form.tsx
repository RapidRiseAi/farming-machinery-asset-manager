"use client";

import { useMemo, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { preparePhoto } from "@/lib/upload/compress";
import { stableRequestId, uploadFile } from "@/lib/upload/client";
import { errorMessage } from "@/lib/errors";
import { answerFails, ratingMax, isChecklistValueEmpty, type ChecklistFieldType, type FailRule } from "@/lib/checklists";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/components/ui/cn";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { CameraIcon, CheckIcon, ComposeIcon, WarningIcon, PictureIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Photo } from "@/components/ui/photo";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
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
} & FailRule;

export type FormTemplate = {
  id: string;
  name: string;
  description: string | null;
  fields: FormTemplateField[];
};

/**
 * Yes or No, and a score: one row of equal keys, 48px under a thumb. The chosen one is green with a tick, or red with a
 * warning when that answer means something is wrong.
 */
const keyClass = (on: boolean, wrong: boolean) =>
  cn(
    "focus-ring inline-flex min-h-[48px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border px-2 text-base font-semibold transition-colors",
    !on
      ? "border-sand-300 bg-surface text-ink hover:bg-surface-hover"
      : wrong
        ? "border-callout-danger-ink bg-callout-danger-bg text-callout-danger-ink"
        : "border-brand-600 bg-brand-tint text-brand-ink",
  );

/**
 * Filling in a checklist: each question answered in its own kind (yes or no, words, a number, a score, a photo), with a
 * note if there is something to say, then saved.
 *
 * Rebuilt on 28 December 2026 (open request 48). A yes or no question was a small tick box that said "No" until it was
 * ticked, so a question nobody looked at was saved as a No and could report a problem that was never there. Both answers
 * are now keys of their own, every yes or no question wants one before a checklist is finished, and a question that was
 * missed is marked and brought into view.
 *
 * An answer that means something is wrong asks for the words at once: they become the problem's own ("Oil level: down to
 * the last mark"). The note was behind a button under every question, so problems arrived with only the question in them.
 * For every other question a note is a small pen beside the answer.
 *
 * Photos go straight to Storage as they are taken; see onPhoto.
 */
export function ChecklistForm({
  machineId,
  farmId,
  meterType,
  templates,
  initialTemplateId,
  locale,
  canCreateTemplates = true,
  lastReading,
  backHref,
}: {
  machineId: string;
  farmId: string;
  meterType: string;
  templates: FormTemplate[];
  initialTemplateId?: string;
  locale: Lang;
  /** Owners, managers and mechanics make checklists; a driver is told whom to ask instead. */
  canCreateTemplates?: boolean;
  /** The meter's last reading in words ("45 210 km"), shown under the box: a reading already in it was saved unread. */
  lastReading?: string | null;
  /** Where "Done" goes after a checklist was kept on the phone. */
  backHref: string;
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
  /** The figure being typed: judged when it is finished, or "1" of "120" would already be too low. */
  const [typing, setTyping] = useState<string | null>(null);
  const [meterReading, setMeterReading] = useState<string>("");
  const [overallNotes, setOverallNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Questions that still need an answer, marked once somebody has tried to finish. */
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  /** "yes" = queued; "photos" = queued, and its photos could not come along. */
  const [queuedOffline, setQueuedOffline] = useState<"no" | "yes" | "photos">("no");

  const template = useMemo(() => templates.find((tpl) => tpl.id === templateId), [templateId, templates]);
  const fields = useMemo(() => [...(template?.fields ?? [])].sort((a, b) => a.sort_order - b.sort_order), [template]);

  const questions = fields.filter((f) => f.field_type !== "section_break");
  const answeredCount = questions.filter((f) => !isChecklistValueEmpty(f.field_type, valueText(f), Boolean(photos[f.id]))).length;

  const answer = (id: string, value: string) => {
    setAnswers((cur) => ({ ...cur, [id]: value }));
    setMissing((cur) => {
      if (!cur.has(id)) return cur;
      const next = new Set(cur);
      next.delete(id);
      return next;
    });
  };

  async function onPhoto(fieldId: string, file: File | undefined) {
    if (!file) return;
    try {
      const prepared = await preparePhoto(file, keepOriginal);
      const preview = URL.createObjectURL(prepared.file);
      setMissing((cur) => {
        const next = new Set(cur);
        next.delete(fieldId);
        return next;
      });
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
    // Not answered stays not answered: it used to be saved as a No.
    if (field.field_type === "checkbox") return answers[field.id] ?? null;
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
      // A yes or no question always wants an answer, so a No is something somebody said; the others only when required.
      const open = fields.filter(
        (f) => (f.required || f.field_type === "checkbox") && isChecklistValueEmpty(f.field_type, valueText(f), Boolean(photos[f.id])),
      );
      setMissing(new Set(open.map((f) => f.id)));
      if (open.length > 0) {
        setError(
          open.length === 1
            ? t("checklists.openOne", locale)
            : t("checklists.openMany", locale).replace("{n}", String(open.length)),
        );
        const first = document.getElementById(`q-${open[0].id}`);
        first?.scrollIntoView({ block: "center", behavior: "smooth" });
        first?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
        return;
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
      <Card>
        <EmptyState title={t(canCreateTemplates ? "checklists.noTemplatesForMachine" : "checklists.noTemplatesAskManager", locale)} />
      </Card>
    );
  }

  // Kept on the phone. The form goes away with it: left open, a second press kept a second copy.
  if (queuedOffline !== "no") {
    return (
      <Card>
        <EmptyState
          icon={<CheckIcon />}
          title={t("offline.savedOffline", locale)}
          hint={queuedOffline === "photos" ? t("checklists.offlineNoPhotos", locale) : undefined}
          action={<Link href={backHref} className={buttonVariants({ variant: "primary" })}>{t("checklists.doneBack", locale)}</Link>}
        />
      </Card>
    );
  }

  const share = questions.length > 0 ? Math.round((answeredCount / questions.length) * 100) : 0;

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        {templates.length > 1 ? (
          <Field label={t("checklists.template", locale)} htmlFor="cl-which">
            <Select id="cl-which" value={templateId} onChange={(e) => { setTemplateId(e.target.value); setMissing(new Set()); setError(null); }}>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
              ))}
            </Select>
          </Field>
        ) : (
          <CardTitle>{template?.name}</CardTitle>
        )}
        {template?.description ? <p className="text-sm text-ink-muted">{template.description}</p> : null}
        {questions.length > 0 ? (
          <div>
            <p className="text-sm font-medium tabular-nums text-ink" role="status">
              {t("checklists.progress", locale).replace("{done}", String(answeredCount)).replace("{total}", String(questions.length))}
            </p>
            <div aria-hidden className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sand-200">
              <div className="h-full rounded-full bg-brand-600 transition-[width]" style={{ width: `${share}%` }} />
            </div>
          </div>
        ) : (
          <p className="text-sm text-ink-muted">{t("checklists.templateNoFields", locale)}</p>
        )}
      </Card>

      {fields.length > 0 ? (
        <Card className="flex flex-col divide-y divide-sand-200">
          {fields.map((field) => {
            if (field.field_type === "section_break") {
              return (
                <h2 key={field.id} className="pb-3 pt-6 text-base font-bold tracking-tight text-ink first:pt-0">
                  <span className="section-mark block">{field.label}</span>
                </h2>
              );
            }
            const wrong = typing !== field.id && answerFails(field, valueText(field));
            const noteOpen = wrong || openNotes[field.id] || (fieldNotes[field.id] ?? "").trim() !== "";
            const labelId = `q-${field.id}-label`;
            const noteId = `q-${field.id}-note`;
            const isMissing = missing.has(field.id);
            const photo = photos[field.id];
            return (
              <div
                key={field.id}
                id={`q-${field.id}`}
                role="group"
                aria-labelledby={labelId}
                className={cn("flex scroll-mt-28 flex-col gap-2.5 py-4 first:pt-0 last:pb-0", isMissing && "-mx-3 rounded-xl bg-callout-danger-bg px-3 first:pt-4 last:pb-4")}
              >
                <div>
                  <p id={labelId} className="text-base font-semibold text-ink">
                    {field.label}
                    {field.required && field.field_type !== "checkbox" ? <span className="text-status-overdue" aria-hidden> *</span> : null}
                  </p>
                  {field.help_text ? <p className="mt-0.5 text-sm text-ink-muted">{field.help_text}</p> : null}
                </div>

                <div className="flex items-end gap-1.5">
                  <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                    {field.field_type === "checkbox" ? (
                      <div className="flex gap-2">
                        {(["true", "false"] as const).map((value) => {
                          const on = answers[field.id] === value;
                          return (
                            <button key={value} type="button" aria-pressed={on} className={keyClass(on, wrong)} onClick={() => answer(field.id, value)}>
                              {on ? (wrong ? <WarningIcon aria-hidden /> : <CheckIcon aria-hidden />) : null}
                              {t(value === "true" ? "common.yes" : "common.no", locale)}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}

                    {field.field_type === "text" ? (
                      <Textarea
                        aria-labelledby={labelId}
                        rows={2}
                        value={answers[field.id] ?? ""}
                        onChange={(e) => answer(field.id, e.target.value)}
                        invalid={isMissing}
                        spellCheck
                        autoCapitalize="sentences"
                      />
                    ) : null}

                    {field.field_type === "number" ? (
                      <Input
                        aria-labelledby={labelId}
                        type="number"
                        inputMode="decimal"
                        value={answers[field.id] ?? ""}
                        onChange={(e) => answer(field.id, e.target.value)}
                        onFocus={() => setTyping(field.id)}
                        onBlur={() => setTyping(null)}
                        invalid={isMissing}
                      />
                    ) : null}

                    {field.field_type === "rating" ? (
                      <div className={ratingMax(field.config) > 6 ? "grid grid-cols-5 gap-2" : "flex gap-2"}>
                        {Array.from({ length: ratingMax(field.config) }, (_, n) => n + 1).map((n) => {
                          const on = Number(answers[field.id]) === n;
                          return (
                            <button key={n} type="button" aria-pressed={on} className={keyClass(on, wrong)} onClick={() => answer(field.id, String(n))}>
                              {n}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}

                    {field.field_type === "photo" ? (
                      <>
                        {photo ? (
                          <div className="flex items-center gap-3">
                            {/* A local object URL, but it still needs a reserved box: without one the form jumps as the
                                preview appears. */}
                            <Photo src={photo.preview} alt={field.label} size="thumb" priority className="h-20 w-20 rounded-xl ring-1 ring-sand-200" />
                            <div className="flex min-w-0 flex-col items-start gap-1.5">
                              <p role="status" className="text-sm text-ink-muted">
                                {photo.code
                                  ? errorMessage(photo.code, locale)
                                  : photo.intentId
                                    ? t("upload.done", locale)
                                    : t("upload.sending", locale).replace("{percent}", String(photo.percent))}
                              </p>
                              <Button variant="ghost" size="sm" onClick={() => setPhotos((cur) => { const n = { ...cur }; delete n[field.id]; return n; })}>
                                {t("checklists.removePhoto", locale)}
                              </Button>
                            </div>
                          </div>
                        ) : null}
                        {/* The camera, or a photo already on the phone (7 Dec 2026): with `capture` alone the only way in
                            was the camera. */}
                        <div className="grid grid-cols-2 gap-2 sm:flex">
                          {([
                            ["camera", photo ? "checklists.retakePhoto" : "checklists.takePhoto"],
                            ["file", "upload.choosePhoto"],
                          ] as const).map(([from, label]) => (
                            <label key={from} className={buttonVariants({ variant: "secondary", className: "cursor-pointer focus-within:ring-2 focus-within:ring-brand-600" })}>
                              {from === "camera" ? <CameraIcon className="shrink-0 text-xl" /> : <PictureIcon className="shrink-0 text-xl" />}
                              {t(label, locale)}
                              <input
                                type="file"
                                accept="image/*"
                                capture={from === "camera" ? "environment" : undefined}
                                className="sr-only"
                                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onPhoto(field.id, f); }}
                              />
                            </label>
                          ))}
                        </div>
                      </>
                    ) : null}
                  </div>
                  {field.field_type === "text" ? null : (
                    <Button
                      variant="icon"
                      className={cn("mb-0.5", noteOpen && "text-brand-ink")}
                      aria-label={`${t("checklists.addNote", locale)}: ${field.label}`}
                      title={t("checklists.addNote", locale)}
                      aria-expanded={noteOpen}
                      onClick={() => {
                        setOpenNotes((cur) => ({ ...cur, [field.id]: true }));
                        document.getElementById(noteId)?.focus();
                      }}
                    >
                      <ComposeIcon />
                    </Button>
                  )}
                </div>

                {isMissing ? <p className="text-sm font-medium text-callout-danger-ink">{t("checklists.answerThis", locale)}</p> : null}

                {noteOpen ? (
                  <Field
                    label={t(wrong ? "checklists.whatIsWrong" : "checklists.notePlaceholder", locale)}
                    hint={wrong ? t("checklists.whatIsWrongHint", locale) : undefined}
                    htmlFor={noteId}
                  >
                    {/* Opened by a tap on the pen, the keyboard comes with it; opened by the answer, it waits for a tap. */}
                    <Textarea
                      id={noteId}
                      rows={2}
                      autoFocus={openNotes[field.id]}
                      value={fieldNotes[field.id] ?? ""}
                      onChange={(e) => setFieldNotes((cur) => ({ ...cur, [field.id]: e.target.value }))}
                      spellCheck
                      autoCapitalize="sentences"
                    />
                  </Field>
                ) : null}
              </div>
            );
          })}
        </Card>
      ) : null}

      <Card className="flex flex-col gap-4">
        {meterType !== "none" ? (
          <Field
            label={`${t("checklists.meterReading", locale)} (${t(`meterType.${meterType}`, locale)})`}
            htmlFor="cl-meter"
            hint={lastReading ? t("checklists.lastReading", locale).replace("{reading}", lastReading) : undefined}
          >
            <Input id="cl-meter" type="number" inputMode="decimal" value={meterReading} onChange={(e) => setMeterReading(e.target.value)} />
          </Field>
        ) : null}
        <Field label={t("checklists.overallNotes", locale)} htmlFor="cl-notes">
          <Textarea id="cl-notes" rows={2} value={overallNotes} onChange={(e) => setOverallNotes(e.target.value)} spellCheck autoCapitalize="sentences" />
        </Field>
        {fields.some((f) => f.field_type === "photo") ? (
          <Checkbox checked={keepOriginal} onChange={(e) => setKeepOriginal(e.target.checked)} label={t("upload.keepOriginal", locale)} />
        ) : null}
      </Card>

      <Flash tone="error" message={error ?? undefined} />

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button size="lg" loading={submitting} onClick={() => void save("completed")}>
          {submitting ? t("checklists.saving", locale) : t("checklists.saveChecklist", locale)}
        </Button>
        <Button size="lg" variant="secondary" disabled={submitting} onClick={() => void save("draft")}>
          {t("checklists.saveDraft", locale)}
        </Button>
      </div>
    </div>
  );
}
