/** Letters as they are typed on any keyboard: no accents, no capitals. "Môreson" is found by "moreson". */
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Whether every word that was typed is somewhere in the texts of one row, in any order. Nothing typed finds everything. */
export function wordsFound(typed: string | null | undefined, texts: readonly (string | null | undefined)[]): boolean {
  const terms = plain(typed ?? "").split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const text = plain(texts.filter(Boolean).join(" "));
  return terms.every((term) => text.includes(term));
}
