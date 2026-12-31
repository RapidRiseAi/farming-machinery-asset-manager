import assert from "node:assert/strict";
import test from "node:test";
import { announceLink } from "./announce-link";

const SITE = "https://app.example.co.za";

test("a page of this site, however it was typed", () => {
  assert.equal(announceLink("/reports", SITE), "/reports");
  assert.equal(announceLink(" reports ", SITE), "/reports");
  assert.equal(announceLink("https://app.example.co.za/settings?tab=people#roles", SITE), "/settings?tab=people#roles");
  assert.equal(announceLink("app.example.co.za/fuel", SITE), "/fuel");
  assert.equal(announceLink("https://APP.example.co.za", SITE), "/");
});

test("nothing typed is no page", () => {
  assert.equal(announceLink("", SITE), null);
  assert.equal(announceLink("   ", SITE), null);
});

test("another site, or something the table refuses, is not a page", () => {
  assert.equal(announceLink("https://elsewhere.co.za/reports", SITE), "bad");
  assert.equal(announceLink("//elsewhere.co.za", SITE), "bad");
  assert.equal(announceLink("/reports with a space", SITE), "bad");
  assert.equal(announceLink(`/${"a".repeat(201)}`, SITE), "bad");
  assert.equal(announceLink("https://", SITE), "bad");
});
