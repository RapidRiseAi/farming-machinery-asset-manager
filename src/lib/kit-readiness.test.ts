import assert from "node:assert/strict";
import test from "node:test";
import { kitReadiness } from "./kit-readiness";

const line = (id: string | null, qty: number | string, description = id ?? "typed part", part_no: string | null = null) =>
  ({ part_catalogue_id: id, part_no, description, qty });

test("a kit is ready when every part is on the shelf in the quantity it needs", () => {
  const r = kitReadiness([line("oil", 2), line("filter", 1)], [{ part_catalogue_id: "oil", on_hand: "2.00" }, { part_catalogue_id: "filter", on_hand: 3 }]);
  assert.deepEqual(r, { ready: true, short: [] });
});

test("a part short on the shelf, or missing from it, makes the kit not ready and says which", () => {
  const r = kitReadiness([line("oil", 5), line("filter", 1)], [{ part_catalogue_id: "oil", on_hand: 4 }]);
  assert.equal(r?.ready, false);
  assert.deepEqual(r?.short, [{ label: "oil", need: 5, have: 4 }, { label: "filter", need: 1, have: null }]);
});

test("two shelves of one part count together; two lines of one part need both quantities", () => {
  const shelf = [{ part_catalogue_id: "oil", on_hand: 2 }, { part_catalogue_id: "oil", on_hand: 2 }];
  assert.equal(kitReadiness([line("oil", 4)], shelf)?.ready, true);
  const r = kitReadiness([line("oil", 3), line("oil", 2)], shelf);
  assert.deepEqual(r?.short, [{ label: "oil", need: 5, have: 4 }]);
});

test("a part typed in by number, not from the catalogue, cannot be counted", () => {
  const r = kitReadiness([line(null, 1, "", "RE504836")], [{ part_catalogue_id: "x", on_hand: 9 }]);
  assert.deepEqual(r?.short, [{ label: "RE504836", need: 1, have: null }]);
});

test("an empty kit is not judged", () => {
  assert.equal(kitReadiness([], [{ part_catalogue_id: "oil", on_hand: 1 }]), null);
});
