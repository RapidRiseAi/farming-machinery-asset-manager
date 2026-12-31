import { test } from "node:test";
import assert from "node:assert/strict";
import { fill } from "./fill";

test("every place a word belongs is filled, not only the first", () => {
  assert.equal(fill("at least {n} spaces, up to {n} at no extra cost", { n: "5" }), "at least 5 spaces, up to 5 at no extra cost");
});

test("a typed name goes in as it was typed", () => {
  assert.equal(fill("Paid by {name}", { name: "Jan $& Seuns {n}" }), "Paid by Jan $& Seuns {n}");
});

test("a hole nobody filled stays visible, also one named like a function every object has", () => {
  assert.equal(fill("{toString} on {date}", { day: "1" }), "{toString} on {date}");
});
