import assert from "node:assert/strict";
import test from "node:test";

import { customerEconomics, monthlyRecurringCents, type EconInvoice } from "./economics";

const now = new Date("2026-12-10T10:00:00Z");
const inv = (over: Partial<EconInvoice>): EconInvoice => ({
  farm_id: "a", kind: "period", status: "paid", billing_period: "monthly", period_start: "2026-12-01", issued_on: "2026-12-01",
  total_incl_cents: 0, ai_usage_incl_cents: 0, storage_incl_cents: 0, ...over,
});

test("a regular bill's recurring part: AI use and storage out, a year's bill as a twelfth", () => {
  assert.equal(monthlyRecurringCents(inv({ total_incl_cents: 100000, ai_usage_incl_cents: 2500, storage_incl_cents: 4900 })), 92600);
  // R7 300 for a year (ten months' price) is R608,33 a month.
  assert.equal(monthlyRecurringCents(inv({ billing_period: "annual", total_incl_cents: 730000 })), 60833);
  assert.equal(monthlyRecurringCents(inv({ total_incl_cents: 1000, ai_usage_incl_cents: 3000 })), 0);
});

test("MRR, sign-up to paid, and margin per customer", () => {
  const e = customerEconomics({
    now,
    farms: [
      { id: "a", name: "Alpha", is_test: false, deleted_at: null, billed_through: null },
      { id: "a2", name: "Alpha north", is_test: false, deleted_at: null, billed_through: "a" },
      { id: "b", name: "Bravo", is_test: false, deleted_at: null, billed_through: null },
      { id: "c", name: "Charlie", is_test: false, deleted_at: null, billed_through: null },
      { id: "t", name: "Test farm", is_test: true, deleted_at: null, billed_through: null },
    ],
    subs: [
      { farm_id: "a", status: "active", created_at: "2026-10-01T00:00:00Z", trial_ends_on: "2026-10-15" },
      { farm_id: "b", status: "cancelled", created_at: "2026-10-01T00:00:00Z", trial_ends_on: "2026-10-15" },
      { farm_id: "c", status: "trialing", created_at: "2026-12-01T00:00:00Z", trial_ends_on: "2026-12-20" },
      { farm_id: "t", status: "active", created_at: "2026-10-01T00:00:00Z", trial_ends_on: "2026-10-15" },
    ],
    invoices: [
      // Alpha: November's and December's monthly bills; December's is the latest and counts.
      inv({ farm_id: "a", period_start: "2026-11-01", issued_on: "2026-11-01", total_incl_cents: 70000 }),
      inv({ farm_id: "a", period_start: "2026-12-01", issued_on: "2026-12-01", total_incl_cents: 75000, ai_usage_incl_cents: 5000, status: "open" }),
      // Bravo paid once, then cancelled: no MRR.
      inv({ farm_id: "b", period_start: "2026-10-16", issued_on: "2026-10-16", total_incl_cents: 36500 }),
      // A voided bill counts for nothing.
      inv({ farm_id: "a", period_start: "2026-12-02", issued_on: "2026-12-02", total_incl_cents: 999999, status: "void" }),
      inv({ farm_id: "t", total_incl_cents: 50000 }),
    ],
    payments: [
      { farm_id: "a", amount_incl_cents: 70000, paid_at: "2026-11-01T08:00:00Z" },
      { farm_id: "b", amount_incl_cents: 36500, paid_at: "2026-10-16T08:00:00Z" },
      { farm_id: "t", amount_incl_cents: 50000, paid_at: "2026-12-01T08:00:00Z" },
    ],
    costs: [
      // Alpha's own site and its second site both cost us; they add up under Alpha.
      { farm_id: "a", cost_cents: 2650, billed_cents: 3445 },
      { farm_id: "a2", cost_cents: 350, billed_cents: 455 },
      { farm_id: "t", cost_cents: 999, billed_cents: 0 },
    ],
  });
  assert.equal(e.mrrCents, 70000);
  assert.equal(e.payingCustomers, 1);
  // Alpha and Bravo finished their trials and both paid; Charlie is still on trial; the test farm is out.
  assert.equal(e.trialsEnded, 2);
  assert.equal(e.trialsPaid, 2);
  const alpha = e.rows.find((r) => r.farmId === "a");
  assert.ok(alpha);
  assert.equal(alpha.billedThisMonthCents, 75000);
  assert.equal(alpha.paidThisMonthCents, 0);
  assert.equal(alpha.directCostCents, 3000);
  assert.equal(alpha.marginCents, 72000);
  assert.equal(e.rows.some((r) => r.farmId === "a2" || r.farmId === "t"), false);
});

test("test accounts come back when asked for", () => {
  const e = customerEconomics({
    now,
    farms: [{ id: "t", name: "Test farm", is_test: true, deleted_at: null, billed_through: null }],
    subs: [{ farm_id: "t", status: "active", created_at: "2026-10-01T00:00:00Z", trial_ends_on: null }],
    invoices: [inv({ farm_id: "t", total_incl_cents: 50000 })],
    payments: [],
    costs: [],
    includeTest: true,
  });
  assert.equal(e.mrrCents, 50000);
  assert.equal(e.rows[0]?.isTest, true);
});
