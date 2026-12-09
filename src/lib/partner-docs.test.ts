import assert from "node:assert/strict";
import test from "node:test";
import { customerMoney, type DocKind, type DocStatus } from "./partner-docs";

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
