/**
 * What somebody has typed into a checklist, kept on the phone until it is saved. On a farm phone the camera, a call or
 * another app often makes Android close FLEETWISE behind it, and twenty answers were gone with it (30 Dec 2026). Pure, so
 * the form and its test read the same rules; the form does the storing.
 */
export type KeptChecklist = {
  /** Which checklist was open: another one asks other questions. */
  templateId: string;
  answers: Record<string, string>;
  notes: Record<string, string>;
  meterReading: string;
  overallNotes: string;
  /** Photos were taken as well. They are not kept, so the person is asked for them again. */
  photos: boolean;
};

/** Older than this it is another check: yesterday's oil level is not today's. */
export const KEPT_HOURS = 24;

/** What every such place starts with, so old ones can be found and cleared away. */
export const KEPT_PREFIX = "fw-checklist:";

/** One place per person, machine and, when one is being finished, checklist: a shared phone never shows another driver's. */
export function keptKey(userId: string, machineId: string, draftId?: string | null): string {
  return `${KEPT_PREFIX}${userId}:${draftId ?? machineId}`;
}

const words = (v: unknown): Record<string, string> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""))
    : {};

function anything(kept: KeptChecklist): boolean {
  return Object.values(kept.answers).some((v) => v.trim() !== "") || Object.values(kept.notes).some((v) => v.trim() !== "")
    || kept.meterReading.trim() !== "" || kept.overallNotes.trim() !== "";
}

/** What to store, or null when there is nothing worth keeping. */
export function keptText(kept: KeptChecklist, now: Date): string | null {
  return anything(kept) ? JSON.stringify({ ...kept, at: now.toISOString() }) : null;
}

/** What was kept, when it is still this check: recent, readable and with something in it. */
export function readKept(raw: string | null, now: Date): (KeptChecklist & { at: string }) | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const at = typeof v.at === "string" ? v.at : "";
    const age = now.getTime() - new Date(at).getTime();
    if (!(age >= 0 && age < KEPT_HOURS * 3_600_000) || typeof v.templateId !== "string") return null;
    const kept = {
      templateId: v.templateId,
      answers: words(v.answers),
      notes: words(v.notes),
      meterReading: typeof v.meterReading === "string" ? v.meterReading : "",
      overallNotes: typeof v.overallNotes === "string" ? v.overallNotes : "",
      photos: v.photos === true,
    };
    return anything(kept) ? { ...kept, at } : null;
  } catch {
    return null;
  }
}
