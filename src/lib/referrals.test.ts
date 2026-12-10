import assert from "node:assert/strict";
import test from "node:test";

import { REFERRAL_PERCENT_BPS, referralCode, referralDiscountCents, referralLink } from "./referrals";
import { estimateNextCharge, type PriceRow } from "./billing/view";

test("a code is read as the database stores it, or not at all", () => {
  assert.equal(referralCode("  Agri-Trek-1a2b "), "agri-trek-1a2b");
  for (const bad of ["", "abc", "-starts-with-hyphen", "has space", "../etc", "a".repeat(41), null, undefined, 42]) {
    assert.equal(referralCode(bad), null, String(bad));
  }
});

test("the link a business shares", () => {
  assert.equal(referralLink("https://app.fleet-wise.co.za/", "agri-trek-1a2b"), "https://app.fleet-wise.co.za/r/agri-trek-1a2b");
});

test("the reward mirrors app.billing_derive_invoice_totals", () => {
  // referrals.sql (e): R1 000 less the founding 20% (R200) is R800; 10% of that is R80.
  assert.equal(referralDiscountCents(100000, 20000, REFERRAL_PERCENT_BPS), 8000);
  // Half a cent rounds away from zero, like round() on numeric.
  assert.equal(referralDiscountCents(12345, 0, 1000), 1235);
  assert.equal(referralDiscountCents(12344, 0, 1000), 1234);
  // Never more than what is left, never below nothing.
  assert.equal(referralDiscountCents(5000, 5000, 1000), 0);
  assert.equal(referralDiscountCents(5000, 6000, 1000), 0);
  assert.equal(referralDiscountCents(5000, 0, 10000), 5000);
  assert.equal(referralDiscountCents(5000, 0, 0), 0);
});

test("the billing estimate shows a waiting reward the way the bill will", () => {
  const price: PriceRow = {
    id: "p1",
    version_label: "launch-2026",
    plan: "professional",
    billing_period: "monthly",
    per_vehicle_monthly_incl_cents: 10000,
    months_charged: 1,
    vat_rate_bps: 0,
    status: "active",
    effective_from: null,
    effective_to: null,
  };
  const founding = {
    discount_percent_bps: 2000,
    discount_fixed_cents: null,
    discount_label: "Founding",
    discount_until: null,
    discount_code: null,
  };
  const withCredit = estimateNextCharge({ price, assetCount: 10, vatRegistered: false, subscription: founding, referralCreditBps: 1000 });
  assert.equal(withCredit.kind, "priced");
  if (withCredit.kind !== "priced") return;
  // The same figures referrals.sql (e) asserts on the bill the engine raises.
  assert.equal(withCredit.grossInclCents, 100000);
  assert.equal(withCredit.discountCents, 20000);
  assert.equal(withCredit.referralCents, 8000);
  assert.equal(withCredit.totalInclCents, 72000);

  const without = estimateNextCharge({ price, assetCount: 10, vatRegistered: false, subscription: founding });
  assert.equal(without.kind === "priced" && without.referralCents, 0);
  assert.equal(without.kind === "priced" && without.totalInclCents, 80000);
});
