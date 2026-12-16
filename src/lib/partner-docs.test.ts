import assert from "node:assert/strict";
import test from "node:test";
import { customerMoney, dueAfterIssueChange, invoiceInCreditCents, invoiceOwedCents, isUnnumbered, shownNumber, type DocKind, type DocStatus } from "./partner-docs";

const doc = (kind: DocKind, status: DocStatus, total: number, paid = 0) => ({
  kind, status, total_cents: total, amount_paid_cents: paid,
});

test("customerMoney: a customer with nothing issued owes, was billed and paid nothing", () => {
  assert.deepEqual(
    customerMoney([doc("quote", "sent", 50_000), doc("invoice", "draft", 10_000)]),
    { owedCents: 0, billedCents: 0, paidCents: 0 },
  );
});

test("customerMoney: open balances, paid invoices and notes add up the way the list does", () => {
  const m = customerMoney([
    doc("invoice", "sent", 100_000),            // owes all of it
    doc("invoice", "part_paid", 80_000, 30_000), // owes 50 000
    doc("invoice", "paid", 40_000, 40_000),      // owes nothing
    doc("credit_note", "sent", 10_000),          // takes 10 000 off
    doc("debit_note", "sent", 5_000),            // adds 5 000
    doc("credit_note", "draft", 99_000),         // not issued: ignored
    doc("invoice", "void", 70_000),              // void: ignored
  ]);
  assert.equal(m.owedCents, 100_000 + 50_000 - 10_000 + 5_000);
  assert.equal(m.billedCents, 100_000 + 80_000 + 40_000 - 10_000 + 5_000);
  assert.equal(m.paidCents, 30_000 + 40_000);
});

test("customerMoney: a written-off invoice was billed but is not owed", () => {
  const m = customerMoney([doc("invoice", "written_off", 20_000, 5_000)]);
  assert.deepEqual(m, { owedCents: 0, billedCents: 20_000, paidCents: 5_000 });
});

test("customerMoney: a credit larger than what is open never shows a negative balance", () => {
  const m = customerMoney([doc("invoice", "paid", 10_000, 10_000), doc("credit_note", "sent", 4_000)]);
  assert.equal(m.owedCents, 0);
  assert.equal(m.billedCents, 6_000);
});

test("a due date left alone moves with a changed issue date; one the partner changed is kept", () => {
  // Backdated three weeks: 30 days' terms stay 30 days.
  assert.equal(dueAfterIssueChange("2026-12-09", "2026-11-18", "2027-01-08", "2027-01-08"), "2026-12-18");
  // Moved across a month end and a year end.
  assert.equal(dueAfterIssueChange("2026-12-09", "2027-01-05", "2026-12-31", "2026-12-31"), "2027-01-27");
  // The partner set the due date in the same edit: theirs.
  assert.equal(dueAfterIssueChange("2026-12-09", "2026-11-18", "2027-01-08", "2026-12-01"), "2026-12-01");
  // Issue date unchanged, cleared, or no due date: nothing moves.
  assert.equal(dueAfterIssueChange("2026-12-09", "2026-12-09", "2027-01-08", "2027-01-08"), "2027-01-08");
  assert.equal(dueAfterIssueChange("2026-12-09", null, "2027-01-08", "2027-01-08"), "2027-01-08");
  assert.equal(dueAfterIssueChange("2026-12-09", "2026-11-18", null, null), null);
  // A due date cleared in the same edit stays cleared.
  assert.equal(dueAfterIssueChange("2026-12-09", "2026-11-18", "2027-01-08", null), null);
});

test("one invoice's owed figure takes off its credit notes and adds its debit notes", () => {
  // De Hoek INV-0004 on 9 Dec 2026: R6 210,00, R3 000,00 paid, CN-0001 R747,50.
  const inv = doc("invoice", "part_paid", 621000, 300000);
  assert.equal(invoiceOwedCents(inv), 321000);
  assert.equal(invoiceOwedCents(inv, [doc("credit_note", "sent", 74750)]), 246250);
  // The client's total says the same.
  assert.equal(customerMoney([inv, doc("credit_note", "sent", 74750)]).owedCents, 246250);
  // A debit note adds; a draft, void or cancelled note does not count either way.
  assert.equal(invoiceOwedCents(inv, [doc("debit_note", "sent", 10000)]), 331000);
  assert.equal(invoiceOwedCents(inv, [doc("credit_note", "draft", 74750), doc("debit_note", "void", 5000), doc("credit_note", "cancelled", 1000)]), 321000);
  // Never below nothing; written off is owed by nobody; a quote is its own total.
  assert.equal(invoiceOwedCents(inv, [doc("credit_note", "sent", 400000)]), 0);
  assert.equal(invoiceOwedCents(doc("invoice", "written_off", 621000, 100000)), 0);
  assert.equal(invoiceOwedCents(doc("quote", "sent", 50000)), 50000);
});

