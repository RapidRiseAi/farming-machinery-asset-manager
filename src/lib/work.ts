/**
 * Work-request flow (F12b), shared lifecycle constants + label/badge helpers so the
 * list page, detail page and server actions all agree on the enum values and rendering.
 * The status lifecycle mirrors migration 0310:
 *   requested → viewed → quoted → accepted → in_progress → completed → invoiced → closed
 */
import { t, type Lang } from "@/lib/i18n";

export const WORK_KINDS = ["repair", "service", "quote", "inspection", "parts", "other"] as const;
export const WORK_STATUSES = [
  "requested", "viewed", "quoted", "accepted",
  "in_progress", "completed", "invoiced", "closed",
] as const;
export const WORK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;

export type WorkKind = (typeof WORK_KINDS)[number];
export type WorkStatus = (typeof WORK_STATUSES)[number];
export type WorkPriority = (typeof WORK_PRIORITIES)[number];

export function isWorkKind(v: string): v is WorkKind {
  return (WORK_KINDS as readonly string[]).includes(v);
}
export function isWorkStatus(v: string): v is WorkStatus {
  return (WORK_STATUSES as readonly string[]).includes(v);
}
export function isWorkPriority(v: string): v is WorkPriority {
  return (WORK_PRIORITIES as readonly string[]).includes(v);
}

/**
 * Whose move a request waits for (31 Dec 2026, open request 48). The list was one heap called "In progress", with a
 * request nobody had answered for three weeks and an invoice waiting for a yes side by side.
 */
export type WorkTurn = "yours" | "theirs" | "closed";
export function workTurn(r: { status: string; workshop_id: string | null }, side: "farm" | "contractor"): WorkTurn {
  if (r.status === "closed") return "closed";
  const answer = r.status === "quoted" || r.status === "invoiced";
  if (side === "contractor") return answer ? "theirs" : "yours";
  // Sent to nobody yet: only the farm can choose who gets it.
  return answer || !r.workshop_id ? "yours" : "theirs";
}

/** Asked and not answered: no quote yet, whether it was opened or not. */
export const awaitingAnswer = (status: string) => status === "requested" || status === "viewed";

/** What was asked for: its own short title, else the first words of what was written, else its kind ("Repair"). */
export function workAsked(r: { kind: string; title: string | null; description?: string | null }, locale: Lang): string {
  const title = r.title?.trim();
  if (title) return title;
  const line = (r.description ?? "").trim().split("\n")[0].trim();
  if (!line) return workKindLabel(r.kind, locale);
  if (line.length <= ASKED_LONGEST) return line;
  const cut = line.slice(0, ASKED_LONGEST);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : ASKED_LONGEST)}…`;
}
const ASKED_LONGEST = 100;

export const workKindLabel = (k: string, locale: Lang) => t(`workKind.${k}`, locale);
export const workStatusLabel = (s: string, locale: Lang) => t(`workStatus.${s}`, locale);
export const workPriorityLabel = (p: string, locale: Lang) => t(`workPriority.${p}`, locale);
/** On a chip of its own, where "High" alone does not say what is high. */
export const workPriorityChip = (p: string, locale: Lang) => t(`workPriorityChip.${p}`, locale);

type Tone = "neutral" | "info" | "ok" | "warning" | "danger";

/** Badge tone for a status (traffic-light-ish: closed/complete = ok, invoiced = info…). */
export function workStatusTone(s: string): Tone {
  switch (s) {
    case "closed":
    case "completed":
      return "ok";
    case "invoiced":
    case "accepted":
      return "info";
    case "quoted":
      return "warning";
    case "requested":
    case "viewed":
    case "in_progress":
    default:
      return "neutral";
  }
}

/** Priority tone (urgent = red, high = amber). */
export function workPriorityTone(p: string): Tone {
  switch (p) {
    case "urgent":
      return "danger";
    case "high":
      return "warning";
    default:
      return "neutral";
  }
}
