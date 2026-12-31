/**
 * A vehicle's whole life on its meters. A meter that breaks is replaced, and the new one starts again at (about) nought:
 * the vehicle did not. Dividing everything it ever cost by what the NEW meter says made a quad with a new dashboard cost
 * R12 196,67 an hour (30 Dec 2026); it costs about R100.
 */
export type MeterReplacement = {
  /** The day the new meter went in (YYYY-MM-DD). */
  replaced_on: string;
  /** What the old one read when it came off; null when nobody could read it. */
  previous_reading: number | string | null;
  /** What the new one started at. */
  new_reading: number | string;
};

/** What one replacement takes away from the meter: 1 453 on the old one, 12 on the new one, is 1 441. */
const step = (r: MeterReplacement): number => (r.previous_reading == null ? 0 : Number(r.previous_reading) - Number(r.new_reading));

/** Today's reading with what the replaced meters had counted before it. */
export function lifetimeReading(current: number | null | undefined, replacements: readonly MeterReplacement[]): number | null {
  if (current == null) return null;
  return replacements.reduce((total, r) => total + step(r), current);
}

/**
 * Readings as if one meter had counted all along, so the use of a month in which the meter was replaced is what it was and
 * not a drop from 1 453 to 12. A reading of the day itself belongs to the meter it is nearest to.
 */
export function onOneMeter<T extends { reading: number | string | null; reading_date: string | null }>(
  readings: readonly T[],
  replacements: readonly MeterReplacement[],
): T[] {
  if (!replacements.length) return [...readings];
  return readings.map((row) => {
    if (row.reading == null || !row.reading_date) return row;
    const day = row.reading_date.slice(0, 10);
    const value = Number(row.reading);
    const add = replacements.reduce((total, r) => {
      const fitted = r.replaced_on.slice(0, 10);
      const onNew = day > fitted || (day === fitted && r.previous_reading != null
        && Math.abs(value - Number(r.new_reading)) < Math.abs(value - Number(r.previous_reading)));
      return onNew ? total + step(r) : total;
    }, 0);
    return add ? { ...row, reading: value + add } : row;
  });
}

/** One list per vehicle, from the rows of a whole business. */
export function replacementsByMachine<R extends MeterReplacement & { machine_id: string }>(rows: readonly R[] | null | undefined): Map<string, R[]> {
  const by = new Map<string, R[]>();
  for (const r of rows ?? []) by.set(r.machine_id, [...(by.get(r.machine_id) ?? []), r]);
  return by;
}
