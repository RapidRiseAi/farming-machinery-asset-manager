/**
 * What is on order (G16, migrations 0473-0475).
 *
 * The shared model the list, the order screen and the server actions all read, so a
 * figure shown on one cannot be interpreted differently on another. Everything in here
 * MIRRORS SQL rather than deciding anything of its own, the totals trigger in 0473 and
 * `app.purchase_order_derived_status` in 0474 are the authority, and these functions
 * exist so a screen can show a running total or an accurate status without waiting for a
 * round trip. Where the two could ever disagree, the database wins; that is why the
 * arithmetic here is deliberately the same arithmetic, in the same order.
 *
 * Money is ex-VAT integer cents, as everywhere else. Quantities are not money and are
 * not cents: oil is ordered in litres and cable in metres, so they carry decimals.
 */
import { shortDate, todayLocal } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { centsOrNothing, rands } from "@/lib/money";
import { typedQty } from "@/lib/typed-number";
import { qtyText } from "@/lib/num";

const PO_STATUSES = [
  "draft",
  "sent",
  "part_received",
  "received",
  "closed",
  "cancelled",
] as const;
export type PurchaseOrderStatus = (typeof PO_STATUSES)[number];

export function isPurchaseOrderStatus(v: string | null | undefined): v is PurchaseOrderStatus {
  return !!v && (PO_STATUSES as readonly string[]).includes(v);
}

export type PurchaseOrder = {
  id: string;
  workshop_id: string;
  /** Their record in the book, when there is one: the database fills it in from the name (0481). */
  supplier_id: string | null;
  supplier_name: string;
  reference: string | null;
  order_date: string;
  expected_date: string | null;
  notes: string | null;
  status: PurchaseOrderStatus;
  vat_rate_bps: number;
  subtotal_cents: number;
  vat_cents: number;
  total_cents: number;
  created_at: string;
};

export type PurchaseOrderLine = {
  id: string;
  workshop_id: string;
  purchase_order_id: string;
  sort_order: number;
  description: string;
  part_no: string | null;
  qty_ordered: number;
  qty_received: number;
  unit_price_cents: number;
};

/**
 * PostgREST hands `numeric` back as a JSON number, but a column read through a view or a
 * hand-written select can arrive as a string. Both are accepted here rather than at
 * fifteen call sites, and anything unreadable counts as zero, a quantity that renders as
 * `NaN` is worse than one that renders as nothing.
 */
