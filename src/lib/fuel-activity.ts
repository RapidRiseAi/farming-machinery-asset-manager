import { wordsFound } from "./search-words";

/**
 * Every litre that moved, as one list: what came in, went out, was filled on a card, moved between tanks or was measured.
 *
 * Five lists read apart, each cut at the newest rows. Pure: which rows a page of them shows.
 */

export const FUEL_RECORD_KINDS = ["in", "out", "card", "move", "dip"] as const;
export type FuelRecordKind = (typeof FUEL_RECORD_KINDS)[number];

export type FuelRecord = {
  kind: FuelRecordKind;
  id: string;
  /** yyyy-mm-dd, and when it was written down, for the order within a day. */
  date: string;
  made: string;
  /** The tanks it touched. */
  tanks: readonly string[];
  /** What a search looks through. */
  words: readonly (string | null | undefined)[];
};

/** Newest first; within a day by when it was written down. */
export function newestFirst(a: FuelRecord, b: FuelRecord): number {
  return b.date.localeCompare(a.date) || b.made.localeCompare(a.made) || b.id.localeCompare(a.id);
}

/**
 * The lists as one, down to the day where every one of them is whole: a list that was cut at `cap` rows says nothing
 * about the days before its oldest, and its own oldest day may be cut through the middle.
 */
export function mergeRecords<T extends FuelRecord>(lists: readonly { rows: readonly T[]; cap: number }[]): { rows: T[]; cut: boolean } {
  let from = "";
  for (const { rows, cap } of lists) {
    if (rows.length < cap || rows.length === 0) continue;
    const oldest = rows.reduce((d, r) => (r.date < d ? r.date : d), rows[0].date);
    if (oldest > from) from = oldest;
  }
  const all = lists.flatMap((l) => l.rows).sort(newestFirst);
  return from ? { rows: all.filter((r) => r.date > from), cut: true } : { rows: all, cut: false };
}

/** The rows that match: one kind, one tank, and every word of the search somewhere in the row. */
export function matchingRecords<T extends FuelRecord>(rows: readonly T[], by: { kind?: string; tank?: string; q?: string }): T[] {
  return rows.filter((r) => {
    if (by.kind && r.kind !== by.kind) return false;
    if (by.tank && !r.tanks.includes(by.tank)) return false;
    return wordsFound(by.q, r.words);
  });
}
