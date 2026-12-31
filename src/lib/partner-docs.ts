/**
 * Partner documents, quotes and invoices (F14b, migration 0381).
 *
 * The shared model both sides read: the partner building or uploading the document, and
 * the farmer receiving it. Totals are mirrored from the SQL triggers so a line edited in
 * the browser shows the same number the database will store, the same discipline
 * `src/lib/fuel.ts` keeps with the consumption engine.
 *
 * Money throughout is integer cents. LINES ARE EX-VAT; the document total is
 * VAT-inclusive, because that is the number a farmer actually pays. Never introduce a
 * float here.
 */

import { centsOrNothing } from "@/lib/money";
import { typedQty } from "@/lib/typed-number";

const DOC_KINDS = ["quote", "invoice", "credit_note", "debit_note"] as const;
export type DocKind = (typeof DOC_KINDS)[number];

const DOC_SOURCES = ["built", "uploaded"] as const;
export type DocSource = (typeof DOC_SOURCES)[number];

const DOC_STATUSES = [
  "draft", "sent", "accepted", "declined", "part_paid", "paid", "cancelled", "expired", "void",
  // The customer is never going to pay (0422/0423). Not the same as void: the invoice was
  // correct and the work was done, so it stays on the statement and in the farm's cost
  // ledger, it just stops being money anyone is waiting for.
  "written_off",
] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export const DOC_LINE_KINDS = ["part", "labour", "other"] as const;
export type DocLineKind = (typeof DOC_LINE_KINDS)[number];

export type DocLine = {
  id?: string;
  sort_order: number;
  kind: DocLineKind;
  part_no: string | null;
  description: string;
  qty: number;
  unit_price_cents: number;
  discount_cents: number;
  line_total_cents: number;
};

/**
 * Who a document is addressed to (0410). Exactly one of `farm_id` / `partner_client_id`
 * is set, or neither for a one-time customer typed straight onto the document. The
 * `bill_to_*` fields are what PRINTS, seeded from the farm or client and then editable -
 * a customer who moves premises next year must not silently restate last year's invoice.
 */
export type BillTo = {
  bill_to_name: string;
  bill_to_contact: string | null;
  bill_to_email: string | null;
  bill_to_phone: string | null;
  bill_to_address: string | null;
  bill_to_vat_number: string | null;
  bill_to_reg_number: string | null;
  bill_to_reference: string | null;
};

export type PartnerDocument = BillTo & {
  id: string;
  farm_id: string | null;
  partner_client_id: string | null;
  corrects_document_id: string | null;
  void_reason: string | null;
  workshop_id: string;
  machine_id: string | null;
  work_request_id: string | null;
  quote_id: string | null;
  kind: DocKind;
  status: DocStatus;
  source: DocSource;
  number: string;
  subject: string | null;
  issue_date: string;
  due_date: string | null;
  subtotal_cents: number;
  discount_cents: number;
  vat_cents: number;
  total_cents: number;
  vat_rate_bps: number;
  amount_paid_cents: number;
  notes: string | null;
  terms: string | null;
  declined_reason: string | null;
  upload_path: string | null;
  issuer_snapshot: IssuerSnapshot | null;
  created_at: string;
};

/** The letterhead frozen onto a document when it was issued (0381 `issuer_snapshot`). */
export type IssuerSnapshot = {
  name: string;
  reg_number?: string | null;
  vat_number?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  bank_name?: string | null;
  bank_account_name?: string | null;
  bank_account_number?: string | null;
  bank_branch_code?: string | null;
  bank_account_type?: string | null;
  brand_primary?: string | null;
  brand_secondary?: string | null;
  logo_path?: string | null;
  terms?: string | null;
  footer?: string | null;
  show_powered_by?: boolean;
  /** The layout chosen when this document was issued (G9, `lib/doc-layout`). */
  doc_layout?: unknown;
};

// == Totals, mirroring the 0381 triggers ============================

/** qty × unit price − line discount, ex-VAT, floored at zero. */
function lineTotalCents(line: Pick<DocLine, "qty" | "unit_price_cents" | "discount_cents">): number {
  return Math.max(0, Math.round(line.qty * line.unit_price_cents) - (line.discount_cents || 0));
}

