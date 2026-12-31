import assert from "node:assert/strict";
import test from "node:test";
import { FIGURE_PATTERN, amountBox, figureBox, figureFault, figureSent, figureStart, figureText, stepPlaces, typedNumber, typedQty } from "./typed-number";
import { NNBSP, num, qtyText } from "./num";

/** The app's own gap between thousands, typed here as an ordinary space so the lines can be read. */
const gaps = (s: string | null) => s?.split(NNBSP).join(" ") ?? null;

test("a comma and a dot are the same decimal, and the gaps between thousands are dropped", () => {
  assert.equal(typedNumber("2,5"), 2.5);
  assert.equal(typedNumber("2.5"), 2.5);
  assert.equal(typedNumber("45,5"), 45.5);
  assert.equal(typedNumber(" 69 029,5 "), 69029.5);
  assert.equal(typedNumber("69\u00a0029,5"), 69029.5);
  assert.equal(typedNumber("1.500,5"), 1500.5);
  assert.equal(typedNumber("1,500.5"), 1500.5);
  assert.equal(typedNumber("33,3%"), 33.3);
  assert.equal(typedNumber(",5"), 0.5);
  assert.equal(typedNumber("0,75"), 0.75);
  assert.equal(typedNumber("-3"), -3);
  assert.equal(typedNumber(12.5), 12.5);
  assert.equal(typedNumber("R 1 250,50"), 1250.5);
  assert.equal(typedNumber("007"), 7);
});

test("a lone comma before three figures is thousands, except in a quantity, which may have three decimals", () => {
  assert.equal(typedNumber("1,500"), 1500);
  assert.equal(typedNumber("184,320"), 184320);
  assert.equal(typedNumber("1,234,567"), 1234567);
  assert.equal(typedNumber("1.234.567"), 1234567);
  assert.equal(typedQty("1,125"), 1.125);
  assert.equal(typedQty("1,500"), 1.5);
  assert.equal(typedQty("1,234,567"), 1234567);
  // Nobody writes thousands that start with a nought.
  assert.equal(typedNumber("0,500"), 0.5);
});

test("what the app shows can be typed back", () => {
  for (const n of [0, 2.5, 850, 1250.5, 69029.5, 1234567.8]) assert.equal(typedNumber(num(n)), n);
  for (const n of [0, 0.125, 1.125, 2.5, 850, 1250.5, 69029.125]) {
    assert.equal(typedQty(qtyText(n)), n);
    assert.equal(typedQty(figureBox(n)), n);
  }
  for (const cents of [0, 5, 50, 45000, 246250, 123456789, -50]) assert.equal(Math.round((typedNumber(amountBox(cents)) ?? NaN) * 100), cents);
});

test("blank or unreadable is nothing, never 0 and never NaN", () => {
  for (const raw of ["", "  ", "abc", "2 liter", "1,2,3", "1.2.3", "2,1.0", "1.50,5", "1,50,000", "3%3", "R", ".", ",", "-", null, undefined, Number.NaN, {}]) {
    assert.equal(typedNumber(raw), null, JSON.stringify(raw));
  }
});

test("a person sees how their figure was read", () => {
  const shown = (raw: string, places: number) => gaps(figureText(raw, places));
  assert.equal(shown("45.5", 1), "45,5");
  assert.equal(shown("69029,5", 1), "69 029,5");
  assert.equal(shown("1,500", 1), "1 500");
  assert.equal(shown("1.500", 1), "1,5");
  assert.equal(shown("R2462.50", 2), "2 462,50");
  assert.equal(shown("1,500", 3), "1,5");
  assert.equal(shown("1,125", 3), "1,125");
  assert.equal(shown(",5", 2), "0,5");
  assert.equal(shown("5,", 2), "5");
  assert.equal(shown("-0,5", 1), "-0,5");
  assert.equal(shown("-1200", 2), "-1 200");
  // Written again the same way, it does not change.
  for (const raw of ["45,5", "69 029,5", "2 462,50"]) assert.equal(shown(raw, 2), raw);
  // Too many decimals, or no figure: left as it was typed, for the box to say so.
  assert.equal(shown("45,55", 1), null);
  assert.equal(shown("abc", 2), null);
});

