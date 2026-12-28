/**
 * Calendar arithmetic, done in strings.
 *
 * The reason this file exists at all is that a calendar built on `Date` picks up the
 * SERVER's timezone. This product renders on Vercel and is read on a farm; a service due
 * on the 1st would show on the 30th for anybody west of the server, and nobody would ever
 * report it as a bug because the date on the machine page would look right. So none of
 * these functions constructs a Date, and these cases check the arithmetic that replaces it.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { t } from "@/lib/i18n";
import {
  CALENDAR_KINDS,
  firstUpcoming,
  lookaheadRange,
  lookbackRange,
  byDay,
  daysInMonth,
  gridDays,
  isDay,
  isMonth,
  itemHref,
  leadingBlanks,
  monthDays,
  monthRange,
  monthTotals,
  repeatDays,
  shiftDay,
  shiftDayByMonths,
  windowRange,
  shiftMonth,
  stateLook,
  weekdayIndex,
  worstState,
  calendarItemTitle,
  type CalendarItem,
} from "./calendar";

function item(over: Partial<CalendarItem> = {}): CalendarItem {
  return {
    kind: "service_due",
    item_id: "i1",
    machine_id: "m1",
    machine_name: "Rooi Massey",
    title: "500-hour service",
    detail: null,
    on_date: "2026-10-12",
    state: "due_soon",
    ...over,
  };
}

test("February knows about leap years without asking a Date", () => {
  assert.equal(daysInMonth("2026-02"), 28);
  assert.equal(daysInMonth("2028-02"), 29);
  // The centuries, which is where a naive rule breaks.
  assert.equal(daysInMonth("1900-02"), 28);
  assert.equal(daysInMonth("2000-02"), 29);
  assert.equal(daysInMonth("2026-04"), 30);
  assert.equal(daysInMonth("2026-12"), 31);
});

test("a month range covers the whole month and nothing else", () => {
  assert.deepEqual(monthRange("2026-10"), { from: "2026-10-01", to: "2026-10-31" });
  assert.deepEqual(monthRange("2026-02"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(monthRange("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
});

test("stepping months wraps the year in both directions", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-06", 0), "2026-06");
  assert.equal(shiftMonth("2026-01", -13), "2024-12");
  assert.equal(shiftMonth("2026-11", 14), "2028-01");
});

test("weekdays are computed, not looked up in the server's timezone", () => {
  // Known days, Monday = 0. 21 September 2026 is a Monday.
  assert.equal(weekdayIndex("2026-09-21"), 0);
  assert.equal(weekdayIndex("2026-09-22"), 1);
  assert.equal(weekdayIndex("2026-09-27"), 6, "Sunday is the last column");
  // Across a leap day, which is where a hand-rolled congruence usually goes wrong.
  assert.equal(weekdayIndex("2028-02-29"), weekdayIndex("2028-03-01") - 1 + 0);
  // And January, which Zeller counts as month 13 of the previous year.
  assert.equal(weekdayIndex("2026-01-01"), 3, "1 January 2026 is a Thursday");
});

test("the grid starts on the right column", () => {
  // October 2026 begins on a Thursday, so three blanks come first in a Monday-first grid.
  assert.equal(leadingBlanks("2026-10"), 3);
  // A month beginning on a Monday needs none.
  assert.equal(leadingBlanks("2026-06"), 0);
});

test("a day takes the colour of the worst thing on it", () => {
  const day = [item({ state: "ok" }), item({ state: "overdue" }), item({ state: "due_soon" })];
  assert.equal(worstState(day), "overdue");
  assert.equal(worstState([item({ state: "ok" }), item({ state: "due_soon" })]), "due_soon");
  assert.equal(worstState([item({ state: "ok" })]), "ok");
  // An empty day has no colour at all, which is not the same as a quiet one.
  assert.equal(worstState([]), null);
});

test("inside a day the loudest is first", () => {
  const grouped = byDay([
    item({ item_id: "quiet", state: "ok" }),
    item({ item_id: "late", state: "overdue" }),
    item({ item_id: "soon", state: "due_soon" }),
    item({ item_id: "other-day", on_date: "2026-10-13" }),
  ]);
  assert.deepEqual(
    grouped.get("2026-10-12")?.map((i) => i.item_id),
    ["late", "soon", "quiet"],
  );
  assert.equal(grouped.get("2026-10-13")?.length, 1);
  assert.equal(grouped.get("2026-10-14"), undefined);
});

test("every day of the month is listed, in order", () => {
  const days = monthDays("2026-02");
  assert.equal(days.length, 28);
  assert.equal(days[0], "2026-02-01");
  assert.equal(days[27], "2026-02-28");
  // Zero-padded, or string comparison against the database's dates stops working.
  assert.ok(days.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));
});

test("a month query parameter is validated before it is trusted", () => {
  assert.equal(isMonth("2026-10"), true);
  assert.equal(isMonth("2026-13"), false);
  assert.equal(isMonth("2026-00"), false);
  assert.equal(isMonth("2026-1"), false);
  assert.equal(isMonth("nonsense"), false);
  assert.equal(isMonth(null), false);
  assert.equal(isMonth(undefined), false);
});

test("each kind links to the thing a planner would act on", () => {
  assert.equal(itemHref(item({ kind: "job_card", item_id: "jc1" })), "/jobcards/jc1");
  assert.equal(itemHref(item({ kind: "work_request", item_id: "wr1" })), "/work/wr1");
  // A driver document has no machine, so it goes to the personnel screen.
  assert.equal(
    itemHref(item({ kind: "driver_document", machine_id: null, machine_name: null })),
    "/team/licences",
  );
  assert.equal(itemHref(item({ kind: "service_due", machine_id: "m9" })), "/machines/m9");
  assert.equal(itemHref(item({ kind: "licence", machine_id: null })), "/machines");
  // Finance: an instalment is paid from its machine's Costs tab; contract dates live on /finance.
  assert.equal(itemHref(item({ kind: "finance_instalment", machine_id: "m9" })), "/machines/m9?tab=costs");
  assert.equal(itemHref(item({ kind: "contract_notice", machine_id: null })), "/finance");
  assert.equal(itemHref(item({ kind: "contract_end", machine_id: "m9" })), "/finance");
});

test("the month tiles count what is loud, not what is there", () => {
  const totals = monthTotals([
    item({ state: "overdue" }),
    item({ state: "overdue" }),
    item({ state: "due_soon" }),
    item({ state: "ok" }),
  ]);
  assert.equal(totals.overdue, 2);
  assert.equal(totals.dueSoon, 1);
  assert.equal(totals.total, 4);
});

test("every state and every kind has words in both languages", () => {
  for (const lang of ["en", "af"] as const) {
    for (const s of ["overdue", "due_soon", "ok"] as const) {
      const key = stateLook(s).labelKey;
      assert.notEqual(t(key, lang), key, `${key} renders its own key in ${lang}`);
    }
    for (const k of CALENDAR_KINDS) {
      const key = `calendarKind.${k}`;
      assert.notEqual(t(key, lang), key, `${key} renders its own key in ${lang}`);
    }
  }
});

test("lookahead and lookback ranges wrap the year", () => {
  assert.deepEqual(lookaheadRange("2026-11"), { from: "2026-12-01", to: "2027-11-30" });
  assert.deepEqual(lookaheadRange("2026-01", 1), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(lookbackRange("2026-02"), { from: "2025-02-01", to: "2026-01-31" });
});

test("firstUpcoming picks the soonest, then the loudest", () => {
  const base = { item_id: "x", machine_id: null, machine_name: null, title: null, detail: null } as const;
  assert.equal(firstUpcoming([]), null);
  const a = { ...base, kind: "licence" as const, on_date: "2026-11-03", state: "ok" as const };
  const b = { ...base, kind: "service_due" as const, on_date: "2026-11-03", state: "due_soon" as const };
  const c = { ...base, kind: "job_card" as const, on_date: "2026-12-01", state: "overdue" as const };
  assert.equal(firstUpcoming([c, a, b]), b);
});

test("a code from the calendar reads as words, in both languages (open request 47)", () => {
  assert.equal(calendarItemTitle(item({ kind: "job_card", title: "repair" }), "en"), "Repair");
  assert.equal(calendarItemTitle(item({ kind: "licence", title: "vehicle_licence" }), "en"), "Vehicle licence");
  assert.notEqual(calendarItemTitle(item({ kind: "driver_document", title: "prdp" }), "af"), "prdp");
  assert.notEqual(calendarItemTitle(item({ kind: "work_request", title: "inspection" }), "en"), "inspection");
  // Words already pass through: a task, a service, a lender.
  assert.equal(calendarItemTitle(item({ kind: "task", title: "Collect the tyres" }), "en"), "Collect the tyres");
  assert.equal(calendarItemTitle(item({ kind: "finance_instalment", title: "WesBank" }), "en"), "WesBank");
});

test("a day is a real day of its month", () => {
  assert.ok(isDay("2028-02-29"));
  for (const no of ["2026-02-29", "2026-13-01", "2026-04-31", "2026-4-1", "", "2026-12-00", null, undefined]) assert.equal(isDay(no), false, String(no));
});

test("days step over month and year ends, and months keep to a shorter month's last day", () => {
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDay("2027-01-01", -1), "2026-12-31");
  assert.equal(shiftDay("2028-02-28", 2), "2028-03-01");
  assert.equal(shiftDay("2026-01-15", 400), "2027-02-19");
  assert.equal(shiftDayByMonths("2026-01-31", 1), "2026-02-28");
  // Counted from the 31st each time, so March is the 31st again.
  assert.equal(shiftDayByMonths("2026-01-31", 2), "2026-03-31");
  assert.equal(shiftDayByMonths("2028-02-29", 12), "2029-02-28");
});

test("a month's page is whole weeks from a Monday, the month inside it", () => {
  for (const month of ["2026-12", "2027-02", "2026-02", "2026-08"]) {
    const days = gridDays(month);
    assert.equal(days.length % 7, 0, month);
    assert.equal(weekdayIndex(days[0]), 0, month);
    assert.ok(days.includes(`${month}-01`) && days.includes(monthRange(month).to), month);
    assert.ok(days.length >= 28 && days.length <= 42, month);
  }
  // February 2027 starts on a Monday and has 28 days: four weeks and nothing else.
  assert.equal(gridDays("2027-02").length, 28);
  assert.deepEqual(windowRange("2026-12"), { from: gridDays("2026-11")[0], to: gridDays("2027-01").at(-1) });
});

test("a repeating task is seen ahead on the days the database will make it for", () => {
  const weekly = { due_date: "2026-12-30", repeat: "weekly" };
  assert.deepEqual(repeatDays(weekly, "2027-01-01", "2027-01-31", "2026-12-28"), ["2027-01-06", "2027-01-13", "2027-01-20", "2027-01-27"]);
  // Late: the days gone by are not shown, as the next one is never made in the past.
  assert.deepEqual(repeatDays({ due_date: "2026-12-01", repeat: "weekly" }, "2026-12-01", "2026-12-31", "2026-12-20"), ["2026-12-22", "2026-12-29"]);
  assert.deepEqual(repeatDays({ due_date: "2026-10-31", repeat: "monthly" }, "2026-11-01", "2027-02-28", "2026-10-31"),
    ["2026-11-30", "2026-12-31", "2027-01-31", "2027-02-28"]);
  assert.deepEqual(repeatDays({ due_date: "2026-12-28", repeat: "none" }, "2026-12-01", "2027-12-31", "2026-12-28"), []);
  assert.equal(repeatDays({ due_date: "2026-12-28", repeat: "daily" }, "2026-12-01", "2027-01-31", "2026-12-28").length, 34);
});
