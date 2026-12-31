import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardEntry } from "./calendar-board";
import { dueByMeter, monthCounts } from "./calendar-counts";

const entry = (day: string, over: Partial<BoardEntry> = {}): BoardEntry => ({
  key: day, kind: "service_due", id: day, day, state: "ok", title: "x", short: "x", line: "", href: "/", badge: null, time: null, task: null, done: false, ahead: false, ...over,
});

test("coming up is what is still ahead, never an open job card of weeks ago", () => {
  const month = [
    entry("2026-12-08", { kind: "job_card", state: "due_soon" }),
    entry("2026-12-12", { state: "overdue" }),
    entry("2026-12-30"),
    entry("2026-12-30", { done: true }),
    entry("2026-12-31", { state: "due_soon" }),
    entry("2027-01-02", { state: "due_soon" }),
  ];
  assert.deepEqual(monthCounts(month, "2026-12", "2026-12-30"), { rows: 5, late: 1, ahead: 2 });
});

test("a month ahead counts what its list shows, a repeating task on each of its days", () => {
  const month = [entry("2027-01-06", { ahead: true }), entry("2027-01-13", { ahead: true }), entry("2027-01-20", { state: "due_soon" })];
  assert.deepEqual(monthCounts(month, "2027-01", "2026-12-30"), { rows: 3, late: 0, ahead: 3 });
});

test("a service is due by its meter when its date does not say so", () => {
  const today = "2026-12-30";
  const due = (status: string, next_due_date: string | null) => dueByMeter({ status, next_due_date }, today, 14);
  assert.equal(due("overdue", null), true, "no date at all");
  assert.equal(due("overdue", "2027-08-13"), true, "the hours ran out long before the year did");
  assert.equal(due("overdue", "2026-11-20"), false, "late by its date: on the calendar already");
  assert.equal(due("overdue", today), false, "due today by its date");
  assert.equal(due("due_soon", "2027-07-06"), true);
  assert.equal(due("due_soon", "2027-01-10"), false, "inside the farm's days: on the calendar on the 10th");
  assert.equal(due("ok", null), false);
});
