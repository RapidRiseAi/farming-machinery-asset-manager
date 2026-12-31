import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";

/** The pieces that may not be broken at the end of a line. */
async function kept(text: string): Promise<string[]> {
  (globalThis as { React?: unknown }).React = React;
  const { keepWords } = await import("./keep-words");
  const out = keepWords(text);
  return Array.isArray(out)
    ? out.filter((p): p is React.ReactElement<{ children: string }> => typeof p === "object" && p !== null).map((p) => p.props.children)
    : [];
}

test("a figure stays with its unit, thousands and all", async () => {
  assert.deepEqual(await kept("Warranty 3 months or 5 000 km"), ["3 months", "5 000 km"]);
  assert.deepEqual(await kept("Engine oil 15W-40, 20 L"), ["15W-40,", "20 L"]);
  assert.deepEqual(await kept("Deposit of R12 500,00 before work starts"), ["R12 500,00"]);
  assert.deepEqual(await kept("Next service at 184 320 km"), ["184 320 km"]);
  assert.deepEqual(await kept("Forklift: 1 000-hour service"), ["1 000-hour"]);
});

test("ordinary words and figures are left alone", async () => {
  assert.deepEqual(await kept("Call 021 555 0101 for help"), []);
  assert.deepEqual(await kept("Two days before the harvest"), []);
});

test("a number stays with its days, weeks and months, in both languages", async () => {
  assert.deepEqual(await kept("Payment within 30 days"), ["30 days"]);
  assert.deepEqual(await kept("Only you, for 90 days, may download"), ["90 days"]);
  assert.deepEqual(await kept("Betaling binne 30 dae, elke 3 maande"), ["30 dae", "3 maande"]);
  assert.deepEqual(await kept("Na 1 uur ry"), ["1 uur"]);
});

test("a day stays with its month, in both languages", async () => {
  assert.deepEqual(await kept("Measured 2 Dec 2026"), ["2 Dec 2026"]);
  assert.deepEqual(await kept("Gemeet 2 Des. 2026"), ["2 Des. 2026"]);
  assert.deepEqual(await kept("Due by 30 Sept 2026"), ["30 Sept 2026"]);
  assert.deepEqual(await kept("Nobody drove it in March"), []);
});

test("in a line of facts the line breaks at the dots", async () => {
  (globalThis as { React?: unknown }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { keepWords } = await import("./keep-words");
  const drawn = (text: string) => renderToStaticMarkup(React.createElement(React.Fragment, null, keepWords(text)));
  const whole = (fact: string) => `<span class="whitespace-nowrap">${fact}</span>`;
  // The dot is held to the fact before it, so no line begins with one.
  const dot = "\u00a0· ";
  assert.equal(drawn("2 Dec 2026 · by Pieter Botha · OK"), `${whole("2 Dec 2026")}${dot}${whole("by Pieter Botha")}${dot}OK`);
  // A long one has to be allowed to break, except inside its own figures.
  assert.equal(drawn("Firestone Performer 85 with tube · 21 mm"), `Firestone Performer 85 with tube${dot}${whole("21 mm")}`);
});
