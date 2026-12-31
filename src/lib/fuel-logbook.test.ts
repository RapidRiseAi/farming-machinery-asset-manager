/**
 * The SARS logbooks are the records a rebate claim is audited against, so the two things
 * that matter here are that the balance can be followed from line to line, and that nothing
 * is quietly left out. A logbook whose totals disagree with the tank, or with our own
 * other logbook, is worse than no logbook. The count itself is the database's and is proven there
 * (supabase/tests/fuel_tank_level.sql).
 */

import assert from "node:assert/strict";
import test from "node:test";

import { storageLogbookRows, usageLogbookRows, type LogbookIssue, type LogbookMachine, type TankLine } from "./fuel-logbook";

const EN = "en" as const;

const machines = new Map<string, LogbookMachine>([
  ["m1", { id: "m1", name: "Groen John Deere", reg_no: "CA 123-456", meter_type: "hours" }],
  ["m2", { id: "m2", name: "Rooi Massey", reg_no: null, meter_type: "none" }],
]);
const tanks = new Map([["t1", "Main tank"], ["t2", "Bowser"]]);

const blank = { machine_id: null, other_tank_id: null, supplier: null, invoice_no: null };
const main = { ...blank, tank_id: "t1", tank_name: "Main tank" };
const bowser = { ...blank, tank_id: "t2", tank_name: "Bowser" };
/** As the API sends numerics: figures in text. */
const LINES: TankLine[] = [
  { ...bowser, day: "2026-09-01", kind: "opening", litres: null, opening_litres: null, closing_litres: "0" },
  { ...bowser, day: "2026-09-08", kind: "moved", litres: "200", opening_litres: "0", closing_litres: "200", other_tank_id: "t1" },
  { ...bowser, day: "2026-09-12", kind: "drawn", litres: "-60", opening_litres: "200", closing_litres: "140", machine_id: "m2" },
  { ...main, day: "2026-09-01", kind: "opening", litres: null, opening_litres: null, closing_litres: "310.5" },
  { ...main, day: "2026-09-02", kind: "bought", litres: "1000", opening_litres: "310.5", closing_litres: "1310.5", supplier: "Agri Diesel", invoice_no: "0042" },
  { ...main, day: "2026-09-05", kind: "drawn", litres: "-120.5", opening_litres: "1310.5", closing_litres: "1190", machine_id: "m1" },
  { ...main, day: "2026-09-07", kind: "drawn", litres: "-80", opening_litres: "1190", closing_litres: "1110" },
  { ...main, day: "2026-09-08", kind: "moved", litres: "-200", opening_litres: "1110", closing_litres: "910", other_tank_id: "t2" },
  { ...main, day: "2026-09-10", kind: "measured", litres: "880", opening_litres: "910", closing_litres: "880" },
  { ...main, day: "2026-09-12", kind: "drawn", litres: "-10", opening_litres: "880", closing_litres: "870", machine_id: "gone" },
];

const issues: LogbookIssue[] = [
  { tank_id: "t2", machine_id: "m2", date: "2026-09-12", litres: 60, meter_reading: null, activity: "irrigation", driver: "Sipho" },
  { tank_id: "t1", machine_id: "m1", date: "2026-09-05", litres: 120.5, meter_reading: 1250, activity: "ploughing", driver: "Thabo" },
  { tank_id: "t1", machine_id: null, date: "2026-09-07", litres: 80, meter_reading: null, activity: null, driver: null },
  { tank_id: "t1", machine_id: "gone", date: "2026-09-12", litres: 10, meter_reading: null, activity: null, driver: null },
];

const storage = () => storageLogbookRows(LINES, machines, tanks, EN);
const usage = () => usageLogbookRows(issues, machines, tanks, EN);
const days = (rows: (string | number)[][]) => rows.filter((r) => /^\d{4}-\d\d-\d\d$/.test(String(r[0])));
/** The lines under one tank's heading. */
function block(name: string) {
  const rows = storage();
  const from = rows.findIndex((r) => r.length === 1 && String(r[0]).endsWith(name));
  assert.ok(from > 0, `${name} has no heading`);
  const next = rows.findIndex((r, i) => i > from && r.length === 1);
  return days(rows.slice(from, next < 0 ? undefined : next));
}

