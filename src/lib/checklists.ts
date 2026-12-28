// Shared checklist model + helpers (feature F11). Pure TypeScript, no server-only
// imports, so it is safe in both server pages and client islands (the template
// builder + the fill renderer), keeping the SQL field-type model and the UI in step.

import { t, type Lang } from "@/lib/i18n";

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
 * the attachment, so they render null here; section breaks have no value.
 */
export function formatChecklistValue(
  fieldType: ChecklistFieldType,
  valueText: string | null,
  locale: Lang,
): string {
  if (fieldType === "section_break" || fieldType === "photo") return "";
  if (valueText == null || valueText === "") return "-";
  if (fieldType === "checkbox") {
    return valueText === "true"
      ? t("common.yes", locale)
      : valueText === "false"
        ? t("common.no", locale)
        : "-";
  }
  if (fieldType === "rating") return valueText;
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
 * checklist of the same name and type; without a business (Rapid Rise, a partner) nothing is.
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
  return templates.filter((t) => t.farm_id !== null || !own.has(key(t)));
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
