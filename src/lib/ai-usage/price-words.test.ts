import assert from "node:assert/strict";
import test from "node:test";
import { priceLine } from "./price-words";

test("a price is said at a size a person compares at", () => {
  assert.equal(priceLine("input_token", 0.00000025, "en"), "$0,25 per million tokens in");
  assert.equal(priceLine("output_token", 0.000002, "en"), "$2 per million tokens out");
  assert.equal(priceLine("audio_second", 0.0003611, "en"), "$0,0217 per minute of sound");
  assert.equal(priceLine("message", 0.0076, "en"), "$0,0076 per message");
});

test("nothing is rounded to nothing, and nothing costs nothing", () => {
  assert.equal(priceLine("input_token", 0.00000000005, "en"), "$0,00005 per million tokens in");
  assert.equal(priceLine("message", 0, "en"), "$0 per message");
});

test("every unit the table takes has words in both languages, and an unknown one is still shown", () => {
  for (const unit of ["audio_second", "audio_second_fixed", "character", "input_token", "output_token", "audio_input_token", "message"]) {
    for (const lang of ["en", "af"] as const) assert.doesNotMatch(priceLine(unit, 0.001, lang), /aiUsage|\{|_/, `${unit} ${lang}`);
  }
  assert.equal(priceLine("video_frame", 0.5, "en"), "$0.5 video frame");
});