test("what is sent has a dot and no gaps, and what is no figure goes as it is", () => {
  assert.equal(figureSent("69 029,5", 1), "69029.5");
  assert.equal(figureSent("1,500", 1), "1500");
  assert.equal(figureSent("1,125", 3), "1.125");
  assert.equal(figureSent("R 1 250,50", 2), "1250.50");
  assert.equal(figureSent("", 2), "");
  assert.equal(figureSent("two", 2), "two");
  // Read again on the server it is the same figure, whatever the server thinks the box takes.
  for (const raw of ["69 029,5", "1,500", "0,125", "1250,50"]) {
    for (const places of [1, 2, 3]) {
      const sent = figureSent(raw, places);
      assert.equal(typedNumber(sent), Number(sent));
      assert.equal(typedQty(sent), Number(sent));
    }
  }
});

test("a box says what is wrong with a figure", () => {
  assert.equal(figureFault("", { places: 1, min: "5" }), null);
  assert.equal(figureFault("45,5", { places: 1 }), null);
  assert.equal(figureFault("45,50", { places: 1 }), null);
  assert.equal(figureFault("45,55", { places: 1 }), "decimals");
  assert.equal(figureFault("abc", { places: 1 }), "number");
  assert.equal(figureFault("69 029,4", { places: 1, min: "69029.5" }), "atLeast");
  assert.equal(figureFault("69 029,5", { places: 1, min: "69029.5" }), null);
  assert.equal(figureFault("101", { places: 2, max: "100" }), "atMost");
  assert.equal(figureFault("0", { places: 1, min: "0" }), null);
  assert.equal(figureFault("-1", { places: 1, min: "0" }), "atLeast");
});

test("a box opens with the app's own writing, and empty when there is nothing", () => {
  assert.equal(gaps(figureBox(69029.5)), "69 029,5");
  assert.equal(figureBox("2.500"), "2,5");
  assert.equal(figureBox(null), "");
  assert.equal(figureBox(""), "");
  assert.equal(figureBox(0), "0");
  assert.equal(amountBox(45000), "450");
  assert.equal(gaps(amountBox(246250)), "2 462,50");
  assert.equal(amountBox(null), "");
  assert.equal(amountBox(0), "0");
});

test("a box opens with a figure however the screen hands it over", () => {
  const opens = (value: unknown, places: number) => gaps(figureStart(value, places));
  assert.equal(opens(1234.5, 1), "1 234,5");
  assert.equal(opens("2462.50", 2), "2 462,50");
  assert.equal(opens("450.00", 2), "450");
  assert.equal(opens("11.75", 2), "11,75");
  assert.equal(opens("1.125", 3), "1,125");
  assert.equal(opens("", 2), "");
  assert.equal(opens(null, 2), "");
  // More decimals than the box takes: shown as they are, so nothing on record is hidden.
  assert.equal(opens("1.1255", 2), "1.1255");
  assert.equal(opens("100", 0), "100");
});

test("the decimals a box takes come from its step", () => {
  assert.equal(stepPlaces("0.1"), 1);
  assert.equal(stepPlaces(0.01), 2);
  assert.equal(stepPlaces("0.001"), 3);
  assert.equal(stepPlaces("1"), 0);
  assert.equal(stepPlaces("any"), 2);
  assert.equal(stepPlaces(undefined), 2);
});

test("a figure box takes every way a figure or an amount is written, and refuses words", () => {
  // The browser compiles `pattern` with the v flag and matches the whole value.
  const box = new RegExp(`^(?:${FIGURE_PATTERN})$`, "v");
  for (const ok of ["2,5", "2.5", "1 250,50", "R250", "R 1 250,50", "1,500.50", "12%", ",5", "-3", "69\u202f029,5", "1'000"]) {
    assert.ok(box.test(ok), ok);
  }
  for (const no of ["abc", "2 liter", "R", ",", "10 x 5", "five"]) assert.ok(!box.test(no), no);
});
