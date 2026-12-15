import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitize } from "./doc";
import { meterReading, num } from "@/lib/format";

test("a meter reading prints in a PDF without question marks (12 Dec 2026: 9?635?hours)", () => {
  const printed = sanitize(meterReading(9635, "hours", "en"));
  assert.ok(!printed.includes("?"), printed);
  assert.match(printed, /^9 ?635 hours$|^9[ ,. ]?635 hours$/);
  assert.ok(!sanitize(num(1234567)).includes("?"));
});

test("every space a number formatter may use becomes a no-break space", () => {
  for (const space of [" ", " ", " ", " ", " "]) {
    assert.equal(sanitize(`1${space}000`), "1 000", `U+${space.codePointAt(0)!.toString(16)}`);
  }
});

test("what WinAnsi cannot draw still becomes a question mark, and the rest passes", () => {
  assert.equal(sanitize("R1 500,00 · Café"), "R1 500,00 · Café");
  assert.equal(sanitize("→"), "->");
  assert.equal(sanitize("漢"), "?");
});
