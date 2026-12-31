import assert from "node:assert/strict";
import { test } from "node:test";
import { bothNames } from "./both-names";

test("a client's two names are said once when one holds the other", () => {
  assert.equal(bothNames("De Hoek Wynkelder", "De Hoek Wynkelder (Pty) Ltd"), "De Hoek Wynkelder (Pty) Ltd");
  assert.equal(bothNames("Swartland Vervoer Malmesbury", "swartland vervoer"), "Swartland Vervoer Malmesbury");
  assert.equal(bothNames("Kobus", "Fourie Boerdery BK"), "Kobus · Fourie Boerdery BK");
});

test("a client without a second name keeps the one it has", () => {
  assert.equal(bothNames(" P. Visagie ", null), "P. Visagie");
  assert.equal(bothNames("P. Visagie", "  "), "P. Visagie");
});
