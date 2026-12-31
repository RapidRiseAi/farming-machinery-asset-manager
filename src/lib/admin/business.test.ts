import { test } from "node:test";
import assert from "node:assert/strict";
import { businessNumbers, type BizFarm } from "./business";

// 9 Dec 2026, 10:00 SAST.
const now = new Date("2026-12-09T08:00:00Z");
const farm = (id: string, created: string, is_test = false): BizFarm => ({ id, is_test, created_at: created, deleted_at: null });

test("money in, money owed, sign-ups, cancellations and trials, real farms only", () => {
  const n = businessNumbers({
    now,
    farms: [farm("a", "2026-12-02T08:00:00Z"), farm("b", "2026-10-01T08:00:00Z"), farm("t", "2026-12-05T08:00:00Z", true)],
    subs: [
      { farm_id: "a", status: "trialing", created_at: "2026-12-02T08:00:00Z", cancelled_at: null, trial_ends_on: "2026-12-16" },
      { farm_id: "b", status: "non_renewing", created_at: "2026-10-01T08:00:00Z", cancelled_at: "2026-12-04T08:00:00Z", trial_ends_on: null },
      { farm_id: "t", status: "trialing", created_at: "2026-12-05T08:00:00Z", cancelled_at: null, trial_ends_on: "2026-12-10" },
    ],
    invoices: [
      { id: "i1", farm_id: "b", status: "open", total_incl_cents: 75000, amount_paid_cents: 25000 },
      { id: "i2", farm_id: "b", status: "paid", total_incl_cents: 75000, amount_paid_cents: 75000 },
      { id: "i3", farm_id: "t", status: "open", total_incl_cents: 99900, amount_paid_cents: 0 },
      // Money was paid back on this one: it stands open again, and nobody owes it.
      { id: "i4", farm_id: "b", status: "open", total_incl_cents: 20000, amount_paid_cents: 0 },
    ],
    refunded: new Set(["i4"]),
    payments: [
      { farm_id: "b", amount_incl_cents: 75000, paid_at: "2026-12-01T08:00:00Z" },
      { farm_id: "b", amount_incl_cents: -5000, paid_at: "2026-12-03T08:00:00Z" },
      { farm_id: "b", amount_incl_cents: 75000, paid_at: "2026-11-01T08:00:00Z" },
      { farm_id: "t", amount_incl_cents: 99900, paid_at: "2026-12-06T08:00:00Z" },
    ],
  });
  assert.equal(n.collectedThisMonthCents, 70000);
  assert.equal(n.collectedLastMonthCents, 75000);
  assert.equal(n.owedCents, 50000);
  assert.equal(n.openInvoices, 1);
  assert.equal(n.newThisMonth, 1);
  assert.equal(n.cancelledThisMonth, 1);
  assert.equal(n.trialsEndingThisWeek, 0); // a's ends on the 16th, a day past the week; the test farm's is left out
});

test("a payment at 01:00 SAST on the 1st is this month's, and test farms count when asked", () => {
  const n = businessNumbers({
    now: new Date("2026-12-01T05:00:00Z"),
    farms: [farm("a", "2026-11-30T23:30:00Z"), farm("t", "2026-11-01T08:00:00Z", true)],
    subs: [{ farm_id: "t", status: "trialing", created_at: "2026-11-01T08:00:00Z", cancelled_at: null, trial_ends_on: "2026-12-07" }],
    invoices: [],
    payments: [{ farm_id: "a", amount_incl_cents: 10000, paid_at: "2026-11-30T23:00:00Z" }], // 01:00 SAST on 1 Dec
    includeTest: true,
  });
  assert.equal(n.collectedThisMonthCents, 10000);
  assert.equal(n.newThisMonth, 1); // signed up 01:30 SAST on 1 Dec
  assert.equal(n.trialsEndingThisWeek, 1); // the 7th is within today and six days on
});