test("each tank has its own heading and columns, and its lines can be followed by hand", () => {
  assert.equal(days(storage()).length, LINES.length, "a line was left out");
  for (const name of ["Main tank", "Bowser"]) {
    const rows = block(name);
    for (let i = 1; i < rows.length; i++) assert.equal(rows[i][1], rows[i - 1][6], `${name}, line ${i} does not carry on from the one before`);
    // Opening, plus what came in, less what went out, plus what was moved; a measurement is where the count goes on from.
    for (const r of rows.slice(1)) {
      const counted = Number(r[1]) + Number(r[2] || 0) - Number(r[3] || 0) + Number(r[4] || 0);
      assert.equal(r[6], r[5] === "" ? counted : r[5], `${name}, ${r[0]}`);
    }
  }
});

test("a period opens on what was in the tank, not on nought", () => {
  const [first] = block("Main tank");
  assert.deepEqual([first[0], first[1], first[6]], ["2026-09-01", "", 310.5]);
  assert.match(String(first[8]), /at the start/);
});

test("diesel moved between tanks is on both tanks' pages, and is neither received nor issued", () => {
  const out = block("Main tank").find((r) => r[4] !== "")!;
  const into = block("Bowser").find((r) => r[4] !== "")!;
  assert.deepEqual([out[2], out[3], out[4], out[8]], ["", "", -200, "To Bowser"]);
  assert.deepEqual([into[2], into[3], into[4], into[8]], ["", "", 200, "From Main tank"]);
});

test("a measurement is a line of its own, and the invoice number stays the words it is", () => {
  const measured = block("Main tank").find((r) => r[5] !== "")!;
  assert.deepEqual([measured[1], measured[5], measured[6]], [910, 880, 880]);
  assert.match(String(measured[8]), /Measured/);
  const bought = block("Main tank").find((r) => r[2] !== "")!;
  assert.deepEqual([bought[2], bought[7], bought[8]], [1000, "0042", "Agri Diesel"]);
});

test("every export says it is a draft, before anything else, also with nothing in it", () => {
  for (const rows of [storage(), usage(), storageLogbookRows([], machines, tanks, EN), usageLogbookRows([], machines, tanks, EN)]) {
    assert.match(String(rows[0][0]), /DRAFT/);
    assert.match(String(rows[0][0]), /accountant/i);
    assert.ok(rows.some((r) => r.length >= 9), "the columns are missing");
  }
});

test("a draw with no activity is still listed, with the gap visible", () => {
  const body = days(usage());
  // Dropping it would make this logbook's litres disagree with the storage logbook's, and
  // two of our own trails disagreeing is what an audit looks for.
  assert.equal(body.length, issues.length);
  assert.deepEqual(body.map((r) => r[0]), ["2026-09-05", "2026-09-07", "2026-09-12", "2026-09-12"]);
  const own = body.find((r) => r[0] === "2026-09-07")!;
  assert.match(String(own[1]), /no vehicle named/i);
  assert.equal(own[3], "", "the missing activity must read as a gap, not be invented");
});

test("diesel for a vehicle that cannot be named any more is never called the business's own use", () => {
  for (const said of [days(usage()).find((r) => r[4] === 10)![1], block("Main tank").at(-1)![8]]) {
    assert.equal(said, "Unknown vehicle");
  }
});

test("the usage logbook carries what an audit asks a machine for", () => {
  const ploughing = days(usage()).find((r) => r[0] === "2026-09-05")!;
  assert.equal(ploughing[1], "Groen John Deere");
  assert.equal(ploughing[2], "CA 123-456");
  assert.equal(ploughing[4], 120.5);
  assert.equal(ploughing[5], 1250);
  assert.equal(ploughing[7], "Thabo");
  assert.equal(ploughing[8], "Main tank");

  // A machine that keeps no meter leaves the meter columns empty rather than showing a zero
  // that would read as "it did not move".
  const irrigation = days(usage()).find((r) => r[7] === "Sipho")!;
  assert.equal(irrigation[5], "");
  assert.equal(irrigation[6], "");
});

test("the two logbooks agree about how much diesel was issued", () => {
  const issued = (rows: (string | number)[][], column: number) => days(rows).reduce((sum, r) => sum + Number(r[column] || 0), 0);
  assert.equal(issued(storage(), 3), issued(usage(), 4));
});
