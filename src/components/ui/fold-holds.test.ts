import assert from "node:assert/strict";
import test from "node:test";
import { heldLine, type HeldField } from "./fold-holds";

const words = (value: string, label = "Make"): HeldField => ({ kind: "words", label, value });

test("a closed fold says what is in it, and nothing about what is empty", () => {
  assert.equal(heldLine([words("John Deere"), words(""), words("6120M", "Model"), words("  ")], "en"), "John Deere · 6120M");
  assert.equal(heldLine([words("")], "en"), "");
});

test("a number and a date are said with their label, a year is not split and a price is", () => {
  const n = (label: string, value: string): HeldField => ({ kind: "number", label, value });
  assert.equal(heldLine([n("Year", "2019")], "en"), "Year: 2019");
  assert.equal(heldLine([n("Purchase price, excluding VAT (R)", "450000.00")], "en"), "Purchase price, excluding VAT: 450\u202F000");
  assert.equal(heldLine([n("Amount (R)", "1250.50")], "en"), "Amount: 1\u202F250,5");
  // Written the way the device writes a South African date, as everywhere else in the app.
  assert.match(heldLine([{ kind: "date", label: "Purchase date", value: "2021-03-03" }], "en"), /^Purchase date: 0?3 Mar 2021$/);
});

test("a tick is its own words, only when it is ticked", () => {
  assert.equal(heldLine([{ kind: "tick", label: "Someone was hurt", value: "on" }], "en"), "Someone was hurt");
});

test("a long note is cut, on one line", () => {
  const line = heldLine([words("The gearbox was replaced\nin June and the clutch slips when it is cold outside")], "en");
  assert.ok(line.endsWith("..."), line);
  assert.ok(!line.includes("\n") && line.length <= 52, line);
});
