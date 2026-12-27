import assert from "node:assert/strict";
import test from "node:test";
import { tripBack } from "./trip-back";

const form = (back?: string) => { const f = new FormData(); if (back !== undefined) f.set("back", back); return f; };

test("a trip started on the driving card goes back there, and only to its own screens", () => {
  assert.equal(tripBack(form("/map"), "t1"), "/map");
  assert.equal(tripBack(form("/driver"), "t1"), "/driver");
  assert.equal(tripBack(form("/driver/activity"), "t1"), "/driver/activity");
  for (const bad of ["https://evil.example", "//evil.example", "/admin", "", undefined]) {
    assert.equal(tripBack(form(bad), "t1"), "/trips/t1", String(bad));
  }
});

test("a trip started or finished in its panel of the map goes back to that panel, and no other trip's", () => {
  assert.equal(tripBack(form("/map/trips/t1"), "t1"), "/map/trips/t1");
  assert.equal(tripBack(form("/map/trips/t2"), "t1"), "/trips/t1", "another trip's panel is refused");
  assert.equal(tripBack(form("/map/trips/t1?x=//evil.example"), "t1"), "/trips/t1");
  assert.equal(tripBack(form("/map/trips/"), "t1"), "/trips/t1");
});
