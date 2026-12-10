import assert from "node:assert/strict";
import test from "node:test";

import { summariseSentry, summariseUptime } from "./monitors";

const now = new Date("2026-12-10T10:00:00Z");
const issue = (id: string, firstSeen: string, lastSeen: string) => ({
  id, title: `Error ${id}`, permalink: `https://rapid-rise-ai.sentry.io/issues/${id}/`, firstSeen, lastSeen, count: "3",
});

test("Sentry: open issues, new in the last day, the three most recent", () => {
  const s = summariseSentry([
    issue("1", "2026-12-01T00:00:00Z", "2026-12-09T08:00:00Z"),
    issue("2", "2026-12-10T02:00:00Z", "2026-12-10T09:00:00Z"),
    issue("3", "2026-12-09T11:00:00Z", "2026-12-09T11:30:00Z"),
    issue("4", "2026-11-20T00:00:00Z", "2026-11-21T00:00:00Z"),
  ], now);
  assert.equal(s.state, "ok");
  if (s.state !== "ok") return;
  assert.equal(s.open, 4);
  assert.equal(s.capped, false);
  // 2 (02:00 today) and 3 (11:00 yesterday) are within 24 hours of 10:00; 1 and 4 are older.
  assert.equal(s.new24h, 2);
  assert.deepEqual(s.top.map((i) => i.id), ["2", "3", "1"]);
  assert.equal(s.top[0].count, 3);
});

test("Sentry: a full page says so, and an error body is not a healthy zero", () => {
  const many = Array.from({ length: 100 }, (_, i) => issue(String(i), "2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z"));
  const s = summariseSentry(many, now);
  assert.equal(s.state === "ok" && s.capped, true);
  assert.equal(summariseSentry({ detail: "Invalid token" }, now).state, "error");
  assert.equal(summariseSentry(null, now).state, "error");
});

test("UptimeRobot: down monitors and the worst ratios, paused ones left out", () => {
  const u = summariseUptime({
    stat: "ok",
    monitors: [
      { friendly_name: "FLEETWISE app", status: 2, custom_uptime_ratio: "99.980-99.950" },
      { friendly_name: "FLEETWISE sign-in", status: 9, custom_uptime_ratio: "98.500-99.700" },
      { friendly_name: "Old check", status: 0, custom_uptime_ratio: "10.000-20.000" },
    ],
  });
  assert.equal(u.state, "ok");
  if (u.state !== "ok") return;
  assert.equal(u.down, 1);
  assert.equal(u.worst7d, 98.5);
  assert.equal(u.worst30d, 99.7);
  assert.deepEqual(u.monitors.map((m) => [m.name, m.up, m.paused]), [
    ["FLEETWISE app", true, false], ["FLEETWISE sign-in", false, false], ["Old check", false, true],
  ]);
});

test("UptimeRobot: a refused key or an odd body is an error, not all-up", () => {
  assert.equal(summariseUptime({ stat: "fail", error: { type: "invalid_parameter" } }).state, "error");
  assert.equal(summariseUptime({ stat: "ok" }).state, "error");
  const none = summariseUptime({ stat: "ok", monitors: [] });
  assert.equal(none.state === "ok" && none.worst30d, null);
});
