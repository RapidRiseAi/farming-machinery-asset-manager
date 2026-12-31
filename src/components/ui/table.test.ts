import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";

// The JSX of the module under test is compiled for a page, where React is always there.
(globalThis as { React?: typeof React }).React = React;
const h = React.createElement;

test("a row's figure takes the room it needs, and says when a line stands under it", async () => {
  const { figureRoom } = await import("./table");
  assert.deepEqual(figureRoom("R1 502,80"), { size: "s", tall: false });
  assert.deepEqual(figureRoom(h("span", null, "R20 481,10")), { size: "s", tall: false });
  assert.deepEqual(figureRoom("R1 234 567,89"), { size: "m", tall: false });
  assert.deepEqual(figureRoom("R123 456 789,00"), { size: "", tall: false });
  assert.deepEqual(figureRoom([h("span", { key: "a" }, "R1 502,80"), h("span", { key: "b" }, "R173,40", " ", "VAT")]), { size: "s", tall: true });
  assert.deepEqual(figureRoom([h("span", { key: "a" }, "R1 502,80"), null]), { size: "s", tall: false });
});

test("what a component draws is not known, so it gets all the room there is", async () => {
  const { figureRoom } = await import("./table");
  const Amount = () => h("b", null, "R1,00");
  assert.deepEqual(figureRoom(h(Amount)), { size: "", tall: false });
});
