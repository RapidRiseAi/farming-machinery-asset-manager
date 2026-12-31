import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { dateExpiryStatus } from "@/lib/compliance";
import { localDay, todayLocal } from "@/lib/format";

/**
 * A day is the South African day (28 Dec 2026). The server runs in UTC, two hours behind, so a time cut with
 * `.slice(0, 10)` and a "today" read from `new Date().toISOString()` are yesterday between midnight and 02:00 here:
 * the AI page said the month starts again on "31 Dec", and an invoice made at one in the morning carried the day before.
 */

test("an instant is read as the day it is here, and a plain date is left alone", () => {
  // 22:00 UTC on the 31st is midnight on 1 January in South Africa.
  assert.equal(localDay("2026-12-31T22:00:00+00:00"), "2027-01-01");
  assert.equal(localDay("2026-12-31T21:59:59Z"), "2026-12-31");
  assert.equal(localDay("2026-12-31"), "2026-12-31");
  assert.equal(todayLocal(new Date("2026-12-31T22:30:00Z")), "2027-01-01");
});

test("a licence that ended yesterday has ended, also at one in the morning", () => {
  const oneInTheMorning = new Date("2026-12-28T23:00:00Z"); // 01:00 on the 29th here
  assert.equal(dateExpiryStatus("2026-12-28", 30, oneInTheMorning), "expired");
  assert.equal(dateExpiryStatus("2026-12-29", 30, oneInTheMorning), "expiring");
  assert.equal(dateExpiryStatus("2027-01-28", 30, oneInTheMorning), "expiring");
  assert.equal(dateExpiryStatus("2027-01-29", 30, oneInTheMorning), "ok");
});

function* sources(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) yield path;
  }
}

test("no screen, action or export cuts a time down to its UTC day", () => {
  const wrong = [
    // A time column cut to ten letters.
    /(?:_at|At)\)*\.slice\(0, ?10\)/,
    // "Today" asked of the server's clock.
    /new Date\((?:Date\.now\(\)[^)]*)?\)\.toISOString\(\)\.slice\(0, ?10\)/,
  ];
  const found: string[] = [];
  for (const file of sources("src")) {
    readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
      if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
      if (wrong.some((w) => w.test(line))) found.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, [], "use localDay(at) for a time and todayLocal() for today (lib/format)");
});
