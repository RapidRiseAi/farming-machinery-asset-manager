import { test } from "node:test";
import assert from "node:assert/strict";
import { jobName, jobStanding } from "./jobs";

const ran = { last_started_at: "2026-12-31T01:05:00Z", last_finished_at: "2026-12-31T01:06:00Z", last_ok: true, hours_since: 9 };

test("a nightly job that ran last night is running", () => {
  assert.equal(jobStanding(ran), "ok");
  // Vercel starts a daily job somewhere inside its hour.
  assert.equal(jobStanding({ ...ran, hours_since: 24.9 }), "ok");
  assert.equal(jobStanding({ ...ran, hours_since: "9.2" }), "ok");
});

test("one that stopped, one that hangs and one that failed are three different troubles", () => {
  // Until 31 Dec 2026 the overview only looked at the last run, so a job that no longer ran at all read "All running".
  assert.equal(jobStanding({ ...ran, hours_since: 60 }), "late");
  assert.equal(jobStanding({ ...ran, last_finished_at: null, last_ok: null, hours_since: 3 }), "hung");
  assert.equal(jobStanding({ ...ran, last_ok: false }), "failed");
  // Still busy, minutes after it began.
  assert.equal(jobStanding({ ...ran, last_finished_at: null, last_ok: null, hours_since: 0.1 }), "ok");
});

test("a job is named by what it does, and one without a name keeps its address", () => {
  assert.notEqual(jobName("/api/cron/nightly", "en"), "/api/cron/nightly");
  assert.notEqual(jobName("/api/cron/billing", "af"), jobName("/api/cron/billing", "en"));
  assert.equal(jobName("/api/cron/new-one", "en"), "/api/cron/new-one");
  assert.equal(jobName("toString", "en"), "toString");
});
