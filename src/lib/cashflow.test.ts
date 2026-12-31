import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_BUCKETS, laterFrom, type CashflowBucket } from "./cashflow";

const rows = (windows: Record<string, [string | null, string | null]>): CashflowBucket[] =>
  EMPTY_BUCKETS.map((b) => ({ ...b, from_date: windows[b.bucket]?.[0] ?? null, to_date: windows[b.bucket]?.[1] ?? null }));

test("after that starts on the first of next month while this month still has days left", () => {
  assert.equal(laterFrom(rows({
    overdue: [null, "2026-12-09"], this_week: ["2026-12-10", "2026-12-13"], next_week: ["2026-12-14", "2026-12-20"],
    this_month: ["2026-12-21", "2026-12-31"], later: ["2027-01-01", null],
  })), "2027-01-01");
});

test("at a month's end it starts after next week, which has gone past the first", () => {
  assert.equal(laterFrom(rows({
    overdue: [null, "2026-12-30"], this_week: ["2026-12-31", "2027-01-03"], next_week: ["2027-01-04", "2027-01-10"],
    this_month: ["2027-01-11", "2026-12-31"], later: ["2027-01-01", null],
  })), "2027-01-11");
});

test("without windows it says nothing of its own", () => {
  assert.equal(laterFrom(EMPTY_BUCKETS), null);
});