test("paid in full and then credited leaves the customer in credit", () => {
  const paid = doc("invoice", "paid", 621000, 621000);
  assert.equal(invoiceOwedCents(paid, [doc("credit_note", "sent", 74750)]), 0);
  assert.equal(invoiceInCreditCents(paid, [doc("credit_note", "sent", 74750)]), 74750);
  assert.equal(invoiceInCreditCents(paid, [doc("credit_note", "sent", 74750), doc("debit_note", "sent", 74750)]), 0);
  assert.equal(invoiceInCreditCents(doc("invoice", "part_paid", 621000, 300000), [doc("credit_note", "sent", 74750)]), 0);
  // Overpaid with no notes at all is still in credit.
  assert.equal(invoiceInCreditCents(doc("invoice", "paid", 1000, 1500)), 500);
});

test("a draft has no number until it is sent, and says so", () => {
  assert.equal(isUnnumbered("DRAFT-ca500000-0000-4000-8000-000000000001"), true);
  assert.equal(isUnnumbered(null), true);
  assert.equal(isUnnumbered(""), true);
  assert.equal(isUnnumbered("INV-0007"), false);
  // A printed supplier number that happens to start differently is a number.
  assert.equal(isUnnumbered("DR-2201"), false);
  assert.equal(shownNumber("DRAFT-x", "No number yet"), "No number yet");
  assert.equal(shownNumber("QTE-0004", "No number yet"), "QTE-0004");
});

test("an invoice settled by a credit note is Paid, and the client's total is not reduced twice", () => {
  // R1 000 paid R400 and credited R600 (now Paid, 20261209180000), plus a second open R1 000.
  const settled = doc("invoice", "paid", 100000, 40000);
  const other = doc("invoice", "sent", 100000);
  const credit = doc("credit_note", "sent", 60000);
  assert.equal(customerMoney([settled, credit, other]).owedCents, 100000);
  assert.equal(customerMoney([settled, credit]).owedCents, 0);
  // Paid in full the ordinary way still owes nothing.
  assert.equal(customerMoney([doc("invoice", "paid", 100000, 100000), other]).owedCents, 100000);
});

test("a new document's own form takes its lines, so a whole quote is one save (offline too)", async () => {
  const { newDocumentLines, NEW_DOC_MAX_LINES } = await import("./partner-docs");
  const { parseRandsToCents, exVatCents } = await import("./money");
  const fd = new FormData();
  const row = (d: string, k: string, q: string, p: string) => {
    fd.append("line_description", d); fd.append("line_kind", k); fd.append("line_qty", q); fd.append("line_unit_price", p);
  };
  row("Brake pads", "part", "2", "450,00");
  row("", "part", "1", "");
  row("Fitting", "labour", "0", "R1 150");
  row("Odd", "nonsense", "x", "abc");
  assert.deepEqual(newDocumentLines(fd, 1500, parseRandsToCents, exVatCents), {
    lines: [
      { kind: "part", description: "Brake pads", qty: 2, unit_price_cents: 45000 },
      { kind: "labour", description: "Fitting", qty: 1, unit_price_cents: 115000 },
      { kind: "part", description: "Odd", qty: 1, unit_price_cents: 0 },
    ],
  });
  fd.append("lines_incl_vat", "on");
  const incl = newDocumentLines(fd, 1500, parseRandsToCents, exVatCents);
  assert.ok("lines" in incl);
  assert.equal(incl.lines[0].unit_price_cents, 39130);
  // A price with no description is a mistake, not a line; an empty form has no lines.
  const bad = new FormData();
  bad.append("line_description", " "); bad.append("line_unit_price", "10");
  assert.deepEqual(newDocumentLines(bad, 1500, parseRandsToCents, exVatCents), { error: "need-description" });
  assert.deepEqual(newDocumentLines(new FormData(), 1500, parseRandsToCents, exVatCents), { lines: [] });
  const many = new FormData();
  for (let i = 0; i <= NEW_DOC_MAX_LINES; i++) { many.append("line_description", `L${i}`); many.append("line_unit_price", "1"); }
  assert.deepEqual(newDocumentLines(many, 1500, parseRandsToCents, exVatCents), { error: "too-many-lines" });
});
