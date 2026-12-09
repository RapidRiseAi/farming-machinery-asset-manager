/**
 * "Add to my partners" must not offer, or file, a second copy of a suggested partner.
 * The page and `adoptSuggested` both compare these keys, so the cases a farmer would
 * call "the same contractor" are pinned here.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { clientMatches, partnerMatchKey } from "./partner-match";

test("case and spacing in the name do not matter", () => {
  assert.equal(partnerMatchKey("TJ  Service & Repairs ", "0825550134"), partnerMatchKey("tj service & repairs", "0825550134"));
});

test("+27 and 0 forms of the same number match, whatever the spacing", () => {
  assert.equal(partnerMatchKey("TJ", "+27 82 555 0134"), partnerMatchKey("TJ", "082 555 0134"));
  assert.equal(partnerMatchKey("TJ", "27825550134"), partnerMatchKey("TJ", "082-555-0134"));
});

test("a different number or name is a different partner", () => {
  assert.notEqual(partnerMatchKey("TJ", "0825550134"), partnerMatchKey("TJ", "0825550135"));
  assert.notEqual(partnerMatchKey("TJ", "0825550134"), partnerMatchKey("AgriParts", "0825550134"));
});

test("missing phone and name do not throw", () => {
  assert.equal(partnerMatchKey(null, undefined), "|");
  assert.equal(partnerMatchKey("TJ", null), partnerMatchKey("tj", ""));
});

test("clientMatches: name words in any order, case ignored, and phone digits however written", () => {
  const c = {
    name: "Swartland Vervoer", trading_name: "SV Logistics", contact_name: "Pieter Steyn",
    email: "pieter@swartland.example", phone: "+27 82 555 0134", whatsapp: null,
  };
  assert.equal(clientMatches(c, ""), true);
  assert.equal(clientMatches(c, "vervoer swart"), true);
  assert.equal(clientMatches(c, "LOGISTICS"), true);
  assert.equal(clientMatches(c, "steyn"), true);
  assert.equal(clientMatches(c, "swartland.example"), true);
  assert.equal(clientMatches(c, "082 555"), true);
  assert.equal(clientMatches(c, "5550134"), true);
  assert.equal(clientMatches(c, "hoek"), false);
  assert.equal(clientMatches(c, "12"), false);
  assert.equal(clientMatches(c, "999 111"), false);
});
