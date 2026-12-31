import assert from "node:assert/strict";
import { test } from "node:test";
import { easterSunday, publicHoliday, SA_HOLIDAYS } from "./sa-holidays";
import { shiftDay } from "./calendar";
import { t } from "@/lib/i18n";

test("Easter falls where the calendars say", () => {
  assert.deepEqual([2024, 2025, 2026, 2027, 2028, 2030].map(easterSunday),
    ["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2028-04-16", "2030-04-21"]);
});

test("a year holds its twelve holidays, moved to the Monday when they fall on a Sunday", () => {
  const year = (y: number) => {
    const out: string[] = [];
    for (let d = `${y}-01-01`; d.startsWith(String(y)); d = shiftDay(d, 1)) if (publicHoliday(d)) out.push(d.slice(5));
    return out;
  };
  // gov.za's own list for 2026: 9 August is a Sunday, so Monday 10 August is a holiday too.
  assert.deepEqual(year(2026), ["01-01", "03-21", "04-03", "04-06", "04-27", "05-01", "06-16", "08-09", "08-10", "09-24", "12-16", "12-25", "12-26"]);
  // 2027: Human Rights Day is a Sunday, and so is Boxing Day.
  assert.deepEqual(year(2027), ["01-01", "03-21", "03-22", "03-26", "03-29", "04-27", "05-01", "06-16", "08-09", "09-24", "12-16", "12-25", "12-26", "12-27"]);
});

test("a Sunday Christmas does not add a day: the Monday is the Day of Goodwill already", () => {
  assert.equal(publicHoliday("2022-12-25"), "christmas");
  assert.equal(publicHoliday("2022-12-26"), "goodwill");
  assert.equal(publicHoliday("2022-12-27"), null);
});

test("every holiday has a name in both languages", () => {
  for (const key of SA_HOLIDAYS) for (const lang of ["en", "af"] as const) {
    assert.notEqual(t(`holiday.${key}`, lang), `holiday.${key}`, `${lang} ${key}`);
  }
});
