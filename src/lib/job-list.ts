/**
 * The job card list as people think of it (30 Dec 2026, open request 48).
 *
 * The database keeps six states; a person asks three things: what must still be started, what is being worked on, and
 * what is waiting for a yes. "In progress 5" used to hold three nobody had begun.
 */

export const JOB_GROUPS = ["review", "doing", "todo", "done"] as const;
export type JobGroup = (typeof JOB_GROUPS)[number];

/** What a filter shows. A card opened by itself after a failed check is `reported`: not started, like any other. */
export const JOB_SHOWS = {
  open: ["reported", "open"],
  in_progress: ["in_progress"],
  waiting_parts: ["waiting_parts"],
  completed: ["completed"],
  approved: ["approved"],
} as const;
export type JobShow = keyof typeof JOB_SHOWS;

/** The filter in an address; an old link to `reported` shows the ones not started, anything else filters nothing. */
export function jobShow(raw: string | null | undefined): JobShow | undefined {
  if (raw === "reported") return "open";
  return Object.keys(JOB_SHOWS).find((show): show is JobShow => show === raw);
}

export function jobGroup(status: string): JobGroup {
  if (status === "completed") return "review";
  if (status === "approved") return "done";
  return status === "in_progress" || status === "waiting_parts" ? "doing" : "todo";
}

/** What a card is about, in the words somebody wrote: what was wrong, else what was done. */
export function jobWords(card: { reported_problem?: string | null; work_performed?: string | null }): string | null {
  return card.reported_problem?.trim() || card.work_performed?.trim() || null;
}

/**
 * The order for somebody who does the work: their own first, then what nobody has taken, then the rest; within each as
 * the list was. The owner reads it as it comes.
 */
export function minesFirst<T extends { mechanic_user_id: string | null; work_mode: string }>(cards: readonly T[], me: string): T[] {
  const place = (c: T) => (c.mechanic_user_id === me ? 0 : c.work_mode === "internal" && !c.mechanic_user_id ? 1 : 2);
  return cards.map((card, at) => ({ card, at })).sort((a, b) => place(a.card) - place(b.card) || a.at - b.at).map((x) => x.card);
}
