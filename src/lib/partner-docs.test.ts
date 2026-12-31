import assert from "node:assert/strict";
import test from "node:test";
import { customerMoney, defaultDueDate, dueAfterIssueChange, invoiceInCreditCents, invoiceOwedCents, isUnnumbered, shownNumber, type DocKind, type DocStatus } from "./partner-docs";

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
  row("Fitting", "labour", "", "R1 150");
  row("Bleeding the brakes", "labour", "2,5", "650");
  row("Odd", "nonsense", "1", "");
  assert.deepEqual(newDocumentLines(fd, 1500, parseRandsToCents, exVatCents), {
    lines: [
      { kind: "part", part_no: null, description: "Brake pads", qty: 2, unit_price_cents: 45000 },
      { kind: "labour", part_no: null, description: "Fitting", qty: 1, unit_price_cents: 115000 },
      // Typed with a comma, as it is without signal and on most phones here: it was read as 2 (29 Dec 2026).
      { kind: "labour", part_no: null, description: "Bleeding the brakes", qty: 2.5, unit_price_cents: 65000 },
      { kind: "part", part_no: null, description: "Odd", qty: 1, unit_price_cents: 0 },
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
  // What was typed and cannot be read is said. A price became R0,00 and a quantity one, without a word (31 Dec 2026).
  const typed = (qty: string, price: string) => {
    const one = new FormData();
    one.append("line_description", "Belt"); one.append("line_qty", qty); one.append("line_unit_price", price);
    return newDocumentLines(one, 1500, parseRandsToCents, exVatCents);
  };
  for (const price of ["1,2345", "abc", "-50"]) assert.deepEqual(typed("1", price), { error: "line-price" }, price);
  for (const qty of ["x", "0", "-1"]) assert.deepEqual(typed(qty, "10"), { error: "stock-need-qty" }, qty);
  const many = new FormData();
  for (let i = 0; i <= NEW_DOC_MAX_LINES; i++) { many.append("line_description", `L${i}`); many.append("line_unit_price", "1"); }
  assert.deepEqual(newDocumentLines(many, 1500, parseRandsToCents, exVatCents), { error: "too-many-lines" });
});

test("defaultDueDate counts from the day it is in South Africa, not on the server", () => {
  // 00:30 on 29 December in South Africa is still 28 December in London, where the server keeps its time.
  const justAfterMidnight = new Date("2026-12-28T22:30:00Z");
  assert.equal(defaultDueDate("quote", justAfterMidnight, 14, 30), "2027-01-12");
  assert.equal(defaultDueDate("invoice", justAfterMidnight, 14, 30), "2027-01-28");
  assert.equal(defaultDueDate("quote", new Date("2026-12-29T10:00:00Z"), 0, 30), "2026-12-29");
});

test("a save kept from before several lines could be typed still brings its one line", async () => {
  const { newDocumentLines, typedLinesOf } = await import("./partner-docs");
  const { parseRandsToCents, exVatCents } = await import("./money");
  const old = new FormData();
  for (const [name, value] of [["description", "Fitting"], ["kind", "labour"], ["qty", "2,5"], ["unit_price", "R1 150"], ["incl_vat", "on"]]) old.append(name, value);
  assert.deepEqual(newDocumentLines(typedLinesOf(old), 1500, parseRandsToCents, exVatCents), {
    lines: [{ kind: "labour", part_no: null, description: "Fitting", qty: 2.5, unit_price_cents: 100000 }],
  });
  const now = new FormData();
  now.append("line_description", "Fitting");
  assert.equal(typedLinesOf(now), now);
});

test("changing a line that stands there refuses what cannot be read, instead of making it 1 or R0", async () => {
  const { changedLine } = await import("./partner-docs");
  const { parseRandsToCents, exVatCents } = await import("./money");
  const change = (values: Record<string, string>) => {
    const fd = new FormData();
    for (const [name, value] of Object.entries({ description: "Fitting", kind: "labour", qty: "1", unit_price: "100", ...values })) fd.append(name, value);
    return changedLine(fd, 1500, parseRandsToCents, exVatCents);
  };
  assert.deepEqual(change({ qty: "2,5", part_no: " F-1 " }), { line: { kind: "labour", part_no: "F-1", description: "Fitting", qty: 2.5, unit_price_cents: 10000 } });
  assert.deepEqual(change({ unit_price: "115", incl_vat: "on" }), { line: { kind: "labour", part_no: null, description: "Fitting", qty: 1, unit_price_cents: 10000 } });
  // Free is a price; nothing typed is not.
  assert.deepEqual(change({ unit_price: "0" }), { line: { kind: "labour", part_no: null, description: "Fitting", qty: 1, unit_price_cents: 0 } });
  assert.deepEqual(change({ description: " " }), { error: "need-description" });
  for (const qty of ["", "0", "x"]) assert.deepEqual(change({ qty }), { error: "stock-need-qty" }, qty);
  for (const unit_price of ["", "abc", "-5"]) assert.deepEqual(change({ unit_price }), { error: "line-price" }, unit_price);
});
