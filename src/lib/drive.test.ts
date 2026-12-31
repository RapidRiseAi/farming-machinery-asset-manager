import { test } from "node:test";
import assert from "node:assert/strict";
import {
  centsPerLitreFrom, driveCost, forgottenAfter, isStaleDrive, lastHeard, litresPerKmFrom, summariseDrive, thinLine, thinSegments, upkeepCentsPerKmFrom,
  type DrivePoint,
} from "./drive";
import { cleanPoints } from "./map-data";

// A straight road north: 0.009 degrees of latitude is about 1 km.
const T0 = Date.UTC(2026, 10, 30, 4, 0);
const along = (n: number, { stepS = 36, startMs = T0, lat0 = -26, speed = 100 }: { stepS?: number; startMs?: number; lat0?: number; speed?: number } = {}): DrivePoint[] =>
  Array.from({ length: n }, (_, i) => ({ lat: lat0 + i * 0.009, lng: 28, at: new Date(startMs + i * stepS * 1000).toISOString(), speed }));

test("a drive: distance along the road, moving time, average and top speed", () => {
  const s = summariseDrive(along(101)); // 100 steps of 1 km, 36 s each: 100 km in an hour
  assert.ok(s.km != null && Math.abs(s.km - 100) < 1.5, `km ${s.km}`);
  assert.equal(s.gaps, 0);
  assert.equal(s.movingMinutes, 60);
  assert.ok(s.avgKmh != null && Math.abs(s.avgKmh - 100) < 2, `avg ${s.avgKmh}`);
  assert.equal(s.maxKmh, 100);
  assert.equal(s.points, 101);
});

test("a drive left open for days: the hole is a gap, not distance, and not moving time", () => {
  const first = along(51);
  const later = along(11, { startMs: T0 + 3 * 24 * 3600 * 1000, lat0: -26 + 0.009 * 50 });
  const s = summariseDrive([...later, ...first]); // order does not matter
  assert.equal(s.gaps, 1);
  assert.ok(s.km != null && Math.abs(s.km - 60) < 1.5, `km ${s.km}`);
  assert.equal(s.movingMinutes, 36);
});

test("standing still is not moving; a bad fix is neither distance nor speed", () => {
  const parked = Array.from({ length: 20 }, (_, i) => ({ lat: -26, lng: 28, at: new Date(T0 + i * 30_000).toISOString(), speed: 0 }));
  assert.equal(summariseDrive(parked).movingMinutes, 0);
  const jump = [...along(3), { lat: -20, lng: 28, at: new Date(T0 + 3 * 36_000).toISOString(), speed: 900 }];
  const s = summariseDrive(jump);
  assert.ok(s.km != null && s.km < 3, `km ${s.km}`);
  assert.equal(s.maxKmh, 100, "an impossible reported speed is ignored");
});

test("nothing recorded: no distance, no averages", () => {
  const s = summariseDrive([]);
  assert.equal(s.km, null);
  assert.equal(s.avgKmh, null);
  assert.equal(s.firstAt, null);
});

test("thinning for the map keeps the ends and the size, never the distance", () => {
  const line = along(5000).map((p) => [p.lng, p.lat] as [number, number]);
  const thin = thinLine(line, 800);
  assert.equal(thin.length, 800);
  assert.deepEqual(thin[0], line[0]);
  assert.deepEqual(thin.at(-1), line.at(-1));
  const pieces = thinSegments([line.slice(0, 4000), line.slice(4000)], 1000);
  assert.ok(pieces.reduce((n, s) => n + s.length, 0) <= 1001);
  assert.equal(thinLine(line.slice(0, 10), 800).length, 10, "a short line is left alone");
});

