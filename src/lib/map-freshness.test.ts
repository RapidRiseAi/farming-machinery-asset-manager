import assert from "node:assert/strict";
import test from "node:test";
import { shortAge } from "./map-freshness";

const now = new Date("2026-12-28T10:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

test("a vehicle's chip says how old its position is, in a few letters", () => {
  assert.equal(shortAge(ago(20_000), now, "en"), "now");
  assert.equal(shortAge(ago(5 * 60_000), now, "en"), "5 min");
  assert.equal(shortAge(ago(3 * 3_600_000), now, "en"), "3 h");
  assert.equal(shortAge(ago(47 * 3_600_000), now, "en"), "47 h");
  assert.equal(shortAge(ago(3 * 86_400_000), now, "en"), "3 d");
  assert.equal(shortAge(ago(3 * 3_600_000), now, "af"), "3 u");
  assert.equal(shortAge(new Date(now.getTime() + 60_000).toISOString(), now, "en"), "now", "a clock a little ahead is now, not minus");
});

test("the chip counts days on the calendar, as the words beside it do", () => {
  // Five days and twenty hours ago is the sixth day back: "6 days ago" and "6 d", never "5 d".
  assert.equal(shortAge("2026-12-22T14:00:00Z", now, "en"), "6 d");
});
