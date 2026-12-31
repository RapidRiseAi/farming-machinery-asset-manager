import assert from "node:assert/strict";
import test from "node:test";
import { suggestInvoiceMatches } from "./banking";
import { notesByInvoice } from "./invoice-notes";
import { invoiceOwedCents, noteTotals, type InvoiceNote } from "./partner-docs";

/** A client that answers every read of the notes with these rows, and keeps what it was asked for. */
function clientWith(rows: Record<string, unknown>[]) {
  const asked: string[][] = [];
  const query = {
    select: () => query,
    in: (_column: string, ids: string[]) => { asked.push(ids); return query; },
    is: () => query,
    order: () => query,
    range: () => query,
    then: (done: (r: { data: unknown[]; error: null }) => void) => done({
      data: rows.filter((r) => asked.at(-1)?.includes(r.corrects_document_id as string)), error: null,
    }),
  };
  return { client: { from: () => query } as unknown as Parameters<typeof notesByInvoice>[0], asked };
}

const note = (invoice: string, kind: InvoiceNote["kind"], total: number, status: InvoiceNote["status"] = "sent") =>
  ({ id: `${invoice}-${kind}-${total}`, corrects_document_id: invoice, kind, status, total_cents: total });

test("notesByInvoice puts every note with its own invoice, and an invoice without notes is simply not there", async () => {
  const { client } = clientWith([note("a", "credit_note", 74_750), note("a", "debit_note", 10_000), note("b", "credit_note", 5_000)]);
  const map = await notesByInvoice(client, ["a", "b", "c"]);
  assert.deepEqual(map.get("a"), [
    { kind: "credit_note", status: "sent", total_cents: 74_750 },
    { kind: "debit_note", status: "sent", total_cents: 10_000 },
  ]);
  assert.equal(map.get("b")?.length, 1);
  assert.equal(map.get("c"), undefined);
});

test("no invoices, no question to the database", async () => {
  const { client, asked } = clientWith([]);
  assert.equal((await notesByInvoice(client, [])).size, 0);
  assert.equal(asked.length, 0);
});

test("the customer is asked for what is left after the credit note (R2 462,50, not R3 210)", async () => {
  const invoice = { kind: "invoice" as const, status: "part_paid" as const, total_cents: 621_000, amount_paid_cents: 300_000 };
  const { client } = clientWith([note("inv", "credit_note", 74_750), note("inv", "credit_note", 99_900, "draft")]);
  const notes = (await notesByInvoice(client, ["inv"])).get("inv") ?? [];
  assert.equal(invoiceOwedCents(invoice, notes), 246_250);
  // A credit note that was never sent takes nothing off yet.
  assert.deepEqual(noteTotals(notes), { creditedCents: 74_750, debitedCents: 0 });
});

test("money in the bank is matched against what is still owed, credit note and all", () => {
  const invoice = {
    id: "inv", number: "INV-0004", bill_to_name: "Rivierplaas", issue_date: "2026-12-01", due_date: "2026-12-31",
    total_cents: 621_000, amount_paid_cents: 300_000, owed_cents: 246_250,
  };
  const paid = { id: "line", txn_date: "2026-12-20", description: "EFT INV-0004", reference: null, amount_cents: 246_250 };
  assert.ok(suggestInvoiceMatches(paid, [invoice])[0]?.reasons.includes("amountExact"));
  // What the invoice said before the credit note is more than is owed now.
  assert.deepEqual(suggestInvoiceMatches({ ...paid, amount_cents: 321_000 }, [invoice]), []);
});
