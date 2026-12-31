import { customerMoney, invoiceOwedCents, isNote, ledgerSign, type DocKind, type DocStatus, type InvoiceNote } from "@/lib/partner-docs";
import { awaitingAnswer, WORK_PRIORITIES } from "@/lib/work";

/** One of the contractor's own quotes, invoices or notes, as far as their first page reads it. */
export type HomeDoc = {
  id: string; kind: DocKind; status: DocStatus; number: string;
  total_cents: number; amount_paid_cents: number; due_date: string | null;
  corrects_document_id: string | null; quote_id: string | null; work_request_id: string | null;
  farm_id: string | null; partner_client_id: string | null; bill_to_name: string | null;
};

export type HomeRequest = { status: string; priority: string; updated_at: string; created_at: string };

/**
 * The contractor's money on their first page (31 Dec 2026, open request 48).
 *
 * `owedCents` is the documents list's own sum, so the two pages never disagree. Late is what is still owed on invoices
 * past their day, less their credit notes. An accepted quote that never became an invoice is work done for nothing: it
 * is named, unless a request carries it, because the request says itself when the work is finished.
 */
export function homeMoney<D extends HomeDoc>(docs: readonly D[], today: string) {
  const notes = new Map<string, InvoiceNote[]>();
  for (const d of docs) {
    if (!isNote(d.kind) || !d.corrects_document_id) continue;
    notes.set(d.corrects_document_id, [...(notes.get(d.corrects_document_id) ?? []), d]);
  }
  const late = docs
    .filter((d) => d.kind === "invoice" && (d.status === "sent" || d.status === "part_paid") && d.due_date != null && d.due_date < today)
    .map((d) => ({ doc: d, cents: invoiceOwedCents(d, notes.get(d.id)) }))
    .filter((x) => x.cents > 0);
  const billed = new Set(docs.filter((d) => d.kind === "invoice" && d.quote_id).map((d) => d.quote_id));
  const waiting = docs.filter((d) => d.kind === "quote" && d.status === "sent");
  return {
    owedCents: customerMoney([...docs]).owedCents,
    late: late.map((x) => x.doc),
    lateCents: late.reduce((sum, x) => sum + x.cents, 0),
    waiting,
    waitingCents: waiting.reduce((sum, d) => sum + d.total_cents, 0),
    toInvoice: docs.filter((d) => d.kind === "quote" && d.status === "accepted" && !billed.has(d.id) && !d.work_request_id),
    drafts: docs.filter((d) => d.status === "draft"),
  };
}

/** Whose documents these are: one key for a customer, the same one a statement goes by where there is one. */
export const customerKey = (d: Pick<HomeDoc, "farm_id" | "partner_client_id" | "bill_to_name">): string =>
  d.farm_id ? `farm:${d.farm_id}` : d.partner_client_id ? `client:${d.partner_client_id}` : `name:${d.bill_to_name ?? ""}`;

/** What each customer was billed and still owes, the biggest first. Only what was issued counts. */
export function billedPerCustomer(docs: readonly HomeDoc[]): { key: string; name: string; billedCents: number; owedCents: number }[] {
  const per = new Map<string, HomeDoc[]>();
  for (const d of docs) {
    if (d.status === "draft" || ledgerSign(d.kind) === 0) continue;
    per.set(customerKey(d), [...(per.get(customerKey(d)) ?? []), d]);
  }
  return [...per.entries()]
    .map(([key, list]) => ({ key, name: list[0].bill_to_name ?? "-", ...customerMoney(list) }))
    .map(({ key, name, billedCents, owedCents }) => ({ key, name, billedCents, owedCents }))
    .filter((c) => c.billedCents > 0 || c.owedCents > 0)
    .sort((a, b) => b.billedCents - a.billedCents || b.owedCents - a.owedCents || a.name.localeCompare(b.name));
}

const rank = (priority: string) => WORK_PRIORITIES.indexOf(priority as (typeof WORK_PRIORITIES)[number]);
/** The most urgent first, and of those the newest. */
const byUrgency = (a: HomeRequest, b: HomeRequest) => rank(b.priority) - rank(a.priority) || b.updated_at.localeCompare(a.updated_at);

/** Open requests by what they ask of the contractor: an answer or an invoice, the work itself, or nothing for now. */
export function homeWork<R extends HomeRequest>(requests: readonly R[]): { needs: R[]; busy: R[]; waiting: R[] } {
  const of = (test: (status: string) => boolean) => requests.filter((r) => test(r.status)).sort(byUrgency);
  return {
    needs: of((s) => awaitingAnswer(s) || s === "completed"),
    busy: of((s) => s === "accepted" || s === "in_progress"),
    waiting: of((s) => s === "quoted" || s === "invoiced"),
  };
}
