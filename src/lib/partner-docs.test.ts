import assert from "node:assert/strict";
import test from "node:test";
import { customerMoney, dueAfterIssueChange, type DocKind, type DocStatus } from "./partner-docs";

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
