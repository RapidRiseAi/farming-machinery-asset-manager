import assert from "node:assert/strict";
import test from "node:test";
import {
  dateTime,
  daysAgo,
  greeting,
  hourOfDay,
  monthLabel,
  quietHoursRange,
  relativeDate,
  shortDate,
  todayInSouthAfrica,
  todayLocal,
} from "./format";

// Run as a server would: Vercel formats in UTC. Without this the test passes on
// any machine that already sits in South Africa, which is the machine a
// developer here uses, so it would prove nothing. Node reads TZ when it
// formats, not when a module is imported, so setting it here still applies to
// the functions imported above. `node --test` runs each file in its own
// process, so this does not leak into other suites.
process.env.TZ = "UTC";

// 23:30 UTC on the 14th is 01:30 on the 15th in Johannesburg.
const INSTANT = "2026-09-14T23:30:00.000Z";

test("control: this process really is formatting in UTC", () => {
  const unpinned = new Date(INSTANT).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", hour12: false });
  assert.equal(unpinned, "23:30");
});

test("a date is the South African calendar day, not the server's", () => {
  assert.match(shortDate(INSTANT, "en"), /\b15\b/);
  assert.doesNotMatch(shortDate(INSTANT, "en"), /\b14\b/);
});

test("a time is South African time, so server and browser render the same text", () => {
  const text = dateTime(INSTANT, "en");
  assert.match(text, /01:30/);
  assert.match(text, /\b15\b/);
});

test("a day boundary is South Africa's, not the server's", () => {
  // 23:30 UTC on the 14th is 01:30 on the 15th in Johannesburg, and "now" is
  // 08:00 that same South African morning. Counting in UTC calls it yesterday.
  const captured = "2026-09-14T23:30:00.000Z";
  const now = new Date("2026-09-15T06:00:00.000Z");
  assert.equal(daysAgo(captured, now), 0);
  assert.equal(relativeDate(captured, "en", now), "Today");
});

test("ordinary gaps are unchanged", () => {
  const now = new Date("2026-09-15T10:00:00.000Z");
  assert.equal(daysAgo("2026-09-14T10:00:00.000Z", now), 1);
  assert.equal(relativeDate("2026-09-14T10:00:00.000Z", "en", now), "Yesterday");
  assert.equal(daysAgo("2026-09-16T10:00:00.000Z", now), -1);
  assert.equal(relativeDate("2026-09-16T10:00:00.000Z", "en", now), "Tomorrow");
});

test("today is the South African date, not the UTC date the server is on", () => {
  // 23:30 UTC on the 14th is 01:30 on the 15th in Johannesburg: the window in which
  // `toISOString().slice(0, 10)` defaulted every date field to yesterday.
  const lateUtc = new Date(INSTANT);
  assert.equal(lateUtc.toISOString().slice(0, 10), "2026-09-14");
  assert.equal(todayLocal(lateUtc), "2026-09-15");
  assert.equal(todayInSouthAfrica(lateUtc), "2026-09-15");
  // Mid-morning both calendars agree.
  assert.equal(todayLocal(new Date("2026-09-15T08:00:00.000Z")), "2026-09-15");
  assert.match(todayLocal(), /^\d{4}-\d{2}-\d{2}$/);
});

test("a month heading is South Africa's month at the boundary", () => {
  // 23:30 UTC on 31 March is 01:30 on 1 April on the farm.
  const label = monthLabel("2026-03-31T23:30:00.000Z", "en");
  assert.match(label, /Apr/);
  assert.match(label, /2026/);
});

test("an hour of the day reads as a 24-hour clock time", () => {
  assert.equal(hourOfDay(20, "en"), "20:00");
  assert.equal(hourOfDay(5, "af"), "05:00");
  assert.equal(hourOfDay(0, "en"), "00:00");
  assert.equal(hourOfDay(5.5, "en"), "05:30");
  assert.equal(hourOfDay(null, "en"), "-");
  assert.equal(hourOfDay(25, "en"), "-");
  assert.equal(hourOfDay(-1, "en"), "-");
});

test("quiet hours read as a window, with a translated connector", () => {
  assert.equal(quietHoursRange(20, 5, "en"), "20:00 to 05:00");
  const af = quietHoursRange(20, 5, "af");
  assert.match(af, /^20:00 \S+ 05:00$/);
  assert.equal(quietHoursRange(20, null, "en"), "-");
  assert.equal(quietHoursRange(undefined, 5, "en"), "-");
});

test("the greeting goes by South African time and uses the first name only", () => {
  assert.equal(greeting("Sipho Ndlovu", new Date("2026-12-31T09:59:00Z"), "en"), "Good morning, Sipho");
  assert.equal(greeting("Sipho Ndlovu", new Date("2026-12-31T10:00:00Z"), "en"), "Good afternoon, Sipho");
  assert.equal(greeting(" Thabo Khumalo", new Date("2026-12-31T16:15:00Z"), "af"), "Goeienaand, Thabo");
  assert.equal(greeting("Sipho", new Date("2026-12-31T23:30:00Z"), "en"), "Good morning, Sipho");
});
