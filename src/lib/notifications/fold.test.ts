import assert from "node:assert/strict";
import test from "node:test";
import { foldRepeats } from "./fold";

const rows = (...says: string[]) => says.map((text, i) => ({ id: i, text }));

test("the same words one after another are one entry, the newest first", () => {
  const folded = foldRepeats(rows("chat", "chat", "chat", "fault"), (r) => r.text);
  assert.deepEqual(folded.map((f) => [f.first.id, f.also.map((a) => a.id)]), [[0, [1, 2]], [3, []]]);
});

test("the same words with something else between them stay apart, so the order still tells the day", () => {
  const folded = foldRepeats(rows("chat", "fault", "chat"), (r) => r.text);
  assert.deepEqual(folded.map((f) => f.also.length), [0, 0, 0]);
});

test("nothing in, nothing out, and nothing is lost or made twice", () => {
  assert.deepEqual(foldRepeats([], () => "x"), []);
  const many = rows("a", "a", "b", "b", "b", "a");
  const folded = foldRepeats(many, (r) => r.text);
  assert.deepEqual(folded.flatMap((f) => [f.first, ...f.also]), many);
});
