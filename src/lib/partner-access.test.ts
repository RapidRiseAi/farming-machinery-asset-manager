/**
 * The farm's "how long" choice for a contractor, turned into a date and back. The seven-day
 * cap itself is the database's (partner_access_expiry.sql); this pins the form handling.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  ACCESS_NO_END,
  DEFAULT_ACCESS_DAYS,
  accessUntilFrom,
  daysLeft,
  parseAccessDays,
} from "./partner-access";

test("a listed number of days is taken as it is", () => {
  assert.equal(parseAccessDays("1"), 1);
  assert.equal(parseAccessDays("30"), 30);
  assert.equal(parseAccessDays("90"), 90);
});

test("until I end it is null; a missing field is the default", () => {
  assert.equal(parseAccessDays(ACCESS_NO_END), null);
  assert.equal(parseAccessDays(null), DEFAULT_ACCESS_DAYS);
  assert.equal(parseAccessDays(""), DEFAULT_ACCESS_DAYS);
});

test("anything else is refused, not guessed at", () => {
  for (const raw of ["0", "2", "-7", "7.5", "365", "abc", "99999", " 7days"]) {
    assert.equal(parseAccessDays(raw), "bad", raw);
  }
});

test("the end is that many days from now, or none", () => {
  const now = new Date("2026-12-08T10:00:00.000Z");
  assert.equal(accessUntilFrom(7, now), "2026-12-15T10:00:00.000Z");
  assert.equal(accessUntilFrom(1, now), "2026-12-09T10:00:00.000Z");
  assert.equal(accessUntilFrom(null, now), null);
});

test("days left round up and stop at zero", () => {
  const now = new Date("2026-12-08T10:00:00.000Z");
  assert.equal(daysLeft("2026-12-08T15:00:00.000Z", now), 1);
  assert.equal(daysLeft("2026-12-15T10:00:00.000Z", now), 7);
  assert.equal(daysLeft("2026-12-08T09:00:00.000Z", now), 0);
  assert.equal(daysLeft(null, now), null);
  assert.equal(daysLeft("not a date", now), null);
});
