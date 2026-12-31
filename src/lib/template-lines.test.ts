import assert from "node:assert/strict";
import test from "node:test";
import { parseTemplateLines } from "./template-lines";

test("a task with one or both numbers is read", () => {
  assert.deepEqual(parseTemplateLines("Engine oil + filter | 250 | 12\n\nWash | | 1\r\nTiming belt | 90 000 |"), [
    { task: "Engine oil + filter", interval_hours: 250, interval_months: 12 },
    { task: "Wash", interval_hours: null, interval_months: 1 },
    { task: "Timing belt", interval_hours: 90000, interval_months: null },
  ]);
});

test("a line that cannot be read stops the save instead of going missing", () => {
  assert.equal(parseTemplateLines("Engine oil | 250 | 12\nHydraulic service"), null);
  assert.equal(parseTemplateLines("Engine oil | 250 | twelve"), null);
  assert.equal(parseTemplateLines("| 250 | 12"), null);
  assert.equal(parseTemplateLines("  \n"), null);
});
