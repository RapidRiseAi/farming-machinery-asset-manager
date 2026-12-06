import assert from "node:assert/strict";
import test from "node:test";

import { warrantyNeedsAttention, warrantyStatus } from "./compliance";

// 6 Dec 2026, the day a 2022 warranty was found leading the dashboard.
const now = new Date("2026-12-06T10:00:00Z");
const tractor = (warranty_expiry_date: string | null, warranty_expiry_hours: number | null, current_reading: number | null) =>
  ({ warranty_expiry_date, warranty_expiry_hours, meter_type: "hours", current_reading });

test("an old ended warranty is a fact, not something needing attention", () => {
  const jd = tractor("2022-03-15", 3000, 4806);
  assert.equal(warrantyStatus(jd, undefined, undefined, now), "expired", "the fact stays: the machine page still shows it expired");
  assert.equal(warrantyNeedsAttention(jd, now), null);
  assert.equal(warrantyNeedsAttention({ ...jd, meter_type: "km", warranty_expiry_hours: null }, now), null);
});

test("a warranty ending soon, or ended within 30 days, is listed", () => {
  assert.equal(warrantyNeedsAttention(tractor("2026-12-20", null, null), now), "expiring");
  assert.equal(warrantyNeedsAttention(tractor("2026-11-20", null, null), now), "expired");
  assert.equal(warrantyNeedsAttention(tractor("2026-11-05", null, null), now), null, "31 days ago is off the list");
  assert.equal(warrantyNeedsAttention(tractor("2027-06-30", null, null), now), null, "far off is not listed either");
});

test("a warranty ended by hours is listed only just past the limit", () => {
  assert.equal(warrantyNeedsAttention(tractor("2027-06-30", 5000, 4970), now), "expiring", "within the 50-hour lead");
  assert.equal(warrantyNeedsAttention(tractor("2027-06-30", 5000, 5030), now), "expired", "30 hours past");
  assert.equal(warrantyNeedsAttention(tractor(null, 5000, 5400), now), null, "400 hours past");
});
