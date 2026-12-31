// Shared checklist model + helpers (feature F11). Pure TypeScript, no server-only
// imports, so it is safe in both server pages and client islands (the template
// builder + the fill renderer), keeping the SQL field-type model and the UI in step.

import { t, type Lang } from "@/lib/i18n";
import { figureBox, figureText } from "@/lib/typed-number";
import { starterText } from "@/lib/checklist-starters";

/** The field types a checklist template supports (matches the SQL check in 0290). */
export const CHECKLIST_FIELD_TYPES = [
  "checkbox",
  "text",
  "number",
  "photo",
  "rating",
  "section_break",
] as const;

export type ChecklistFieldType = (typeof CHECKLIST_FIELD_TYPES)[number];

export function isChecklistFieldType(v: string): v is ChecklistFieldType {
  return (CHECKLIST_FIELD_TYPES as readonly string[]).includes(v);
}

export const DEFAULT_RATING_MAX = 5;

/** The 1..N scale of a rating field (defaults to 5). */
export function ratingMax(config: Record<string, unknown> | null | undefined): number {
  const n = Number(config?.max);
  return Number.isFinite(n) && n >= 2 && n <= 10 ? Math.round(n) : DEFAULT_RATING_MAX;
}

/** Translated label for a field type (checklistField.* keys). */
export function fieldTypeLabel(ft: ChecklistFieldType, locale: Lang): string {
  return t(`checklistField.${ft}`, locale);
}

/**
 * Render a stored value_text for display (read-only saved view). Photo values live in
 * the attachment, so they render null here; section breaks have no value. A score says out
 * of how many when its question is known, and a question nobody answered says so.
 */
export function formatChecklistValue(
  fieldType: ChecklistFieldType,
  valueText: string | null,
  locale: Lang,
  asked?: Pick<AskedQuestion, "config"> | null,
): string {
  if (fieldType === "section_break" || fieldType === "photo") return "";
  const none = t("checklists.notAnswered", locale);
  if (valueText == null || valueText === "") return none;
  if (fieldType === "checkbox") {
    return valueText === "true"
      ? t("common.yes", locale)
      : valueText === "false"
        ? t("common.no", locale)
        : none;
  }
  if (fieldType === "number") return figureText(valueText, 3) ?? valueText;
  if (fieldType === "rating" && asked) {
    return t("checklists.ratingOf", locale).replace("{n}", () => valueText).replace("{max}", String(ratingMax(asked.config)));
  }
  return valueText;
}

/** What a question's answer is checked against: the rule its checklist gave it ("report a problem when ..."). */
export type FailRule = { fail_when: string | null; fail_threshold: number | null };

/**
 * Does this answer mean something is wrong? The same test `record_checklist_defects` makes in the database when the
 * checklist is saved (20261211130000), so the form can ask what is wrong while the person is still standing there: their
 * words become the problem's own. A question nobody has answered yet is not wrong yet; the form asks for an answer first.
 */
export function answerFails(rule: FailRule, value: string | null): boolean {
  const said = value?.trim() ?? "";
  if (!rule.fail_when || said === "") return false;
  const yes = ["true", "t", "yes", "1", "on"].includes(said.toLowerCase());
  if (rule.fail_when === "checked") return yes;
  if (rule.fail_when === "unchecked") return !yes;
  if (rule.fail_threshold == null || !/^-?[0-9]+(\.[0-9]+)?$/.test(said)) return false;
  if (rule.fail_when === "below") return Number(said) < Number(rule.fail_threshold);
  if (rule.fail_when === "above") return Number(said) > Number(rule.fail_threshold);
  return false;
}

/** A question as its checklist has it today. */
export type AskedQuestion = FailRule & { id: string; field_type: string; label: string; config: Record<string, unknown> | null };
/** An answer as it was saved: its own words and kind, and which question it was, as far as that is still known. */
export type SavedAnswer = { template_field_id: string | null; field_type: string; label: string };

const sameWords = (label: string) => label.trim().toLocaleLowerCase();

/**
 * The question behind a saved answer: its own, or the one the checklist asks in the same words today. Until 30 December
 * 2026 changing a checklist made all its questions anew, so most answers from before then no longer know theirs, and
 * "Oil level OK: No" stood there as if nothing was the matter.
 */
export function questionOf(answer: SavedAnswer, asked: readonly AskedQuestion[]): AskedQuestion | null {
  const own = answer.template_field_id ? asked.find((q) => q.id === answer.template_field_id) : undefined;
  if (own?.field_type === answer.field_type) return own;
  return asked.find((q) => q.field_type === answer.field_type && sameWords(q.label) === sameWords(answer.label)) ?? null;
}

/**
 * Whether a saved answer means something is wrong: by its question's rule, or because a problem was reported from it when
 * it was saved, whatever the checklist says since. `record_checklist_defects` words such a problem "checklist, question"
 * with the note after it.
 */
