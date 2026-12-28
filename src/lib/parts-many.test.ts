import assert from "node:assert/strict";
import test from "node:test";
import { MAX_PART_ROWS, partKey, partRowsFrom, planPartRows } from "./parts-many";

function form(fields: Record<string, string[]>) {
  return { getAll: (name: string) => fields[name] ?? [] };
}

test("the rows come back in order, a blank one dropped, words trimmed", () => {
  const rows = partRowsFrom(form({
    part_no: [" RE504836 ", "", "RE509672"],
    description: ["Oil filter", "ignored", " Fuel filter "],
    category: ["Filters", "", ""],
    typical_cost: ["320", "", "410,50"],
  }));
  assert.deepEqual(rows, [
    { part_no: "RE504836", description: "Oil filter", category: "Filters", cost: "320" },
    { part_no: "RE509672", description: "Fuel filter", category: null, cost: "410,50" },
  ]);
});

test("a row missing its other fields still counts, and no save takes more than the cap", () => {
  assert.deepEqual(partRowsFrom(form({ part_no: ["A1"] })), [{ part_no: "A1", description: null, category: null, cost: null }]);
  const many = Array.from({ length: MAX_PART_ROWS + 20 }, (_, i) => `P${i}`);
  assert.equal(partRowsFrom(form({ part_no: many })).length, MAX_PART_ROWS);
});

test("a part already in the catalogue, or twice in one save, is skipped and counted, never added twice", () => {
  const rows = partRowsFrom(form({ part_no: ["RE504836", "re 504836", "AT123", "NEW-1"] }));
  const { keep, skipped } = planPartRows(rows, ["at123"]);
  assert.deepEqual(keep.map((r) => r.part_no), ["RE504836", "NEW-1"]);
  assert.equal(skipped, 2);
  assert.equal(partKey(" Re 50 4836 "), "re504836");
});
