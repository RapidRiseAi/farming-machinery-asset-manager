import { test } from "node:test";
import assert from "node:assert/strict";
import { meterDueAround, usualPerDay } from "@/app/(app)/machines/[id]/service-due";

const today = "2026-12-28";

test("the usual pace: the last 90 days, two readings a week or more apart", () => {
  assert.equal(usualPerDay([{ reading: 4700, reading_date: "2026-11-28" }, { reading: 4800, reading_date: "2026-12-18" }], today), 5);
  // One reading, readings too close, or only old ones say nothing.
  assert.equal(usualPerDay([{ reading: 4700, reading_date: "2026-12-20" }], today), null);
  assert.equal(usualPerDay([{ reading: 4700, reading_date: "2026-12-20" }, { reading: 4710, reading_date: "2026-12-24" }], today), null);
  assert.equal(usualPerDay([{ reading: 1000, reading_date: "2026-01-01" }, { reading: 2000, reading_date: "2026-03-01" }], today), null);
  // A meter that has not moved has no pace.
  assert.equal(usualPerDay([{ reading: 4700, reading_date: "2026-11-01" }, { reading: 4700, reading_date: "2026-12-01" }], today), null);
});

test("a meter service falls due around the day the pace reaches it, unless its date comes first", () => {
  assert.equal(meterDueAround({ next_due_reading: 4850, next_due_date: null }, 4800, 5, today), "2027-01-07");
  assert.equal(meterDueAround({ next_due_reading: 4850, next_due_date: "2027-01-01" }, 4800, 5, today), null);
  assert.equal(meterDueAround({ next_due_reading: 4850, next_due_date: "2027-06-01" }, 4800, 5, today), "2027-01-07");
  // Already due, no pace, or years away: nothing to estimate.
  assert.equal(meterDueAround({ next_due_reading: 4790, next_due_date: null }, 4800, 5, today), null);
  assert.equal(meterDueAround({ next_due_reading: 4850, next_due_date: null }, 4800, null, today), null);
  assert.equal(meterDueAround({ next_due_reading: 100000, next_due_date: null }, 4800, 5, today), null);
});
