import assert from "node:assert/strict";
import test from "node:test";
import { t, type Lang } from "@/lib/i18n";
import { NNBSP } from "@/lib/num";
import { CHECK_WORDS, checkText, figureWords, type Checked, type CheckWords } from "./check-words";

const wordsIn = (lang: Lang) => Object.fromEntries(CHECK_WORDS.map((w) => [w, t(`ui.check.${w}`, lang)])) as CheckWords;
const en = wordsIn("en");
const field = (over: Partial<Checked>): Checked => ({ tagName: "INPUT", type: "text", validity: {}, ...over });
const say = (over: Partial<Checked>, lang: Lang = "en") => checkText(field(over), wordsIn(lang), lang);

test("every line exists in both languages and says something different in each", () => {
  for (const word of CHECK_WORDS) {
    for (const lang of ["en", "af"] as Lang[]) assert.ok(!wordsIn(lang)[word].startsWith("ui.check."), `${word} is missing in ${lang}`);
    assert.notEqual(en[word], wordsIn("af")[word], word);
  }
});

test("an empty field says what to do for the kind of field it is", () => {
  const missing = { valueMissing: true };
  assert.equal(say({ validity: missing }), "Fill this in.");
  assert.equal(say({ tagName: "TEXTAREA", type: "textarea", validity: missing }), "Fill this in.");
  assert.equal(say({ tagName: "SELECT", type: "select-one", validity: missing }), "Choose one.");
  assert.equal(say({ type: "radio", validity: missing }), "Choose one.");
  assert.equal(say({ type: "checkbox", validity: missing }), "Tick this to go on.");
  assert.equal(say({ type: "file", validity: missing }), "Choose a file.");
  assert.equal(say({ type: "date", validity: missing }), "Choose a date.");
  assert.equal(say({ type: "time", validity: missing }), "Choose a time.");
  assert.equal(say({ validity: missing }, "af"), "Vul dit in.");
});

test("a field that may be answered another way brings its own words", () => {
  assert.equal(say({ validity: { valueMissing: true }, dataset: { missing: "Say it, or add a photo." } }), "Say it, or add a photo.");
  // Its own words are for an empty field only, not for one that is filled in wrongly.
  assert.equal(say({ validity: { tooShort: true }, minLength: 8, dataset: { missing: "Say it." } }), "At least 8 characters.");
});

test("a half-typed date or a letter in a number box is not called empty", () => {
  assert.equal(say({ type: "date", validity: { badInput: true, valueMissing: true } }), "This is not complete yet.");
  assert.equal(say({ type: "number", validity: { badInput: true, valueMissing: true } }), "Numbers only.");
});

test("a limit is said as a person reads it", () => {
  assert.equal(say({ type: "number", min: "69029.5", validity: { rangeUnderflow: true } }), `Must be 69${NNBSP}029,5 or more.`);
  assert.equal(say({ type: "number", max: "365", validity: { rangeOverflow: true } }), "Must be 365 or less.");
  assert.equal(say({ type: "number", min: "0.01", validity: { rangeUnderflow: true } }), "Must be 0,01 or more.");
  assert.match(say({ type: "date", max: "2026-12-29", validity: { rangeOverflow: true } }), /^Must be 29 Dec 2026 or earlier\.$/);
  assert.match(say({ type: "date", max: "2026-12-29", validity: { rangeOverflow: true } }, "af"), /^Moet 29 Des\.? 2026 of vroeër wees\.$/);
  assert.match(say({ type: "datetime-local", min: "2026-12-29T07:00", validity: { rangeUnderflow: true } }), /^Must be 29 Dec 2026, 07:00 or later\.$/);
});

test("too many figures after the comma names how many are allowed", () => {
  const wrong = { type: "number", validity: { stepMismatch: true } };
  assert.equal(say({ ...wrong, step: "" }), "Whole numbers only.");
  assert.equal(say({ ...wrong, step: "1" }), "Whole numbers only.");
  assert.equal(say({ ...wrong, step: "0.1" }), "At most one figure after the comma.");
  assert.equal(say({ ...wrong, step: "0.01" }), "At most two figures after the comma.");
});

test("a figure box says the same things for itself, since the browser no longer does", () => {
  const box = { figure: "1", min: "69029.5", max: "99999999999.9" };
  assert.equal(figureWords("69 030,5", box, en), "");
  assert.equal(figureWords("", box, en), "");
  assert.equal(figureWords("69 029", box, en), `Must be 69${NNBSP}029,5 or more.`);
  assert.equal(figureWords("5", { figure: "2", max: "2.5" }, en), "Must be 2,5 or less.");
  assert.equal(figureWords("45,55", { figure: "1" }, en), "At most one figure after the comma.");
  assert.equal(figureWords("1,1255", { figure: "3" }, en), "At most three figures after the comma.");
  assert.equal(figureWords("2,5", { figure: "0" }, en), "Whole numbers only.");
  assert.equal(figureWords("ten", { figure: "2" }, en), "Numbers only.");
  assert.equal(figureWords("45,55", { figure: "1" }, wordsIn("af")), "Hoogstens een syfer ná die komma.");
});

test("addresses, lengths, patterns and a field's own refusal", () => {
  assert.equal(say({ type: "email", validity: { typeMismatch: true } }), "This is not an email address.");
  assert.match(say({ type: "url", validity: { typeMismatch: true } }), /https:\/\//);
  assert.equal(say({ validity: { patternMismatch: true }, title: "Like 1.4.0" }), "Like 1.4.0");
  assert.equal(say({ validity: { patternMismatch: true } }), "Fill this in.");
  assert.equal(say({ validity: { customError: true }, validationMessage: "Choose another day." }), "Choose another day.");
});