export type DocTotals = {
  /** Sum of the lines, ex-VAT, before the whole-document discount. */
  subtotalCents: number;
  /** The whole-document discount actually applied (never more than the subtotal). */
  discountCents: number;
  /** Ex-VAT after discount, the figure that reaches the cost ledger. */
  netCents: number;
  vatCents: number;
  /** VAT-inclusive: what the farmer pays. */
  totalCents: number;
};

export function documentTotals(
  lines: readonly Pick<DocLine, "qty" | "unit_price_cents" | "discount_cents">[],
  vatRateBps: number,
  documentDiscountCents = 0,
): DocTotals {
  const subtotalCents = lines.reduce((sum, l) => sum + lineTotalCents(l), 0);
  const discountCents = Math.min(Math.max(0, documentDiscountCents), subtotalCents);
  const netCents = subtotalCents - discountCents;
  const vatCents = Math.round((netCents * vatRateBps) / 10000);
  return { subtotalCents, discountCents, netCents, vatCents, totalCents: netCents + vatCents };
}

/** An invoice's total less its payments, before its credit and debit notes. What is OWED is `invoiceOwedCents`. */
export function balanceDueCents(doc: Pick<PartnerDocument, "total_cents" | "amount_paid_cents">): number {
  return Math.max(0, doc.total_cents - (doc.amount_paid_cents || 0));
}

// == Status vocabulary ==============================================

/** A note is never started from scratch, it always corrects an invoice. */
export function isNote(kind: DocKind): boolean {
  return kind === "credit_note" || kind === "debit_note";
}

/**
 * Is this document still awaiting the customer? Drives the "needs a decision" lists.
 *
 * A credit note awaits nobody, it is money going back, not a bill and not an offer.
 * Before this it fell through the `else` branch and sat in the partner's "waiting on a
 * yes" pile forever, which is the sort of thing that makes a dashboard stop being read.
 */
export function awaitsCustomer(doc: Pick<PartnerDocument, "kind" | "status">): boolean {
  // Neither note awaits anybody: a credit is money going back, and a debit is chased
  // through the invoice it belongs to. Before this a note fell through the invoice branch
  // and sat in the partner's "waiting on a yes" pile forever.
  if (isNote(doc.kind)) return false;
  if (doc.kind === "quote") return doc.status === "sent";
  return doc.status === "sent" || doc.status === "part_paid";
}

/**
 * Is this document counted in the farm's cost ledger? Mirrors the 0412 trigger exactly:
 * an issued INVOICE adds, an issued CREDIT NOTE subtracts. A quote is never a cost, it
 * is not money owed, and a void document is not one either.
 */
function isCosted(doc: Pick<PartnerDocument, "kind" | "status">): boolean {
  return (doc.kind === "invoice" || isNote(doc.kind))
    // `written_off` counts too: the customer never paid, but the work was done on that
    // machine and its cost of ownership should say so.
    && ["sent", "part_paid", "paid", "written_off"].includes(doc.status);
}

/**
 * Signed contribution to the customer's balance. An invoice and a DEBIT note both add to
 * what is owed; a CREDIT note takes it back off. Mirrors the 0418 ledger trigger.
 */
export function ledgerSign(kind: DocKind): 1 | -1 | 0 {
  if (kind === "invoice" || kind === "debit_note") return 1;
  if (kind === "credit_note") return -1;
  return 0;
}

/** Only a draft can still be edited by its issuer; anything sent is a record. */
export function isEditable(doc: Pick<PartnerDocument, "status" | "source">): boolean {
  return doc.status === "draft";
}

/**
 * How a mistake on this document gets fixed, the question AutoVault never answered, and
 * the reason its statements drift. Three ways to be wrong, three different answers:
 *
 *   delete   nothing left our hands, so there is no record to preserve
 *   void     it should not exist at all, wrong customer, duplicate. Keeps the number and
 *            the history, stands the money down, and records why
 *   credit   the amount was wrong. A credit note against it, then a fresh invoice. This
 *            is what VAT Act s21 requires once a tax invoice has been issued
 */
