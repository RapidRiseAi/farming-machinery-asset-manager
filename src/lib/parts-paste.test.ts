import assert from "node:assert/strict";
import test from "node:test";
import { parsePartLine } from "./parts-paste";

test("a line from a spreadsheet (tabs), a CSV (commas) or a European CSV (semicolons)", () => {
  assert.deepEqual(parsePartLine("RE504836\tOil filter\tFilters\tJohn Deere\t320"), {
    part_no: "RE504836", description: "Oil filter", category: "Filters", supplier: "John Deere", cost: "320",
  });
  assert.deepEqual(parsePartLine("RE504836, Oil filter"), { part_no: "RE504836", description: "Oil filter", category: null, supplier: null, cost: null });
  assert.equal(parsePartLine("RE504836;Oil filter;Filters;John Deere;1 250,50")?.cost, "1 250,50");
});

test("a line without a part number is not a part", () => {
  assert.equal(parsePartLine(",Oil filter"), null);
  assert.equal(parsePartLine("   "), null);
});
