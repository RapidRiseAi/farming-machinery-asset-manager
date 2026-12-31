import assert from "node:assert/strict";
import test from "node:test";
import { expenseCategory, expenseMoney } from "./expense-form";
import { invoiceMoney, isDuplicatePurchase } from "./expenses";

const form = (values: Record<string, string>) => {
  const fd = new FormData();
  for (const [name, value] of Object.entries(values)) fd.append(name, value);
  return fd;
};

test("a slip's own VAT never changes what was paid", () => {
  // R1 150 for diesel, which has no VAT, and parts: the paper says R60 VAT.
  assert.deepEqual(invoiceMoney({ typedCents: 115000, inclusive: true, rateBps: 1500, ownVatCents: 6000 }), { exCents: 109000, vatCents: 6000 });
  assert.deepEqual(invoiceMoney({ typedCents: 115000, inclusive: true, rateBps: 1500 }), { exCents: 100000, vatCents: 15000 });
  // Typed before VAT: theirs is put beside the amount.
  assert.deepEqual(invoiceMoney({ typedCents: 100000, inclusive: false, rateBps: 1500, ownVatCents: 14999 }), { exCents: 100000, vatCents: 14999 });
  assert.deepEqual(invoiceMoney({ typedCents: 100000, inclusive: false, rateBps: 1500 }), { exCents: 100000, vatCents: 15000 });
  // At 0% there is no VAT, whatever an old box still holds.
  assert.deepEqual(invoiceMoney({ typedCents: 100000, inclusive: true, rateBps: 0, ownVatCents: 6000 }), { exCents: 100000, vatCents: 0 });
});

test("the form's figures, as a South African types them", () => {
  assert.deepEqual(expenseMoney(form({ amount: "R1 150,00", amount_incl_vat: "on", vat_percent: "15", vat_amount: "60,00" })), {
    amount_cents: 109000, vat_cents: 6000, vat_rate_bps: 1500,
  });
  assert.deepEqual(expenseMoney(form({ amount: "1000", vat_percent: "15", vat_amount: "" })), { amount_cents: 100000, vat_cents: 15000, vat_rate_bps: 1500 });
  // A business that is not registered is not asked for a rate: the caller says which one it gets.
  assert.deepEqual(expenseMoney(form({ amount: "1000", amount_incl_vat: "on" }), { rateWhenNotAsked: 0 }), { amount_cents: 100000, vat_cents: 0, vat_rate_bps: 0 });
});

test("no amount, or one that is all VAT, is not an invoice", () => {
  for (const amount of ["", "abc", "0", "-50"]) assert.equal(expenseMoney(form({ amount, amount_incl_vat: "on", vat_percent: "15" })), null, amount);
  assert.equal(expenseMoney(form({ amount: "60", amount_incl_vat: "on", vat_percent: "15", vat_amount: "60" })), null);
});

test("an amount the bank already knows is not read from the form", () => {
  assert.deepEqual(expenseMoney(form({ amount: "1", vat_percent: "15", vat_amount: "" }), { paidCents: 115000 }), {
    amount_cents: 100000, vat_cents: 15000, vat_rate_bps: 1500,
  });
});

test("a category nobody knows falls back to the caller's", () => {
  assert.equal(expenseCategory(form({ category: "fuel" })), "fuel");
  assert.equal(expenseCategory(form({ category: "<script>" })), "other");
  assert.equal(expenseCategory(form({}), "parts"), "parts");
});

test("only the same paper twice is called a duplicate", () => {
  assert.equal(isDuplicatePurchase({ code: "23505", message: 'duplicate key value violates unique constraint "partner_expenses_supplier_ref_uq"' }), true);
  assert.equal(isDuplicatePurchase({ code: "23505", message: 'duplicate key value violates unique constraint "partner_expenses_bank_line_uq"' }), false);
  assert.equal(isDuplicatePurchase(null), false);
});