export function qty(value: number | string | null | undefined): number {
  const n = typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

/** What one line is worth, ex-VAT. The same product the 0473 rollup sums. */
export function lineTotalCents(line: Pick<PurchaseOrderLine, "qty_ordered" | "unit_price_cents">): number {
  return Math.round(qty(line.qty_ordered) * (line.unit_price_cents ?? 0));
}

/** Still to come on this line. Never negative, an over-delivery is not a negative debt. */
export function outstandingQty(line: Pick<PurchaseOrderLine, "qty_ordered" | "qty_received">): number {
  return Math.max(0, qty(line.qty_ordered) - qty(line.qty_received));
}

export type ReceivedSummary = {
  ordered: number;
  /** Clamped per line, exactly as 0474 clamps it. */
  received: number;
  outstanding: number;
  complete: boolean;
  started: boolean;
};

/**
 * How much of the order has actually turned up.
 *
 * The clamp is the part worth reading twice: a supplier who sends twelve of one item and
 * none of another has not completed the order, and an unclamped sum would say they had -
 * the surplus on one line silently covering the shortfall on the one somebody is waiting
 * for. 0474 does the same thing in SQL and this must not disagree with it.
 */
export function receivedSummary(
  lines: Pick<PurchaseOrderLine, "qty_ordered" | "qty_received">[],
): ReceivedSummary {
  let ordered = 0;
  let received = 0;
  for (const l of lines) {
    const o = qty(l.qty_ordered);
    ordered += o;
    received += Math.min(qty(l.qty_received), o);
  }
  return {
    ordered,
    received,
    outstanding: Math.max(0, ordered - received),
    complete: ordered > 0 && received >= ordered,
    started: received > 0,
  };
}

/** With the supplier, and something is still owed to us. */
export function isOpen(status: PurchaseOrderStatus): boolean {
  return status === "sent" || status === "part_received";
}

/** Overdue = they said it would be here, and it is not. */
export function isLate(order: Pick<PurchaseOrder, "status" | "expected_date">, today = new Date()): boolean {
  if (!isOpen(order.status) || !order.expected_date) return false;
  return order.expected_date < todayLocal(today);
}

/**
 * What the supplier has invoiced of an order so far. Before VAT on both sides, so another VAT rate on their invoice
 * does not look like a higher price for the goods.
 *
 * `compared` is false when an item was ordered without a price: "R500 more than the order" would then only say that
 * nobody knew the price yet. `complete` says nothing is left to be billed; a few cents are the rounding of their VAT.
 */
export function orderInvoiced(
  order: Pick<PurchaseOrder, "subtotal_cents">,
  lines: Pick<PurchaseOrderLine, "unit_price_cents">[],
  invoices: { amount_cents: number }[],
): { invoicedCents: number; leftCents: number; compared: boolean; complete: boolean } {
  const invoicedCents = invoices.reduce((sum, i) => sum + i.amount_cents, 0);
  const leftCents = order.subtotal_cents - invoicedCents;
  const compared = lines.length > 0 && lines.every((l) => l.unit_price_cents > 0);
  return { invoicedCents, leftCents, compared, complete: invoices.length > 0 && (!compared || leftCents < 100) };
}

/**
 * What their next invoice will probably say, VAT in, to open the form with: what has arrived and is not invoiced yet,
 * else what is left of the order. A supplier who sends four of six bills for four. 0 when nothing is left to expect.
 */
export function expectedInvoiceCents(
  order: Pick<PurchaseOrder, "subtotal_cents" | "vat_rate_bps">,
  lines: Pick<PurchaseOrderLine, "unit_price_cents" | "qty_ordered" | "qty_received">[],
  invoices: { amount_cents: number }[],
): number {
  const { invoicedCents, leftCents } = orderInvoiced(order, lines, invoices);
  const arrivedCents = lines.reduce((sum, l) => sum + Math.round(Math.min(qty(l.qty_received), qty(l.qty_ordered)) * l.unit_price_cents), 0);
  const net = arrivedCents - invoicedCents >= 100 ? arrivedCents - invoicedCents : leftCents >= 100 ? leftCents : 0;
  return net + Math.round((net * order.vat_rate_bps) / 10000);
}

/**
 * The number after the last one used ("PO 214" gives "PO 215"), to open a new order with: suppliers ask for one on the
 * phone. Counted on from the newest order that ends in a number, past any other of the same kind; "PO-0001" to begin.
 */
export function nextOrderNumber(references: readonly (string | null)[]): string {
  const parts = references.map((r) => /^(.*?)(\d{1,9})$/.exec(r?.trim() ?? "")).filter((m) => m !== null);
  if (parts.length === 0) return "PO-0001";
  const [, prefix, digits] = parts[0];
  const last = Math.max(...parts.filter((m) => m[1] === prefix).map((m) => Number(m[2])));
  return `${prefix}${String(last + 1).padStart(digits.length, "0")}`;
}

/**
 * Whether the supplier's invoice can be captured against this order yet.
 *
 * Deliberately permissive: a supplier who invoices on despatch bills before anything has
 * arrived, and refusing the capture would mean the invoice goes in with no link to the
 * order at all, which loses precisely the comparison this feature exists to make. Only a
 * draft (never sent) and a cancelled order are refused, because neither can be owed for.
 */
export function canConvert(status: PurchaseOrderStatus): boolean {
  return status !== "draft" && status !== "cancelled";
}

/**
 * Parse a typed quantity. Accepts a comma decimal ("2,5") because a South African
 * keyboard and a South African invoice both use one, and blank means "nothing typed"
 * rather than zero.
 */
export function parseQty(input: string | null | undefined): number | null {
  const read = typedQty(input);
  return read != null && read >= 0 ? read : null;
}

/** An item as the order's form sends it, ready to store. */
export type TypedOrderLine = Pick<PurchaseOrderLine, "description" | "part_no" | "qty_ordered" | "unit_price_cents">;

/** At most this many items in one save; more are added on the order. */
const MAX_LINES = 50;

/**
 * The items typed on a new order, or added to one that is there: as many as there are, in one save, the way a quote's
 * lines are (`newDocumentLines`). Two rules differ. How many is needed, because nobody can send an order for nothing;
 * and the price is not, because on the phone it is often not known yet: no price is stored as R0,00.
 *
 * A row nobody began is not an item. A page from before 30 Dec 2026 sends one item under its own names.
 */
export function typedOrderLines(
  fd: FormData,
  vatRateBps: number,
  parsePrice: (input: string) => number | null,
  exVat: (inclCents: number, rateBps: number) => number,
): { lines: TypedOrderLine[] } | { error: "po-needDescription" | "po-needQty" | "line-price" | "too-many-lines" } {
  const many = fd.has("line_description");
  const all = (name: string, before: string) => (many ? fd.getAll(name) : [fd.get(before)]).map((v) => (typeof v === "string" ? v.trim() : ""));
  const descriptions = all("line_description", "description");
  const partNos = all("line_part_no", "part_no");
  const quantities = all("line_qty", "qty_ordered");
  const prices = all("line_unit_price", "unit_price");
  const inclVat = fd.get(many ? "lines_incl_vat" : "price_incl_vat") != null;
  const lines: TypedOrderLine[] = [];
  for (let i = 0; i < descriptions.length; i++) {
    const description = descriptions[i];
    const price = prices[i] ?? "";
    if (!description && !price && !partNos[i]) continue;
    if (!description) return { error: "po-needDescription" };
    const quantity = parseQty(quantities[i]);
    if (!quantity) return { error: "po-needQty" };
    const cents = centsOrNothing(price, parsePrice);
    if (cents == null) return { error: "line-price" };
    lines.push({
      description,
      part_no: partNos[i] || null,
      qty_ordered: quantity,
      unit_price_cents: inclVat ? exVat(cents, vatRateBps) : cents,
    });
  }
  return lines.length > MAX_LINES ? { error: "too-many-lines" } : { lines };
}

/**
 * The order written out, to send to the supplier on WhatsApp or by email (30 Dec 2026, open request 48). "Send it to
 * the supplier" used to change a word on the screen and send nothing.
 *
 * What was ordered, the numbers both sides look it up by, and who it is from. Not the notes: those are the workshop's
 * own. A price only where one was agreed, and the total only when every item has one.
 */
export function orderText(
  order: Pick<PurchaseOrder, "reference" | "expected_date" | "subtotal_cents">,
  lines: Pick<PurchaseOrderLine, "description" | "part_no" | "qty_ordered" | "unit_price_cents">[],
  supplier: { contact_person: string | null; account_number: string | null } | null,
  from: { name: string; phone?: string | null },
  locale: Lang,
): string {
  const say = (key: string, value: string) => t(`po.message.${key}`, locale).replace("{x}", () => value);
  const items = lines.map((l, i) => {
    const part = l.part_no ? ` (${l.part_no})` : "";
    const price = l.unit_price_cents > 0 ? `, ${say("each", rands(l.unit_price_cents))}` : "";
    return `${i + 1}. ${formatQty(l.qty_ordered)} x ${l.description}${part}${price}`;
  });
  const priced = lines.length > 0 && lines.every((l) => l.unit_price_cents > 0);
  const facts = [
    priced ? say("total", rands(order.subtotal_cents)) : "",
    order.reference ? say("reference", order.reference) : "",
    supplier?.account_number ? say("account", supplier.account_number) : "",
    order.expected_date ? say("expected", shortDate(order.expected_date, locale)) : "",
  ].filter(Boolean);
  const person = supplier?.contact_person?.trim();
  return [
    person ? say("hello", person) : t("po.message.helloNobody", locale),
    `${t("po.message.want", locale)}\n${items.join("\n")}`,
    facts.join("\n"),
    [t("po.message.thanks", locale), from.name, from.phone].filter(Boolean).join("\n"),
  ].filter(Boolean).join("\n\n");
}

/** Quantities render without trailing zeros: "5" and "2,5", never "5.000". */
export const formatQty = (value: number | string | null | undefined): string => qtyText(qty(value));
