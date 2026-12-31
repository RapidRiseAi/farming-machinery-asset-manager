import assert from "node:assert/strict";
import test from "node:test";
import { NNBSP, qtyText } from "./num";

test("a quantity shows the decimals it has and none it does not", () => {
  assert.equal(qtyText(4), "4");
  assert.equal(qtyText(2.5), "2,5");
  assert.equal(qtyText(0.75), "0,75");
  assert.equal(qtyText(0.125), "0,125");
  assert.equal(qtyText(10), "10");
  assert.equal(qtyText(100.1), "100,1");
  assert.equal(qtyText(1200), `1${NNBSP}200`);
  assert.equal(qtyText(1200.5), `1${NNBSP}200,5`);
  assert.equal(qtyText(null), "-");
});
