import { test } from "node:test";
import assert from "node:assert/strict";

import { computeConsumption, highFillOf, latestInterval, trendBars, type FuelIssueRow } from "./fuel";

const row = (date: string, litres: number, meter: number | null): FuelIssueRow => ({ id: `${date}-${litres}`, date, litres, meter_reading: meter, cost_cents: null });

test("each fill's litres belong to the distance since the one before", () => {
  const c = computeConsumption([row("2026-10-01", 40, 100_000), row("2026-10-08", 45, 100_500), row("2026-10-15", 55, 101_000)], "km");
  assert.deepEqual([c.litres, c.meterSpan, c.intervals, c.display], [100, 1000, 2, 10]);
});

test("a fill nobody read the meter at is counted with the next one that was", () => {
  // 45 L read at 100 500 km, with 20 L taken in between: 65 L over 500 km, not 45. The same figures as fuel_cards.sql.
  const c = computeConsumption([row("2026-10-07", 40, 100_400), row("2026-10-09", 20, null), row("2026-10-11", 45, 100_900)], "km");
  assert.deepEqual([c.litres, c.display, c.trend[0].litres], [65, 13, 65]);
  // On the day of the later reading it counts, on the day of the earlier one it was already in the tank.
  const sameDays = computeConsumption([row("2026-10-07", 40, 100_400), row("2026-10-07", 10, null), row("2026-10-11", 5, null), row("2026-10-11", 45, 100_900)], "km");
  assert.equal(sameDays.litres, 50);
});

test("a fill after the last reading waits for the next one, and a reading written late takes nothing away", () => {
  assert.equal(computeConsumption([row("2026-10-07", 40, 400), row("2026-10-11", 45, 500), row("2026-10-12", 30, null)], "hours").litres, 45);
  assert.equal(computeConsumption([row("2026-10-11", 40, 400), row("2026-10-09", 9, null), row("2026-10-07", 45, 500)], "hours").litres, 45);
});

test("nothing is said about a vehicle without a meter or with one reading", () => {
  assert.equal(computeConsumption([row("2026-10-07", 40, 400)], "hours").display, null);
  assert.equal(computeConsumption([row("2026-10-07", 40, 400), row("2026-10-08", 40, 500)], "none").display, null);
});

// The same figures as supabase/tests/fuel_cards.sql: a tractor on 6 L an hour, 100 L an hour later, then twice the usual.
const TRACTOR = [
  row("2026-10-01", 100, 1000), row("2026-10-04", 120, 1020), row("2026-10-07", 120, 1040), row("2026-10-10", 120, 1060),
  row("2026-10-10", 100, 1061), row("2026-10-13", 120, 1081), row("2026-10-16", 240, 1101),
];

test("one odd fill does not hide the next: the usual is all the litres over all the hours", () => {
  const { trend, display } = computeConsumption(TRACTOR, "hours");
  const last = latestInterval(trend)!;
  assert.equal(last.usual!.toFixed(2), "7.16");
  assert.equal(last.high, true, "twice the usual, unseen");
  // With the odd fill as the latest one it is high as well, and the fill after it is not.
  assert.equal(latestInterval(trend.slice(0, 4))!.high, true);
  assert.equal(latestInterval(trend.slice(0, 5))!.high, false);
  // Said the same way as the figure beside it.
  assert.equal(latestInterval([...trend, trend[0]])!.usual!.toFixed(4), display!.toFixed(4));
  // Per 100 km for a vehicle that counts kilometres.
  const km = computeConsumption([row("2026-10-01", 40, 1000), row("2026-10-02", 50, 1500), row("2026-10-03", 60, 2000), row("2026-10-04", 70, 2500)], "km");
  assert.equal(latestInterval(km.trend)!.usual, 11);
});

test("high is what the owner said is high", () => {
  const { trend } = computeConsumption(TRACTOR, "hours");
  assert.equal(latestInterval(trend, highFillOf({ fuel_anomaly_pct: 80 }))!.high, false);
  assert.equal(latestInterval(trend, highFillOf({ fuel_anomaly_pct: "20", fuel_anomaly_min_history: 5 }))!.high, true);
  assert.equal(latestInterval(trend, highFillOf({ fuel_anomaly_min_history: 6 }))!.high, false, "judged with too little to go by");
  assert.deepEqual(highFillOf({ fuel_anomaly_pct: "x", fuel_anomaly_min_history: 0 }), { pct: 50, minHistory: 3 });
});

test("one odd fill does not flatten the chart", () => {
  const bars = trendBars(computeConsumption(TRACTOR, "hours").trend);
  assert.deepEqual(bars.map((b) => b.high), [false, false, false, true, false, true]);
  assert.equal(bars[3].pct, 100);
  assert.ok(bars[0].pct >= 20, `the usual is drawn ${bars[0].pct}% high`);
  // Nothing odd: the highest fills the chart, also under one litre an hour.
  assert.deepEqual(trendBars(computeConsumption([row("2026-10-01", 5, 0), row("2026-10-02", 5, 10), row("2026-10-03", 4, 20)], "hours").trend).map((b) => b.pct), [100, 80]);
});