export type Correction = "delete" | "void" | "credit" | "write_off";

export function correctionsFor(doc: Pick<PartnerDocument, "kind" | "status">): Correction[] {
  if (doc.status === "draft") return ["delete"];
  if (doc.status === "void" || doc.status === "cancelled") return [];
  // Already written off: the decision is made and it is off the ageing. Voiding it now
  // would claim the bill should never have existed, which is a different (and untrue)
  // statement about the same job.
  if (doc.status === "written_off") return [];
  // Notes attach to an INVOICE. A note on a note would be unreadable on a statement, and
  // the thing being corrected is always the invoice underneath.
  if (doc.kind === "invoice") {
    // Writing off is only meaningful while something is still owed.
    return doc.status === "paid" ? ["credit", "void"] : ["credit", "void", "write_off"];
  }
  return ["void"];
}


/**
 * One customer's money, read from their documents (a client page, 9 Dec 2026).
 *
 *   owed    what the documents list calls outstanding: the balance on every invoice still
 *           open, less issued credit notes, plus issued debit notes. Never negative. The
 *           list and the client page both use this, so the two never disagree.
 *   billed  issued invoices and debit notes, less credit notes (the cost ledger's rule).
 *   paid    what has come in against those invoices and debit notes.
 */
export function customerMoney(
  docs: Pick<PartnerDocument, "kind" | "status" | "total_cents" | "amount_paid_cents">[],
): { owedCents: number; billedCents: number; paidCents: number } {
  // Paid invoices are counted too: one settled by a payment AND a credit note is Paid
  // (20261209180000) yet still has total less paid outstanding, which its credit note (in
  // `noted`) cancels. Leaving it out would take that credit off the client's OTHER invoices.
  const open = docs.filter((d) => d.kind === "invoice" && (d.status === "sent" || d.status === "part_paid" || d.status === "paid"));
  const noted = docs
    .filter((d) => isNote(d.kind) && d.status !== "draft" && d.status !== "void")
    .reduce((sum, d) => sum + ledgerSign(d.kind) * d.total_cents, 0);
  const owedCents = Math.max(0, open.reduce((sum, d) => sum + balanceDueCents(d), 0) + noted);
  const costed = docs.filter(isCosted);
  const billedCents = costed.reduce((sum, d) => sum + ledgerSign(d.kind) * d.total_cents, 0);
  const paidCents = costed
    .filter((d) => ledgerSign(d.kind) > 0)
    .reduce((sum, d) => sum + (d.amount_paid_cents || 0), 0);
  return { owedCents, billedCents, paidCents };
}

/** A note raised against an invoice, as far as what is owed is concerned. */
export type InvoiceNote = Pick<PartnerDocument, "kind" | "status" | "total_cents">;

/** A note that counts: issued, and not stood down. A draft has not left the partner's hands. */
function noteCounts(note: InvoiceNote): boolean {
  return note.status !== "draft" && note.status !== "void" && note.status !== "cancelled";
}

/** What the notes against one invoice add up to, each way. Only the ones that count. */
export function noteTotals(notes: readonly InvoiceNote[]): { creditedCents: number; debitedCents: number } {
  const sum = (kind: DocKind) => notes.filter((n) => n.kind === kind && noteCounts(n)).reduce((s, n) => s + n.total_cents, 0);
  return { creditedCents: sum("credit_note"), debitedCents: sum("debit_note") };
}

/**
 * What the customer still owes on ONE invoice: its total, plus its debit notes, less what was
 * paid and its credit notes. The same sum the database ages (app.partner_ageing) and the
 * client's "owed" figure adds up (customerMoney), so an invoice row, the invoice's own page
 * and the client's total agree. Before this the row and the page showed total less paid, so
 * De Hoek's INV-0004 read R3 210,00 due beside a client total of R2 462,50 once CN-0001
 * credited R747,50 (9 Dec 2026). Written off is owed by nobody. Never negative.
 */
