"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { t, type Lang } from "@/lib/i18n";
import { preparePhoto } from "@/lib/upload/compress";
import { stableRequestId, uploadFile } from "@/lib/upload/client";
import { errorMessage } from "@/lib/errors";
import { answerFails, ratingMax, isChecklistValueEmpty, type ChecklistFieldType, type FailRule } from "@/lib/checklists";
import { keptKey, keptText, readKept, KEPT_PREFIX } from "@/lib/checklist-kept";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { CheckIcon, ComposeIcon, WarningIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { KeptNote } from "@/components/ui/kept-note";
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
import { figureSent, typedNumber } from "@/lib/typed-number";
import { PhotoAnswer, type TakenPhoto } from "./photo-answer";

export type FormTemplateField = {
  id: string;
  /** The question's row, when it is not `id`: null for one its checklist no longer has (an unfinished one, carried on with). */
  asked_id?: string | null;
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

/** What an unfinished checklist already says, by question. */
export type ChecklistDraft = {
  id: string;
  answers: Record<string, string>;
  notes: Record<string, string>;
  photos: Record<string, { url: string | null; attachmentId: string }>;
  meterReading: string;
  overallNotes: string;
};

const savedPhotos = (draft: ChecklistDraft | undefined): Record<string, TakenPhoto> =>
  Object.fromEntries(Object.entries(draft?.photos ?? {}).map(([question, p]) => [question, {
    preview: p.url, intentId: null, attachmentId: p.attachmentId, percent: 100, code: null, file: null, reduced: false, fullSize: false,
  }]));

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
 * "Finish later" keeps an unfinished one with the vehicle, and `draft` carries on with it, by the same person or another
 * (30 Dec 2026: it could be kept, and never finished). What is typed also stays on the phone until it is saved: the
 * camera or a call often makes Android close the app behind it (lib/checklist-kept.ts).
 *
 * Photos go straight to Storage as they are taken; see onPhoto.
 */
export function ChecklistForm({
  machineId,
  farmId,
  userId,
  meterType,
  templates,
  initialTemplateId,
  asked,
  draft,
  locale,
  canCreateTemplates = true,
  lastReading,
  backHref,
}: {
  machineId: string;
  farmId: string;
  /** Whose answers are kept on this phone: a shared one never shows another person's. */
  userId: string;
  meterType: string;
  templates: FormTemplate[];
  initialTemplateId?: string;
  /** The person came for this one checklist, so another one kept on the phone is not opened instead. */
  asked?: boolean;
  /** The unfinished checklist being carried on with. */
  draft?: ChecklistDraft;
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
  const [answers, setAnswers] = useState<Record<string, string>>(draft?.answers ?? {});
  // Each photo goes straight to Storage under this inspection as soon as it is taken (the
  // upload pipeline): reduced unless kept, checked by the server when the inspection saves.
  const [photos, setPhotos] = useState<Record<string, TakenPhoto>>(() => savedPhotos(draft));
  const instanceId = useRef<string>(draft?.id ?? crypto.randomUUID());
  const [fieldNotes, setFieldNotes] = useState<Record<string, string>>(draft?.notes ?? {});
  const [openNotes, setOpenNotes] = useState<Record<string, boolean>>({});
  /** The figure being typed: judged when it is finished, or "1" of "120" would already be too low. */
  const [typing, setTyping] = useState<string | null>(null);
  const [meterReading, setMeterReading] = useState<string>(draft?.meterReading ?? "");
  const [overallNotes, setOverallNotes] = useState(draft?.overallNotes ?? "");
  /** Which of the two buttons is saving: the pressed one says so. */
  const [submitting, setSubmitting] = useState<"draft" | "completed" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Questions that still need an answer, marked once somebody has tried to finish. */
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  /** "yes" = queued; "photos" = queued, and its photos could not come along. */
  const [queuedOffline, setQueuedOffline] = useState<"no" | "yes" | "photos">("no");

  const template = useMemo(() => templates.find((tpl) => tpl.id === templateId), [templateId, templates]);
  const fields = useMemo(() => [...(template?.fields ?? [])].sort((a, b) => a.sort_order - b.sort_order), [template]);

  // == What is typed stays on the phone until it is saved ==
  const place = keptKey(userId, machineId, draft?.id);
  /** Off until what was kept has been read, and again once the checklist is saved. */
  const keeping = useRef(false);
  /** Answers from before the app was closed are back in the form; `photos`: it had photos too, which are not. */
  const [back, setBack] = useState<{ photos: boolean } | null>(null);
  const photoTaken = Object.values(photos).some((p) => p.file);
  // Before the reading below, so the first pass, with the form still empty, cannot write over what was kept.
  useEffect(() => {
    if (!keeping.current) return;
    const text = keptText({ templateId, answers, notes: fieldNotes, meterReading, overallNotes, photos: photoTaken }, new Date());
    try {
      if (text) window.localStorage.setItem(place, text);
      else window.localStorage.removeItem(place);
    } catch { /* A phone that keeps nothing: the checklist itself still saves. */ }
  }, [place, templateId, answers, fieldNotes, meterReading, overallNotes, photoTaken]);
  useEffect(() => {
    const now = new Date();
    try {
      const kept = readKept(window.localStorage.getItem(place), now);
      if (kept && templates.some((tpl) => tpl.id === kept.templateId) && (!asked || kept.templateId === initialTemplateId)) {
        setTemplateId(kept.templateId);
        setAnswers(kept.answers);
        setFieldNotes(kept.notes);
        setMeterReading(kept.meterReading);
        setOverallNotes(kept.overallNotes);
        setBack({ photos: kept.photos });
      }
      // Yesterday's are cleared away, whoever's they are.
      for (const key of Object.keys(window.localStorage)) {
        if (key.startsWith(KEPT_PREFIX) && !readKept(window.localStorage.getItem(key), now)) window.localStorage.removeItem(key);
      }
    } catch { /* Nothing can be kept on this phone. */ }
    keeping.current = true;
    // Once, when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const forget = () => {
    keeping.current = false;
    try { window.localStorage.removeItem(place); } catch { /* It goes by itself within a day. */ }
  };
  const startOver = () => {
    setAnswers(draft?.answers ?? {});
    setFieldNotes(draft?.notes ?? {});
    setPhotos(savedPhotos(draft));
    setMeterReading(draft?.meterReading ?? "");
    setOverallNotes(draft?.overallNotes ?? "");
    setOpenNotes({});
    setMissing(new Set());
    setError(null);
    setBack(null);
  };

  const questions = fields.filter((f) => f.field_type !== "section_break");
  /** Something is in the box, and it is not a figure. */
  const notAFigure = (f: FormTemplateField) => f.field_type === "number" && (answers[f.id] ?? "").trim() !== "" && typedNumber(answers[f.id]) == null;
  const meterWrong = meterReading.trim() !== "" && typedNumber(meterReading) == null;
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

  async function onPhoto(fieldId: string, file: File, fullSize = false) {
    try {
      const prepared = await preparePhoto(file, fullSize);
      const preview = URL.createObjectURL(prepared.file);
      setMissing((cur) => {
        const next = new Set(cur);
        next.delete(fieldId);
        return next;
      });
      setPhotos((cur) => ({ ...cur, [fieldId]: { preview, intentId: null, attachmentId: null, percent: 0, code: null, file, reduced: prepared.reduced, fullSize } }));
      const outcome = await uploadFile({
        file: prepared.file, mime: prepared.mime, mediaClass: "photo", label: "photo", finish: "caller",
        target: { kind: "checklist_instance", id: instanceId.current, farmId },
        // The same photo at full size is another upload: under one id the server takes it for the smaller one.
        requestId: await stableRequestId(`checklist:${instanceId.current}:${fieldId}${fullSize ? ":original" : ""}`, file),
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
    const v = answers[field.id]?.trim();
    // A figure is kept with a dot, as the rule that reports a problem reads it here and in the database.
    return v ? (field.field_type === "number" ? figureSent(v, 2) : v) : null;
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
    if (status === "draft" && answeredCount === 0 && meterReading.trim() === "" && overallNotes.trim() === "" && !Object.values(fieldNotes).some((n) => n.trim() !== "")) {
      setError(t("checklists.nothingYet", locale));
      return;
    }
    // A yes or no question always wants an answer, so a No is something somebody said; the others only when required. One
    // to finish later may leave them open. A figure that cannot be read is never saved: no rule could judge it.
    const open = fields.filter(
      (f) => notAFigure(f)
        || (status === "completed" && (f.required || f.field_type === "checkbox") && isChecklistValueEmpty(f.field_type, valueText(f), Boolean(photos[f.id]))),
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
    if (meterWrong) {
      setError(`${t("checklists.meterReading", locale)}: ${t("ui.check.number", locale)}`);
      document.getElementById("cl-meter")?.focus();
      return;
    }

    const values: ChecklistValueInput[] = fields.map((f, i) => ({
      template_field_id: f.asked_id === undefined ? f.id : f.asked_id,
      sort_order: i,
      field_type: f.field_type,
      label: f.label,
      value_text: valueText(f),
      notes: fieldNotes[f.id]?.trim() || null,
      photo_data_url: null,
      upload_intent_id: f.field_type === "photo" ? (photos[f.id]?.intentId ?? null) : null,
      attachment_id: f.field_type === "photo" ? (photos[f.id]?.attachmentId ?? null) : null,
    }));
    // Whether FLEETWISE answers, asked once (7 Dec 2026): the phone's own online flag is not
    // trusted, the Android app reports online with no signal at all.
    const reachable = await canReachServer();
    // A photo still on its way, or refused, is said before anything saves.
    const unsent = fields.find((f) => f.field_type === "photo" && photos[f.id] && !photos[f.id].intentId && !photos[f.id].attachmentId);
    if (unsent && reachable) {
      const code = photos[unsent.id]?.code;
      setError(code ? errorMessage(code, locale) ?? t("checklists.photoFailed", locale) : t("upload.stillSending", locale));
      return;
    }

    const payload: ChecklistInstanceInput = {
      machine_id: machineId,
      template_id: template.id || null,
      template_name: template.name,
      status,
      meter_reading: typedNumber(meterReading),
      notes: overallNotes.trim() || null,
      values,
      request_id: requestId.current,
      instance_id: instanceId.current,
      draft_id: draft?.id ?? null,
    };

    // == No signal: keep the inspection ====================================
    // A pre-start check is filled in beside the machine at first light, which is exactly
    // where there is no signal. The answers queue and replay through the same envelope as
    // every other capture (20260920120000), and a failed answer still raises its fault when
    // they land. Two things a queued checklist cannot carry: an unfinished one, to begin or to carry on with (its
    // answers stay on this phone instead, see above), and PHOTOS, because the queue's media path belongs to faults. Both
    // say so rather than failing quietly.
    if (!reachable && (status === "draft" || draft)) {
      setError(t(draft ? "checklists.finishNeedsSignal" : "checklists.draftNeedsSignal", locale));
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
      forget();
      setQueuedOffline(hasPhoto ? "photos" : "yes");
    };
    if (status === "completed" && !reachable && canQueueOffline()) {
      await keepOnPhone();
      return;
    }

    setSubmitting(status);
    try {
      const res = await createChecklistInstance(payload);
      if (res?.error) {
        setError(res.error === "still-saving" ? t("errors.stillSaving", locale) : res.error);
        setSubmitting(null);
        return;
      }
      forget();
      router.refresh();
    } catch (failure) {
      // Saved: the action redirects to the new inspection, and Next rejects the awaited call
      // with that redirect after it has already moved the router there. Not a failure.
      if (isNavigationSignal(failure)) {
        forget();
        return;
      }
      // Not queued here: the save may have landed before the answer was lost, and the queue
      // would not know it for the same inspection. The form keeps every answer to send again.
      if (await canReachServer()) reportClientError(asError(failure), "checklists:save");
      setError(t("checklists.saveFailed", locale));
      setSubmitting(null);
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
      {back ? <KeptNote className="rounded-xl border" onStartOver={startOver} more={back.photos ? t("checklists.keptPhotos", locale) : undefined} /> : null}

      <Card className="flex flex-col gap-3">
        {templates.length > 1 && !draft ? (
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
                        inputMode="decimal"
                        signed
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
                      <PhotoAnswer
                        photo={photo}
                        label={field.label}
                        locale={locale}
                        onFile={(file) => void onPhoto(field.id, file)}
                        onRemove={() => setPhotos((cur) => { const next = { ...cur }; delete next[field.id]; return next; })}
                        onFullSize={(on) => { if (photo?.file) void onPhoto(field.id, photo.file, on); }}
                      />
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

                {isMissing ? <p className="text-sm font-medium text-callout-danger-ink">{t(notAFigure(field) ? "ui.check.number" : "checklists.answerThis", locale)}</p> : null}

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
            hint={lastReading ?? undefined}
            error={meterWrong && typing !== "meter" ? t("ui.check.number", locale) : undefined}
          >
            <Input
              id="cl-meter"
              inputMode="decimal"
              step="0.1"
              value={meterReading}
              onChange={(e) => setMeterReading(e.target.value)}
              onFocus={() => setTyping("meter")}
              onBlur={() => setTyping(null)}
              invalid={meterWrong && typing !== "meter"}
            />
          </Field>
        ) : null}
        <Field label={t("checklists.overallNotes", locale)} htmlFor="cl-notes">
          <Textarea id="cl-notes" rows={2} value={overallNotes} onChange={(e) => setOverallNotes(e.target.value)} spellCheck autoCapitalize="sentences" />
        </Field>
      </Card>

      <Flash tone="error" message={error ?? undefined} />

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button size="lg" loading={submitting === "completed"} disabled={submitting != null} onClick={() => void save("completed")}>
          {submitting === "completed" ? t("checklists.saving", locale) : t("checklists.saveChecklist", locale)}
        </Button>
        <Button size="lg" variant="secondary" loading={submitting === "draft"} disabled={submitting != null} onClick={() => void save("draft")}>
          {submitting === "draft" ? t("checklists.saving", locale) : t("checklists.saveDraft", locale)}
        </Button>
      </div>
    </div>
  );
}
