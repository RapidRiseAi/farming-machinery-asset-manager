/**
 * What the calendar's "Show" can keep in sight (28 Dec 2026, open request 48): the kinds a person thinks of together.
 * On its own, with only types imported, because the board and the choice run in the browser.
 */
import type { CalendarKind } from "@/lib/calendar";

export const SHOW_GROUPS = ["work", "trips", "papers", "money", "tasks"] as const;
export type ShowGroup = (typeof SHOW_GROUPS)[number];

export const GROUP_OF: Record<CalendarKind, ShowGroup> = {
  service_due: "work",
  job_card: "work",
  work_request: "work",
  trip: "trips",
  licence: "papers",
  driver_document: "papers",
  contract_notice: "papers",
  contract_end: "papers",
  warranty_end: "papers",
  fine_deadline: "papers",
  finance_instalment: "money",
  invoice_due: "money",
  task: "tasks",
};

/** `?show=` in the address: a group, or null for everything. */
export function showGroup(value: string | null | undefined): ShowGroup | null {
  return (SHOW_GROUPS as readonly string[]).includes(value ?? "") ? (value as ShowGroup) : null;
}

/** Fewer things than this are read faster than they are filtered. */
const SHOW_FROM = 12;

/** The groups worth offering: none on a calendar with little on it, or with one group only. */
export function groupsToOffer(kinds: readonly CalendarKind[], chosen: ShowGroup | null): ShowGroup[] {
  const there = new Set(kinds.map((k) => GROUP_OF[k]));
  if (chosen) there.add(chosen);
  else if (kinds.length < SHOW_FROM || there.size < 2) return [];
  return SHOW_GROUPS.filter((g) => there.has(g));
}