export function invoiceOwedCents(
  doc: Pick<PartnerDocument, "kind" | "status" | "total_cents" | "amount_paid_cents">,
  notes: InvoiceNote[] = [],
): number {
  if (doc.kind !== "invoice") return balanceDueCents(doc);
  if (doc.status === "written_off") return 0;
  const { creditedCents, debitedCents } = noteTotals(notes);
  return Math.max(0, doc.total_cents + debitedCents - (doc.amount_paid_cents || 0) - creditedCents);
}

/** Paid beyond what the invoice now asks, usually a credit note issued after payment: money
 *  the partner holds for the customer (to refund or carry). Never negative. */
export function invoiceInCreditCents(
  doc: Pick<PartnerDocument, "kind" | "total_cents" | "amount_paid_cents">,
  notes: InvoiceNote[] = [],
): number {
  if (doc.kind !== "invoice") return 0;
  const { creditedCents, debitedCents } = noteTotals(notes);
  return Math.max(0, (doc.amount_paid_cents || 0) + creditedCents - doc.total_cents - debitedCents);
}

/** What is still owed once payments AND credit notes are taken off. Never negative. */
export function outstandingCents(
  doc: Pick<PartnerDocument, "total_cents" | "amount_paid_cents" | "kind" | "status">,
  creditedCents = 0,
): number {
  if (!isCosted(doc) || doc.kind !== "invoice") return 0;
  // Written off is not outstanding, that is the whole point of writing it off.
  if (doc.status === "written_off") return 0;
  return Math.max(0, doc.total_cents - (doc.amount_paid_cents || 0) - creditedCents);
}

/**
 * The due date a draft keeps when its issue date is changed (9 Dec 2026). A due date the
 * partner left as it was moves with the issue date, so 30 days' terms stay 30 days: an
 * invoice backdated three weeks used to keep the due date worked out from the day it was
 * typed. A due date the partner changed in the same edit is theirs and is kept.
 * Dates are "YYYY-MM-DD"; null when there is no due date to keep.
 */
export function dueAfterIssueChange(
  oldIssue: string, newIssue: string | null, oldDue: string | null, newDue: string | null,
): string | null {
  if (!newIssue || newIssue === oldIssue || !newDue || newDue !== oldDue) return newDue;
  const shift = Date.parse(`${newIssue}T00:00:00Z`) - Date.parse(`${oldIssue}T00:00:00Z`);
  if (!Number.isFinite(shift)) return newDue;
  return new Date(Date.parse(`${newDue}T00:00:00Z`) + shift).toISOString().slice(0, 10);
}

/** Default due date: today + the partner's terms (invoice) or validity (quote) window. */
export function defaultDueDate(kind: DocKind, from: Date, quoteValidityDays: number, invoiceTermsDays: number): string {
  const days = kind === "quote" ? quoteValidityDays : invoiceTermsDays;
  // South Africa's day (two hours ahead, all year), not the server's: a quote made at one in the morning ran out a day
  // early (29 Dec 2026).
  const d = new Date(new Date(from).getTime() + 2 * 3_600_000);
  d.setUTCDate(d.getUTCDate() + Math.max(0, days));
  return d.toISOString().slice(0, 10);
}

// == Numbers given when sent ==========================================

/** A built draft carries 'DRAFT-' and its id until it is sent; the database numbers it then
 *  (20261209170000), so a deleted draft or a failed save leaves no gap in the sequence. */
export function isUnnumbered(number: string | null | undefined): boolean {
  return !number || number.startsWith("DRAFT-");
}

/** The number to show: the real one, or the caller's words for "not numbered yet". */
export function shownNumber(number: string | null | undefined, unnumbered: string): string {
  return isUnnumbered(number) ? unnumbered : (number as string);
}

/** A line typed on "New quote" / "New invoice", before the document exists (17 Dec 2026). */
export type NewDocLine = { kind: DocLineKind; part_no: string | null; description: string; qty: number; unit_price_cents: number };

/** At most this many lines on a new document's own form; more are added on the document. */
export const NEW_DOC_MAX_LINES = 50;

