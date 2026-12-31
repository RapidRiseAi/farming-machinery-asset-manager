/**
 * Alerts that say the same thing, one after another, as one entry (29 Dec 2026, open request 48): six messages in a
 * staff chat were six rows with the same words, and filled a phone's screen. The newest stands for them all, says how
 * many there are, and opening it marks every one of them read.
 */
export type Folded<T> = { first: T; also: T[] };

export function foldRepeats<T>(notes: readonly T[], says: (note: T) => string): Folded<T>[] {
  const out: Folded<T>[] = [];
  let before: string | null = null;
  for (const note of notes) {
    const said = says(note);
    const last = out[out.length - 1];
    if (last && said === before) last.also.push(note);
    else out.push({ first: note, also: [] });
    before = said;
  }
  return out;
}
