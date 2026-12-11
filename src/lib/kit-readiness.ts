/**
 * Is a service kit ready? (marketing post 9, founder 11 December 2026.) A kit is ready when
 * every part in it is on the shelf in the quantity the kit needs: the stock list's on-hand count
 * of that catalogue part, all its shelves together. A part the stock list does not hold (a kit
 * line with only a part number typed in) cannot be counted, so the kit is not ready and the line
 * says why. Pure, so the vehicle page and its test agree.
 *
 * It looks at the shelf only. What other services have already claimed (the Parts page's
 * shortfall panel, app.stock_commitment) is a separate, stricter question.
 */
export type KitLine = {
  part_catalogue_id: string | null;
  part_no: string | null;
  description: string | null;
  qty: number | string | null;
};
export type ShelfRow = { part_catalogue_id: string | null; on_hand: number | string | null };

export type KitShort = {
  /** What to call the part: its description, else its number. */
  label: string;
  need: number;
  /** On the shelf now; null when the stock list does not hold this part at all. */
  have: number | null;
};
export type KitReadiness = { ready: boolean; short: KitShort[] };

const n = (value: number | string | null | undefined): number => {
  const v = typeof value === "string" ? Number(value) : value ?? 0;
  return Number.isFinite(v) ? Number(v) : 0;
};

/** null when there is nothing to judge: an empty kit. */
export function kitReadiness(lines: KitLine[], shelf: ShelfRow[]): KitReadiness | null {
  if (lines.length === 0) return null;
  const onHand = new Map<string, number>();
  for (const row of shelf) {
    if (!row.part_catalogue_id) continue;
    onHand.set(row.part_catalogue_id, (onHand.get(row.part_catalogue_id) ?? 0) + n(row.on_hand));
  }
  // The same part on two lines of one kit needs both quantities from one shelf.
  const need = new Map<string, number>();
  for (const line of lines) {
    if (line.part_catalogue_id) need.set(line.part_catalogue_id, (need.get(line.part_catalogue_id) ?? 0) + Math.max(n(line.qty), 0));
  }
  const short: KitShort[] = [];
  const counted = new Set<string>();
  for (const line of lines) {
    const label = line.description?.trim() || line.part_no?.trim() || "-";
    if (!line.part_catalogue_id) {
      short.push({ label, need: Math.max(n(line.qty), 0), have: null });
      continue;
    }
    if (counted.has(line.part_catalogue_id)) continue;
    counted.add(line.part_catalogue_id);
    const want = need.get(line.part_catalogue_id) ?? 0;
    const have = onHand.has(line.part_catalogue_id) ? onHand.get(line.part_catalogue_id)! : null;
    if (have === null || have < want) short.push({ label, need: want, have });
  }
  return { ready: short.length === 0, short };
}