/**
 * The lines typed on the new-document form, so a whole quote or invoice can be made in ONE save
 * (offline-first, phase 4: offline the draft does not exist yet, so its page cannot take lines one by
 * one; the save is kept on the phone and sent whole). The same rules as adding a line to a draft: a
 * description is needed, a missing or unreadable price is R0, a quantity that is not positive is 1,
 * prices typed VAT-inclusive are stored ex-VAT. A row left completely empty is not a line.
 * `parsePrice` and `exVat` are lib/money's, passed in so this stays free of it.
 */
export function newDocumentLines(
  fd: Pick<FormData, "getAll" | "get">,
  vatRateBps: number,
  parsePrice: (input: string) => number | null,
  exVat: (inclCents: number, rateBps: number) => number,
): { lines: NewDocLine[] } | { error: "need-description" | "stock-need-qty" | "line-price" | "too-many-lines" } {
  const text = (name: string) => fd.getAll(name).map((v) => (typeof v === "string" ? v : ""));
  const descriptions = text("line_description");
  const kinds = text("line_kind");
  const partNos = text("line_part_no");
  const qtys = text("line_qty");
  const prices = text("line_unit_price");
  const inclVat = fd.get("lines_incl_vat") != null;
  const lines: NewDocLine[] = [];
  for (let i = 0; i < descriptions.length; i++) {
    const description = descriptions[i].trim();
    const price = (prices[i] ?? "").trim();
    if (!description && !price) continue;
    if (!description) return { error: "need-description" };
    const kind = (DOC_LINE_KINDS as readonly string[]).includes(kinds[i] ?? "") ? (kinds[i] as DocLineKind) : "part";
    // Left empty it is one. What was typed and cannot be used is said, never put down as something else.
    const qty = (qtys[i] ?? "").trim() ? typedQty(qtys[i]) : 1;
    if (qty == null || qty <= 0) return { error: "stock-need-qty" };
    const cents = centsOrNothing(price, parsePrice);
    if (cents == null) return { error: "line-price" };
    lines.push({
      kind,
      part_no: (partNos[i] ?? "").trim() || null,
      description,
      qty,
      unit_price_cents: inclVat ? exVat(cents, vatRateBps) : cents,
    });
  }
  if (lines.length > NEW_DOC_MAX_LINES) return { error: "too-many-lines" };
  return { lines };
}

/**
 * The lines a form carries, under the names the new-document form gives them. A save kept on a phone from before 29 Dec
 * 2026 holds the one line of the old form, under its own names.
 */
export function typedLinesOf(formData: FormData): FormData {
  if (formData.has("line_description")) return formData;
  const lines = new FormData();
  for (const [now, before] of [["line_description", "description"], ["line_kind", "kind"], ["line_part_no", "part_no"],
    ["line_qty", "qty"], ["line_unit_price", "unit_price"]] as const) lines.append(now, String(formData.get(before) ?? ""));
  if (formData.get("incl_vat") != null) lines.append("lines_incl_vat", "on");
  return lines;
}

/**
 * One line as its "Change this line" pop-up sends it. Stricter than adding: the line stands there with a quantity and a
 * price already, so one that cannot be read is said, never turned into 1 or R0.
 */
export function changedLine(
  fd: Pick<FormData, "get">,
  vatRateBps: number,
  parsePrice: (input: string) => number | null,
  exVat: (inclCents: number, rateBps: number) => number,
): { line: NewDocLine } | { error: "need-description" | "stock-need-qty" | "line-price" } {
  const text = (name: string) => String(fd.get(name) ?? "").trim();
  const description = text("description");
  if (!description) return { error: "need-description" };
  const qty = typedQty(fd.get("qty"));
  if (qty == null || qty <= 0) return { error: "stock-need-qty" };
  const cents = parsePrice(text("unit_price"));
  if (cents == null || cents < 0) return { error: "line-price" };
  const kind = text("kind");
  return {
    line: {
      kind: (DOC_LINE_KINDS as readonly string[]).includes(kind) ? (kind as DocLineKind) : "part",
      part_no: text("part_no") || null,
      description,
      qty,
      unit_price_cents: fd.get("incl_vat") != null ? exVat(cents, vatRateBps) : cents,
    },
  };
}
