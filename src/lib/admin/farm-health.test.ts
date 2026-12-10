import assert from "node:assert/strict";
import test from "node:test";

import { farmHealth } from "./farm-health";

const busy = { status: "active", machines: 12, people: 5, signedIn7d: 4, jobsThisMonth: 3, daysQuiet: 0 };

test("a busy business is healthy with nothing against it", () => {
  assert.deepEqual(farmHealth(busy), { score: 100, level: "healthy", reasons: [] });
});

test("drifting away costs points, and says why, biggest first", () => {
  assert.deepEqual(farmHealth({ ...busy, daysQuiet: 16, signedIn7d: 0, jobsThisMonth: 0 }), {
    score: 60, level: "watch", reasons: ["quiet14", "nobodySignedIn", "noJobs"],
  });
  // Signed up, never added a vehicle, never came back: at risk.
  assert.deepEqual(farmHealth({ status: "trial", machines: 0, people: 1, signedIn7d: 0, jobsThisMonth: 0, daysQuiet: null }), {
    score: 10, level: "risk", reasons: ["noVehicles", "neverUsed", "nobodySignedIn", "onePerson", "noJobs"],
  });
  assert.equal(farmHealth({ ...busy, status: "suspended" })?.level, "watch");
  assert.equal(farmHealth({ ...busy, status: "suspended", daysQuiet: 40 })?.score, 25);
});

test("the edges: 7, 14 and 30 days quiet; never below zero; no score once closed", () => {
  assert.equal(farmHealth({ ...busy, daysQuiet: 6 })?.score, 100);
  assert.equal(farmHealth({ ...busy, daysQuiet: 7 })?.score, 90);
  assert.equal(farmHealth({ ...busy, daysQuiet: 14 })?.score, 80);
  assert.equal(farmHealth({ ...busy, daysQuiet: 30 })?.score, 65);
  assert.equal(farmHealth({ status: "suspended", machines: 0, people: 1, signedIn7d: 0, jobsThisMonth: 0, daysQuiet: 90 })?.score, 0);
  assert.equal(farmHealth({ ...busy, status: "cancelled" }), null);
});

test("every level and reason has words in both languages (the keys are built at runtime)", async () => {
  const { t } = await import("@/lib/i18n");
  const reasons = ["suspended", "noVehicles", "neverUsed", "quiet30", "quiet14", "quiet7", "nobodySignedIn", "onePerson", "noJobs"];
  for (const lang of ["en", "af"] as const) {
    for (const key of [...reasons.map((r) => `adminHealth.reason.${r}`), ...["healthy", "watch", "risk"].map((l) => `adminHealth.level.${l}`)]) {
      assert.notEqual(t(key, lang), key, `${lang}: ${key}`);
    }
  }
});
