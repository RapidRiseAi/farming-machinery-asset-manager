// Adding several parts in one go (28 Dec 2026, open request 46: "if you choose add part there should be the option to
// add another ... fast and easy ... to add more than one"). The Add part form holds one row per part (part number,
// description, category, price) and posts them side by side; these turn the post into rows and decide which to keep.

export type PartRow = { part_no: string; description: string | null; category: string | null; cost: string | null };

/** The most rows one save takes: an invoice's worth, never a whole catalogue in one request. */
export const MAX_PART_ROWS = 100;

/** Part numbers compare without case or spaces: "re 504836" is RE504836. */
export const partKey = (partNo: string) => partNo.replace(/\s+/g, "").toLowerCase();

const clean = (value: FormDataEntryValue | undefined): string | null => {
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? null : text;
};

/** The rows as posted, in order; a row with no part number is a row left blank and is dropped. */
export function partRowsFrom(form: { getAll(name: string): FormDataEntryValue[] }): PartRow[] {
  const nos = form.getAll("part_no");
  const descriptions = form.getAll("description");
  const categories = form.getAll("category");
  const costs = form.getAll("typical_cost");
  const rows: PartRow[] = [];
  for (let i = 0; i < nos.length && rows.length < MAX_PART_ROWS; i++) {
    const partNo = clean(nos[i]);
    if (!partNo) continue;
    rows.push({ part_no: partNo.slice(0, 80), description: clean(descriptions[i])?.slice(0, 200) ?? null, category: clean(categories[i])?.slice(0, 80) ?? null, cost: clean(costs[i]) });
  }
  return rows;
}

/**
 * Which rows to add: never a part number already in the catalogue, never one twice in the same save (the first one
 * stays). The rest are counted as skipped, so the person is told rather than left wondering.
 */
export function planPartRows(rows: PartRow[], existing: string[]): { keep: PartRow[]; skipped: number } {
  const seen = new Set(existing.map(partKey));
  const keep: PartRow[] = [];
  let skipped = 0;
  for (const row of rows) {
    const k = partKey(row.part_no);
    if (!k || seen.has(k)) {
      skipped++;
      continue;
    }
    seen.add(k);
    keep.push(row);
  }
  return { keep, skipped };
}
