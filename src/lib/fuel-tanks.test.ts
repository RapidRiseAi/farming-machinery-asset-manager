import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dipMargin, tankStanding, type TankBalanceRow } from "./fuel-tanks";

const row = (o: Partial<TankBalanceRow> = {}): TankBalanceRow => ({
  tank_id: "t", delivered_litres: "22000", issued_litres: "20296", balance_litres: "4202", dipped_on: "2026-11-30", dip_litres: "2455",
  book_at_dip_litres: "2829", since_bought_litres: "2500", since_drawn_litres: "829", since_moved_litres: "76", previous_dip_on: "2026-10-31", ...o,
});

test("a tank is read from its last measurement, and the measurement against the one before it", () => {
  const s = tankStanding(row(), 10000);
  assert.deepEqual([s.known, s.litres, s.percent, s.low, s.belowZero, s.since], [true, 4202, 42, false, false, "2026-11-30"]);
  assert.deepEqual([s.bought, s.drawn, s.moved], [2500, 829, 76]);
  // 374 litres of a 10 000 litre tank: within 5 percent of what it holds.
  assert.deepEqual(s.measured, { on: "2026-11-30", litres: 2455, expected: 2829, off: -374, close: false, large: false });
  assert.equal(tankStanding(row(), 5000).measured?.large, true);
  // Sixty litres of ten thousand is the thickness of the mark on the stick.
  assert.equal(tankStanding(row({ dip_litres: 2769 }), 10000).measured?.close, true);
  assert.equal(tankStanding(row({ dip_litres: 2720 }), 10000).measured?.close, false);
});

test("the first measurement of a tank that was not empty is what was in it, not a difference", () => {
  assert.equal(tankStanding(row({ previous_dip_on: null, dip_litres: 800, book_at_dip_litres: 100 }), 1000).measured?.off, null);
  // Less than was written in is diesel that is gone, the first time too.
  const short = tankStanding(row({ previous_dip_on: null, dip_litres: 300, book_at_dip_litres: 900 }), 1000).measured;
  assert.deepEqual([short?.off, short?.large], [-600, true]);
});

test("a tank with only draws written down is not known, whatever the sum says", () => {
  const s = tankStanding(row({ delivered_litres: 0, issued_litres: 829, balance_litres: -829, dipped_on: null, dip_litres: null, book_at_dip_litres: null, previous_dip_on: null }), 1000);
  assert.deepEqual([s.known, s.percent, s.low, s.belowZero, s.measured], [false, null, false, false, null]);
  assert.equal(tankStanding(undefined, 1000).known, false);
  // Measured, but nobody writes its deliveries: a level, and nothing to compare the next one with.
  const measuredOnly = tankStanding(row({ delivered_litres: 0 }), 10000);
  assert.deepEqual([measuredOnly.known, measuredOnly.measured?.off], [true, null]);
});

test("below zero and running low are said once there is a count", () => {
  const s = tankStanding(row({ balance_litres: -76, dipped_on: null, dip_litres: null }), 1000);
  assert.deepEqual([s.belowZero, s.percent, s.low], [true, 0, true]);
  assert.equal(tankStanding(row({ balance_litres: 149 }), 1000).low, false);
  assert.equal(tankStanding(row({ balance_litres: 140 }), 1000).low, true);
  assert.equal(tankStanding(row(), null).percent, null);
});

test("the margin is the one the database raises its flag at", () => {
  assert.equal(dipMargin(10000, 2829), 500);
  assert.equal(dipMargin(500, 100), 50);
  assert.equal(dipMargin(null, -3000), 150);
  const sql = readFileSync("supabase/migrations/20261230090000_tank_level_from_the_dip.sql", "utf8");
  assert.match(sql, /abs\(v_off\) > greatest\(50, 0\.05 \* coalesce\(nullif\(v_tank\.capacity_l, 0\), abs\(v_book\)\)\)/);
});
