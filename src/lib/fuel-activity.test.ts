import assert from "node:assert/strict";
import test from "node:test";
import { matchingRecords, mergeRecords, type FuelRecord } from "./fuel-activity";

const rec = (kind: FuelRecord["kind"], id: string, date: string, made = `${date}T08:00:00Z`, over: Partial<FuelRecord> = {}): FuelRecord =>
  ({ kind, id, date, made, tanks: ["a"], words: [], ...over });

test("one list, newest first, a day in the order it was written down", () => {
  const { rows, cut } = mergeRecords([
    { rows: [rec("in", "i1", "2026-12-02"), rec("in", "i2", "2026-11-02")], cap: 400 },
    { rows: [rec("out", "o1", "2026-12-02", "2026-12-02T15:00:00Z"), rec("out", "o2", "2026-12-01")], cap: 600 },
    { rows: [rec("dip", "d1", "2026-11-30")], cap: 200 },
  ]);
  assert.equal(cut, false);
  assert.deepEqual(rows.map((r) => r.id), ["o1", "i1", "o2", "d1", "i2"]);
});

test("a list cut at its cap ends the whole list where it is still whole", () => {
  const draws = [rec("out", "o1", "2026-12-03"), rec("out", "o2", "2026-12-02"), rec("out", "o3", "2026-12-01")];
  const { rows, cut } = mergeRecords([
    { rows: draws, cap: 3 },
    { rows: [rec("in", "i1", "2026-12-02"), rec("in", "i0", "2026-10-01")], cap: 400 },
  ]);
  assert.equal(cut, true);
  // The first of December may hold draws that were not read, and the delivery of October stands among draws nobody sees.
  assert.deepEqual(rows.map((r) => r.id).sort(), ["i1", "o1", "o2"]);
});

test("by kind, by tank and by every word of the search, accents or not", () => {
  const rows = [
    rec("out", "1", "2026-12-03", undefined, { words: ["John Deere 6155M", "Thabo", null] }),
    rec("in", "2", "2026-12-02", undefined, { words: ["Engen Agri", "INV 88467"], tanks: ["b"] }),
    rec("move", "3", "2026-12-01", undefined, { tanks: ["a", "b"], words: ["Môreson"] }),
  ];
  assert.deepEqual(matchingRecords(rows, { kind: "in" }).map((r) => r.id), ["2"]);
  assert.deepEqual(matchingRecords(rows, { tank: "b" }).map((r) => r.id), ["2", "3"]);
  assert.deepEqual(matchingRecords(rows, { q: "deere thabo" }).map((r) => r.id), ["1"]);
  assert.deepEqual(matchingRecords(rows, { q: "moreson" }).map((r) => r.id), ["3"]);
  assert.deepEqual(matchingRecords(rows, { q: "deere engen" }), []);
  assert.equal(matchingRecords(rows, {}).length, 3);
});
