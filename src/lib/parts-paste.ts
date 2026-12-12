// Pasting a list of parts (12 Dec 2026): one line per part out of a supplier's list or a
// spreadsheet. Its own module because a "use server" file may only export async functions.

/** One pasted line: part number, description, category, supplier, cost; tab, comma or semicolon. */
export function parsePartLine(line: string): { part_no: string; description: string | null; category: string | null; supplier: string | null; cost: string | null } | null {
  const cells = (line.includes("\t") ? line.split("\t") : line.includes(";") ? line.split(";") : line.split(","))
    .map((c) => c.trim());
  const partNo = cells[0] ?? "";
  if (!partNo) return null;
  const or = (v: string | undefined) => (v && v.length ? v : null);
  return { part_no: partNo.slice(0, 80), description: or(cells[1])?.slice(0, 200) ?? null, category: or(cells[2])?.slice(0, 80) ?? null, supplier: or(cells[3])?.slice(0, 120) ?? null, cost: or(cells[4]) };
}