test("the cost of a drive: fuel and upkeep from the vehicle's own records", () => {
  const issues = [
    { id: "a", date: "2026-11-01", litres: 50, meter_reading: 10_000, cost_cents: 100_000 },
    { id: "b", date: "2026-11-10", litres: 60, meter_reading: 10_500, cost_cents: 120_000 },
    { id: "c", date: "2026-11-20", litres: 40, meter_reading: 11_000, cost_cents: 84_000 },
  ];
  const lpk = litresPerKmFrom(issues, "km");
  assert.ok(lpk != null && Math.abs(lpk - 0.1) < 1e-9, `L/km ${lpk}`); // 100 L over 1000 km
  assert.equal(litresPerKmFrom(issues, "hours"), null, "a tractor's hours are not km");
  assert.equal(litresPerKmFrom(issues.slice(0, 2), "km"), null, "one interval is a guess");
  const cpl = centsPerLitreFrom(issues);
  assert.ok(cpl != null && Math.abs(cpl - 304_000 / 150) < 1e-6);
  const upkeep = upkeepCentsPerKmFrom(
    [
      { type: "parts", amount_cents: 50_000, occurred_on: "2026-06-01" },
      { type: "labour", amount_cents: 30_000, occurred_on: "2026-07-01" },
      { type: "purchase", amount_cents: 50_000_000, occurred_on: "2026-06-01" },
      { type: "fuel", amount_cents: 999_999, occurred_on: "2026-06-01" },
      { type: "parts", amount_cents: 70_000, occurred_on: "2025-01-01" },
    ],
    [{ reading: 2000, reading_date: "2026-01-10" }, { reading: 10_000, reading_date: "2026-11-20" }],
    "2025-12-03",
  );
  assert.equal(upkeep, 10, "R800 of parts and labour over 8 000 km: 10 cents a km; purchase, fuel and old costs left out");
  const cost = driveCost(262.6, { litresPerKm: 0.1, centsPerLitre: 2000, upkeepCentsPerKm: 10 });
  assert.equal(cost.fuelCents, Math.round(26.26 * 2000));
  assert.equal(cost.upkeepCents, 2626);
  assert.equal(cost.totalCents, (cost.fuelCents ?? 0) + 2626);
  assert.deepEqual(driveCost(100, { litresPerKm: null, centsPerLitre: null, upkeepCentsPerKm: null }).totalCents, null);
  assert.equal(driveCost(null, { litresPerKm: 0.1, centsPerLitre: 2000, upkeepCentsPerKm: 10 }).totalCents, null);
  assert.equal(upkeepCentsPerKmFrom([], [{ reading: 100, reading_date: "2026-11-01" }, { reading: 150, reading_date: "2026-11-02" }], "2026-01-01"), null, "50 km is too short");
});

test("a drive with nothing heard for three hours looks forgotten", () => {
  const now = new Date(T0 + 4 * 3600 * 1000);
  assert.equal(isStaleDrive(new Date(T0).toISOString(), new Date(T0).toISOString(), now), true);
  assert.equal(isStaleDrive(new Date(T0 + 2 * 3600 * 1000).toISOString(), new Date(T0).toISOString(), now), false);
  assert.equal(isStaleDrive(null, new Date(T0 + 3.5 * 3600 * 1000).toISOString(), now), false);
});

test("a drive on a trip may be quiet for as long as the trip was planned to take", () => {
  const started = new Date(T0).toISOString();
  const hours = (n: number) => new Date(T0 + n * 3600 * 1000);
  assert.equal(isStaleDrive(null, started, hours(5), forgottenAfter({ plannedSeconds: 4 * 3600 })), false, "still on its way");
  assert.equal(isStaleDrive(null, started, hours(8), forgottenAfter({ plannedSeconds: 4 * 3600 })), true);
  assert.equal(isStaleDrive(null, started, hours(11), forgottenAfter({ plannedSeconds: null })), false, "nobody planned how long");
  assert.equal(isStaleDrive(null, started, hours(13), forgottenAfter({})), true);
  assert.equal(forgottenAfter(null), 3 * 3600 * 1000);
});

test("the last thing heard is the latest of its route, its stops and its place", () => {
  assert.equal(lastHeard(["2026-12-06T19:22:28+00:00", null, "2026-12-06T21:40:00+02:00", undefined]), "2026-12-06T21:40:00+02:00", "19:40 in UTC");
  assert.equal(lastHeard([null, undefined]), null);
});

test("a position rougher than 100 m is not kept: a network fix is not a route", () => {
  const now = new Date(T0);
  const pts = cleanPoints([
    { lat: -26, lng: 28, at: new Date(T0).toISOString(), accuracy: 50_000 },
    { lat: -26, lng: 28, at: new Date(T0).toISOString(), accuracy: 12 },
    { lat: -26, lng: 28, at: new Date(T0).toISOString() },
  ], now);
  assert.equal(pts.length, 2, "the 50 km fix is dropped; no accuracy reported is kept");
});
