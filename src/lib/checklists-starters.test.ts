import assert from "node:assert/strict";
import { test } from "node:test";
import { awaitingAcceptance, ownCopiesReplaceStarters, usableBy } from "./checklists";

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

test("a partner's unaccepted checklist is for that partner only; accepted, it is everybody's (20261216110000)", () => {
  const own = { id: "own", workshop_id: null, accepted_at: null };
  const pending = { id: "pending", workshop_id: "w1", accepted_at: null };
  const accepted = { id: "accepted", workshop_id: "w1", accepted_at: "2026-12-16T12:00:00Z" };
  const all = [own, pending, accepted];
  assert.deepEqual(usableBy(all, null).map((t) => t.id), ["own", "accepted"]);
  assert.deepEqual(usableBy(all, "w1").map((t) => t.id), ["own", "pending", "accepted"]);
  assert.deepEqual(usableBy(all, "w2").map((t) => t.id), ["own", "accepted"]);
  assert.equal(awaitingAcceptance(pending), true);
  assert.equal(awaitingAcceptance(accepted), false);
  assert.equal(awaitingAcceptance(own), false);
});