export function savedAnswerWrong(
  answer: SavedAnswer & { value_text: string | null },
  asked: readonly AskedQuestion[],
  reported: { template: string; problems: readonly (string | null)[] },
): boolean {
  const question = questionOf(answer, asked);
  if (question && answerFails(question, answer.value_text)) return true;
  const start = `${reported.template}, ${answer.label}`;
  return reported.problems.some((p) => p === start || (p?.startsWith(`${start}: `) ?? false));
}

/** An answer of an unfinished checklist, with what a form needs to carry on from it. */
export type OpenAnswer = SavedAnswer & { id: string; value_text: string | null; notes: string | null; attachment_id: string | null };

/**
 * What an unfinished checklist already says, put to its questions as they are today, so somebody can carry on with it
 * (30 Dec 2026). Without `asked`, for a checklist that was removed in the meantime, every answer is its own question.
 */
export function openAnswers(answers: readonly OpenAnswer[], asked: readonly AskedQuestion[] | null): {
  answers: Record<string, string>;
  notes: Record<string, string>;
  /** The photo that answers a question, by the question. */
  photos: Record<string, string>;
} {
  const found = { answers: {} as Record<string, string>, notes: {} as Record<string, string>, photos: {} as Record<string, string> };
  for (const a of answers) {
    const question = asked ? questionOf(a, asked)?.id : a.id;
    if (!question || a.field_type === "section_break") continue;
    // A figure is kept with a dot and opens the way the app writes figures.
    if (a.value_text) found.answers[question] = a.field_type === "number" ? figureBox(a.value_text) || a.value_text : a.value_text;
    if (a.notes) found.notes[question] = a.notes;
    if (a.attachment_id) found.photos[question] = a.attachment_id;
  }
  return found;
}

/**
 * The checklist a form opens with: the one asked for, else the one this person filled in last on this vehicle, else the
 * one anybody did, else the first (30 Dec 2026: it always opened on the first by name, so a driver chose the daily check
 * again every morning). `last` is newest first.
 */
export function firstChecklist(
  ids: readonly string[],
  want: { asked?: string | null; last: readonly { template_id: string | null; performed_by: string | null }[]; userId: string },
): string | undefined {
  if (want.asked && ids.includes(want.asked)) return want.asked;
  const open = want.last.filter((r) => r.template_id != null && ids.includes(r.template_id));
  return (open.find((r) => r.performed_by === want.userId) ?? open[0])?.template_id ?? ids[0];
}

/** True when a required, non-layout field has no answer (used to gate submit). */
export function isChecklistValueEmpty(
  fieldType: ChecklistFieldType,
  valueText: string | null,
  hasPhoto: boolean,
): boolean {
  if (fieldType === "section_break") return false;
  if (fieldType === "photo") return !hasPhoto;
  return valueText == null || valueText.trim() === "";
}

/**
 * A business's own copy of a FLEETWISE starter checklist replaces the starter in the lists to
 * fill in (15 Dec 2026). A copy keeps the starter's name and vehicle type, so both used to be
 * offered side by side as "Daily pre-use inspection", and on 12 Dec Rivierplaas's driver filled
 * in the starter, which has no fault rules, instead of the business's own copy, which raises a
 * fault for low oil: nothing was raised. A starter (no business) is left out when `farmId` has a
 * checklist of the same name and type, in either language (a copy is made in the person's own); without a business
 * (Rapid Rise, a partner) nothing is.
 */
export function ownCopiesReplaceStarters<T extends { farm_id: string | null; name: string; machine_type: string | null }>(
  templates: T[],
  /** The business whose copies count; "any" for a partner, who works from the businesses' lists
   *  and saw a starter beside the business's own copy (16 Dec 2026). */
  farmId: string | null | "any",
): T[] {
  if (!farmId) return templates;
  const key = (t: T) => `${t.name.trim().toLocaleLowerCase()}|${t.machine_type ?? ""}`;
  const own = new Set(templates.filter((t) => (farmId === "any" ? t.farm_id !== null : t.farm_id === farmId)).map(key));
  return templates.filter((t) => t.farm_id !== null || (!own.has(key(t)) && !own.has(key({ ...t, name: starterText(t.name, "af") }))));
}

/**
 * A partner's checklist the business has not accepted yet is the partner's own (20261216110000):
 * the partner that wrote it fills it in, and the business sees it under "From your partners" to
 * accept or remove, not in its lists to fill in. Accepted, it is everybody's at that business.
 */
export function usableBy<T extends { workshop_id?: string | null; accepted_at?: string | null }>(
  templates: T[],
  /** The viewer's partner business, or null for the business's own people. */
  workshopId: string | null,
): T[] {
  return templates.filter((t) => !t.workshop_id || Boolean(t.accepted_at) || (workshopId != null && t.workshop_id === workshopId));
}

/** True for a partner's checklist the business has not accepted yet. */
export function awaitingAcceptance(t: { workshop_id?: string | null; accepted_at?: string | null }): boolean {
  return Boolean(t.workshop_id) && !t.accepted_at;
}
