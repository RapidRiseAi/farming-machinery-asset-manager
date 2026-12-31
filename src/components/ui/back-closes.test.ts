import { test } from "node:test";
import assert from "node:assert/strict";
import { addToPile, closeTopmost } from "./back-closes";

test("Back closes the last thing opened, one at a time, then lets the page go back", () => {
  const closed: string[] = [];
  const offMenu = addToPile(() => { closed.push("menu"); offMenu(); });
  const offForm = addToPile(() => { closed.push("form"); offForm(); });
  assert.equal(closeTopmost(), true);
  assert.deepEqual(closed, ["form"]);
  assert.equal(closeTopmost(), true);
  assert.deepEqual(closed, ["form", "menu"]);
  assert.equal(closeTopmost(), false, "nothing is open: Back goes back a page");
});

test("something that is busy saving stays on the pile, so Back does not leave the page under it", () => {
  let asked = 0;
  const off = addToPile(() => { asked += 1; });
  assert.equal(closeTopmost(), true);
  assert.equal(closeTopmost(), true);
  assert.equal(asked, 2);
  off();
  assert.equal(closeTopmost(), false);
});

test("closing out of order takes the right one off", () => {
  const closed: string[] = [];
  const offA = addToPile(() => closed.push("a"));
  const offB = addToPile(() => closed.push("b"));
  offA();
  closeTopmost();
  assert.deepEqual(closed, ["b"]);
  offB();
  assert.equal(closeTopmost(), false);
});
