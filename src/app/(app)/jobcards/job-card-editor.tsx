"use client";

import { useEffect, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogPair } from "@/components/ui/dialog-form";
import { Button } from "@/components/ui/button";
import { typedNumber } from "@/lib/typed-number";
import { completeJobCard, saveJobCard } from "./actions";

export type JobDraft = {
  date_in: string; date_out: string; meter_reading: string;
  reported_problem: string; diagnosis: string; work_performed: string; recommendations: string;
};
type Part = keyof JobDraft;
type Section = "intake" | "work" | "done";

const FIELDS: Record<Section, Part[]> = {
  intake: ["date_in", "reported_problem"],
  work: ["diagnosis", "work_performed", "recommendations"],
  done: ["work_performed", "date_out", "meter_reading", "recommendations"],
};

/** Whether a box says what the card says: "4 806,50" is the same reading as "4 806,5". */
const same = (part: Part, a: string, b: string) => a.trim() === b.trim() || (part === "meter_reading" && typedNumber(a) === typedNumber(b));

/**
 * One part of a job card, written in a pop-up: what was wrong, what was done, or all that finishing it asks for (`done`,
 * 30 Dec 2026). What is typed stays on this phone until the card says the same.
 */
export function JobCardEditor({
  id, actorId, updatedAt, meterType, meterRequired = false, lastReading, today, started = false, note, locale, initial, section,
}: {
  id: string;
  actorId: string;
  updatedAt: string;
  meterType: string;
  /** A service cannot be finished without the reading it was done at. */
  meterRequired?: boolean;
  /** "Last reading: 4 806 h, on 2 Dec 2026", under the box. */
  lastReading?: string | null;
  /** The day it goes out unless somebody says otherwise. */
  today: string;
  /** Work has begun, so it is here: until then the day may be the one it is booked in for. */
  started?: boolean;
  /** Something to know before finishing: no service task is ticked. */
  note?: string;
  locale: Lang;
  initial: JobDraft;
  section: Section;
}) {
  const key = `fleetwise:jobcard-draft:${actorId}:${id}:${section}`;
  const baseline = JSON.stringify(initial);
  const [form, setForm] = useState(initial);
  const [restored, setRestored] = useState(false);
  const [conflictingDraft, setConflictingDraft] = useState<JobDraft | null>(null);

  useEffect(() => {
    setForm(JSON.parse(baseline) as JobDraft);
    setRestored(false);
    setConflictingDraft(null);
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const saved = JSON.parse(raw) as { baseline?: string; updatedAt?: string; fields?: JobDraft };
      if (!saved.fields) {
        localStorage.removeItem(key);
        return;
      }
      const current = JSON.parse(baseline) as JobDraft;
      // Clear only once this section's submitted values are visible on the server.
      if (FIELDS[section].every((part) => same(part, saved.fields![part] ?? "", current[part]))) {
        localStorage.removeItem(key);
        return;
      }
      if (saved.baseline !== baseline) {
        setConflictingDraft(saved.fields);
        return;
      }
      setForm(saved.fields);
      setRestored(true);
    } catch { /* Device storage may be unavailable. */ }
  }, [baseline, key, section, updatedAt]);

  const keep = (fields: JobDraft) => {
    try {
      localStorage.setItem(key, JSON.stringify({ baseline, updatedAt, fields }));
    } catch { /* Saving to the server remains available. */ }
  };
  const set = (part: Part, value: string) => {
    const next = { ...form, [part]: value };
    setForm(next);
    keep(next);
  };
  const dirty = JSON.stringify(form) !== baseline;
  const dateOut = form.date_out || today;
  const dayOut = (
    <Field label={t("jobcards.wentOut", locale)} htmlFor="jc-dateout" required>
      <Input id="jc-dateout" name="date_out" type="date" required min={form.date_in || undefined} max={today} value={dateOut} onChange={(e) => set("date_out", e.target.value)} />
    </Field>
  );
  const watch = (
    <Field label={t("jobcards.qWatch", locale)} htmlFor="jc-rec" hint={t("jobcards.qWatchHint", locale)}>
      <Textarea id="jc-rec" name="recommendations" rows={2} value={form.recommendations} onChange={(e) => set("recommendations", e.target.value)} />
    </Field>
  );
  const did = (
    <Field label={t("jobcards.qDid", locale)} htmlFor="jc-work" hint={t("jobcards.qDidHint", locale)} required={section === "done"}>
      <Textarea id="jc-work" name="work_performed" rows={4} required={section === "done"} value={form.work_performed} onChange={(e) => set("work_performed", e.target.value)} />
    </Field>
  );

  return (
    // The day shown by itself is what is sent, so the draft holds it too and clears once the card says the same.
    <form action={section === "done" ? completeJobCard : saveJobCard} onSubmit={() => (section === "done" ? keep({ ...form, date_out: dateOut }) : undefined)} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="section" value={section} />
      <input type="hidden" name="updated_at" value={updatedAt} />
      {restored ? <p role="status" className="text-sm text-sand-600">{t("jobcards.draftRestored", locale)}</p> : null}
      {conflictingDraft ? (
        <div role="status" className="rounded-xl bg-callout-warn-bg p-3">
          <p className="mb-2 text-sm text-sand-900">{t("jobcards.workflow.draftConflict", locale)}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => { setForm(conflictingDraft); setConflictingDraft(null); setRestored(true); }}>{t("jobcards.workflow.useDraft", locale)}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { try { localStorage.removeItem(key); } catch { /* ignore */ } setConflictingDraft(null); }}>{t("jobcards.workflow.keepSaved", locale)}</Button>
          </div>
        </div>
      ) : null}
      {note ? <p className="rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm text-sand-900">{note}</p> : null}
      <DialogFields columns={1}>
        {section === "intake" ? (
          <>
            <Field label={t("jobcards.qWrong", locale)} htmlFor="jc-reported" hint={t("jobcards.qWrongHint", locale)}>
              <Textarea id="jc-reported" name="reported_problem" rows={4} value={form.reported_problem} onChange={(e) => set("reported_problem", e.target.value)} />
            </Field>
            <Field label={t(started ? "jobcards.cameIn" : "jobview.new.day", locale)} htmlFor="jc-datein" hint={started ? undefined : t("jobview.new.dayHint", locale)} required>
              <Input id="jc-datein" name="date_in" type="date" required max={started ? today : undefined} value={form.date_in} onChange={(e) => set("date_in", e.target.value)} />
            </Field>
          </>
        ) : section === "work" ? (
          <>
            <Field label={t("jobcards.qFound", locale)} htmlFor="jc-diag" hint={t("jobcards.qFoundHint", locale)}>
              <Textarea id="jc-diag" name="diagnosis" rows={3} value={form.diagnosis} onChange={(e) => set("diagnosis", e.target.value)} />
            </Field>
            {did}
            {watch}
          </>
        ) : (
          <>
            {did}
            {meterType === "none" ? dayOut : (
              <DialogPair>
                {dayOut}
                <Field label={`${t("jobcards.meterReading", locale)} (${t(`format.unit.${meterType}`, locale)})`} htmlFor="jc-meter" hint={lastReading ?? undefined} required={meterRequired}>
                  <Input id="jc-meter" name="meter_reading" type="number" min="0" inputMode="decimal" step="0.1" required={meterRequired} value={form.meter_reading} onChange={(e) => set("meter_reading", e.target.value)} />
                </Field>
              </DialogPair>
            )}
            {watch}
          </>
        )}
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel", locale)} note={dirty && section !== "done" ? t("jobcards.unsaved", locale) : undefined}>
        <SubmitButton variant="primary" disabled={!!conflictingDraft}>{t(section === "done" ? "jobcards.jobDone" : "common.save", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
