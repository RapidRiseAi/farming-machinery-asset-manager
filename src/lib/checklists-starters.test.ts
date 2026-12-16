import assert from "node:assert/strict";
import { test } from "node:test";
import { ownCopiesReplaceStarters } from "./checklists";

const FARM = "de000000-0000-4000-8000-0000000fa001";
const OTHER = "de000000-0000-4000-8000-0000000fa002";
const starter = { id: "s", farm_id: null, name: "Daily pre-use inspection", machine_type: "tractor" };
const copy = { id: "c", farm_id: FARM, name: "Daily pre-use inspection ", machine_type: "tractor" };

test("the business's own copy replaces the starter of the same name and type", () => {
  assert.deepEqual(ownCopiesReplaceStarters([starter, copy], FARM).map((t) => t.id), ["c"]);
});

test("a starter stays when the copy is for another type, another business, or nobody is named", () => {
  const bakkie = { ...copy, id: "b", machine_type: "bakkie" };
  assert.deepEqual(ownCopiesReplaceStarters([starter, bakkie], FARM).map((t) => t.id), ["s", "b"]);
  const theirs = { ...copy, id: "o", farm_id: OTHER };
  assert.deepEqual(ownCopiesReplaceStarters([starter, theirs], FARM).map((t) => t.id), ["s", "o"]);
  assert.deepEqual(ownCopiesReplaceStarters([starter, copy], null).map((t) => t.id), ["s", "c"]);
});

test("a renamed copy does not hide the starter", () => {
  const renamed = { ...copy, name: "Pre-use check (ours)" };
  assert.deepEqual(ownCopiesReplaceStarters([starter, renamed], FARM).map((t) => t.id), ["s", "c"]);
});

test("for a partner, any business's own copy replaces the starter (16 Dec 2026)", () => {
  const theirs = { ...copy, id: "o", farm_id: OTHER };
  assert.deepEqual(ownCopiesReplaceStarters([starter, theirs], "any").map((t) => t.id), ["o"]);
  const bakkie = { ...copy, id: "b", machine_type: "bakkie" };
  assert.deepEqual(ownCopiesReplaceStarters([starter, bakkie], "any").map((t) => t.id), ["s", "b"]);
});
