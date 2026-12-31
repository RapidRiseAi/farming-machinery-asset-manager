/**
 * What is on the shelf (§6 inventory, migrations 0450-0451).
 *
 * `parts_catalogue` is a list of part numbers; this is the count of them. The split is
 * deliberate, a catalogue row may be GLOBAL (RR-seeded, `farm_id` null) and shared by
 * every farm, so a quantity cannot live on it. A farm "starts tracking" a part by creating
 * a `stock_items` row against it, which is also what keeps the store to the handful of
 * parts a farm actually holds rather than the whole catalogue at zero.
 *
 * `on_hand` is maintained by a trigger from `stock_movements` and must never be written
 * from here. Anything in this file that looks like it computes a quantity is computing a
 * PREVIEW for the screen, not a value to store.
 */
import { num } from "./format";
import { fill } from "./fill";
import { t, type Lang } from "./i18n";

export const MOVE_KINDS = ["receipt", "issue", "adjustment", "return"] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

export type StockItem = {
  id: string;
  farm_id: string;
  part_catalogue_id: string;
  unit: string;
  on_hand: number;
  reorder_point: number | null;
  bin: string | null;
};

/**
 * The TS mirror of `app.stock_needs_reorder`. Kept in step with the SQL for the same
 * reason `lib/fuel.ts` mirrors the consumption engine: the screen and the nightly nudge
 * must agree, or a farmer sees a green row and gets an alert about it the same night.
 *
 * A part with no reorder point is NOT low at zero, it is untracked for reordering, and
 * inventing a threshold produces nightly noise nobody asked for.
 */
function needsReorder(item: Pick<StockItem, "on_hand" | "reorder_point">): boolean {
  return item.reorder_point != null && item.on_hand <= item.reorder_point;
}

/** Below zero means the store has issued what it never recorded receiving. */
function isNegative(item: Pick<StockItem, "on_hand">): boolean {
  return item.on_hand < 0;
}

export type StockTone = "ok" | "low" | "negative";

export function stockTone(item: Pick<StockItem, "on_hand" | "reorder_point">): StockTone {
  if (isNegative(item)) return "negative";
  return needsReorder(item) ? "low" : "ok";
}

/**
 * Counted in pieces: the unit a new stock item gets unless told otherwise (`parts/stock-actions.ts`). It is not said:
 * "28", not "28 each" (28 Dec 2026). A unit somebody typed ("L", "m", "boxes") is shown exactly as they typed it.
 */
export const countedUnit = (unit: string): string => (unit.trim().toLowerCase() === "each" ? "" : unit.trim());

/** Quantities read as words, not floats, written the way `num()` writes every other number: 3, 2,5, 1 200, "20 L". */
export function qtyLabel(qty: number, unit: string): string {
  const rounded = Number(Number(qty).toFixed(3));
  const decimals = Number.isInteger(rounded) ? 0 : (String(rounded).split(".")[1] ?? "").length;
  return `${num(rounded, Math.min(decimals, 3))} ${countedUnit(unit)}`.trim();
}

/** "28 left", "20 L left", "None left"; below nothing the figure stands alone, beside its warning (31 Dec 2026). */
export function leftWords(qty: number, unit: string, locale: Lang): string {
  if (qty < 0) return qtyLabel(qty, unit);
  return qty === 0 ? t("stock.noneLeft", locale) : fill(t("stock.left", locale), { qty: qtyLabel(qty, unit) });
}
