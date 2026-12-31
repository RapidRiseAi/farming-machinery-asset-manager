import assert from "node:assert/strict";
import test from "node:test";
import { advanceByCadence, isDue, isLive, scheduleNetCents, scheduleTotalCents, timesAYear, type ScheduleLine } from "./recurring";

const line = (qty: number, unit_price_cents: number, discount_cents = 0): ScheduleLine =>
  ({ id: "x", sort_order: 0, description: "x", qty, unit_price_cents, discount_cents });

test("the discount on the whole invoice comes off before the VAT, and never below nothing", () => {
  // The one on the screen that promised R2 760,00 and went out at R2 645,00.
  const lines = [line(1, 180000), line(1, 60000)];
  assert.equal(scheduleTotalCents(lines, 1500), 276000);
  assert.equal(scheduleNetCents(lines, 10000), 230000);
  assert.equal(scheduleTotalCents(lines, 1500, 10000), 264500);
  assert.equal(scheduleNetCents(lines, 999999999), 0);
  assert.equal(scheduleTotalCents([], 1500, 10000), 0);
  // A line's own discount is taken off that line, and a line cannot go below nothing either.
  assert.equal(scheduleNetCents([line(2.5, 10000, 5000), line(1, 1000, 5000)]), 20000);
});

test("a date at the end of a month stays at the end of the next one", () => {
  assert.equal(advanceByCadence("2027-01-31", "monthly"), "2027-02-28");
  assert.equal(advanceByCadence("2028-01-31", "monthly"), "2028-02-29");
  assert.equal(advanceByCadence("2026-11-30", "quarterly"), "2027-02-28");
  assert.equal(advanceByCadence("2028-02-29", "yearly"), "2029-02-28");
  assert.equal(advanceByCadence("2026-12-28", "weekly"), "2027-01-04");
  assert.equal(advanceByCadence("2026-12-15", "monthly"), "2027-01-15");
});

test("due goes by the South African day, on or after its date, and never once it has ended", () => {
  const s = { active: true, ends_on: null, next_issue_date: "2026-12-30" };
  assert.equal(isDue(s, "2026-12-29"), false);
  assert.equal(isDue(s, "2026-12-30"), true);
  assert.equal(isDue({ ...s, active: false }, "2026-12-30"), false);
  assert.equal(isDue({ ...s, ends_on: "2026-12-29" }, "2026-12-30"), false);
  assert.equal(isLive({ ...s, ends_on: "2026-12-30" }), true);
});

test("how often it comes round in a year", () => {
  assert.deepEqual((["weekly", "monthly", "quarterly", "yearly"] as const).map(timesAYear), [52, 12, 4, 1]);
});
