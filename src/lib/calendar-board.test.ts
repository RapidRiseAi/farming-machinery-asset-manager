import assert from "node:assert/strict";
import { test } from "node:test";
import { boardEntries, tripTime, type BoardExtras, type BoardReader } from "./calendar-board";
import type { CalendarItem } from "./calendar";
import type { CalendarTask } from "./calendar-tasks";

const item = (over: Partial<CalendarItem>): CalendarItem => ({
  kind: "service_due", item_id: "a", machine_id: "m", machine_name: "Isuzu", title: "Oil service", detail: null, on_date: "2026-12-28", state: "ok", ...over,
});
const task = (over: Partial<CalendarTask>): CalendarTask => ({
  id: "t1", title: "Order diesel", notes: null, due_date: "2026-12-28", due_time: null, machine_id: null, assigned_to: null, remind_minutes: null,
  repeat: "none", done_at: null, done_by: null, created_by: "me", ...over,
});
const extras = (over: Partial<BoardExtras> = {}): BoardExtras => ({ tasks: new Map(), jobStatus: new Map(), requestStatus: new Map(), trips: new Map(), ...over });
const reader: BoardReader = { locale: "en", me: "me", nameOf: (id) => (id === "thabo" ? "Thabo" : "Pieter"), today: "2026-12-28", to: "2027-01-31" };
const lines = (items: CalendarItem[], x = extras(), r = reader) => boardEntries(items, x, r).map((e) => `${e.day.slice(5)} ${e.title} / ${e.line}${e.badge ? ` [${e.badge.label}]` : ""}${e.time ? ` ${e.time}` : ""}`);

test("each kind reads as words, with the vehicle and nothing said twice", () => {
  assert.deepEqual(lines([item({})]), ["12-28 Oil service / Service · Isuzu"]);
  assert.deepEqual(lines([item({ kind: "job_card", title: "repair", detail: "Agri Trek", item_id: "j" })], extras({ jobStatus: new Map([["j", "waiting_parts"]]) })),
    ["12-28 Repair / Job card · Isuzu · at Agri Trek · Waiting for parts"]);
  assert.deepEqual(lines([item({ kind: "licence", title: "vehicle_licence", detail: "CA 1", state: "overdue" })]), ["12-28 Vehicle licence / Expires · Isuzu · CA 1 [Overdue]"]);
  assert.deepEqual(lines([item({ kind: "warranty_end", title: null })]), ["12-28 Warranty ends / Isuzu"]);
  assert.deepEqual(lines([item({ kind: "fine_deadline", title: "N1", detail: "N1" })]), ["12-28 N1 / Name the driver by this day · Isuzu"]);
  assert.deepEqual(lines([item({ kind: "invoice_due", title: "Agri Trek", detail: "INV-3", machine_name: null })]), ["12-28 Agri Trek / Invoice due · INV-3"]);
});

test("a work request without a title says its status, never the code", () => {
  const x = extras({ requestStatus: new Map([["w", "in_progress"]]) });
  assert.deepEqual(lines([item({ kind: "work_request", item_id: "w", title: "repair", detail: "in_progress" })], x), ["12-28 Repair / Contractor · Isuzu · In progress"]);
  assert.deepEqual(lines([item({ kind: "work_request", item_id: "w", title: "repair", detail: "Gearbox noise" })], x), ["12-28 Repair / Contractor · Isuzu · Gearbox noise"]);
});

test("a trip says when it leaves in South African time, and that it is on the road", () => {
  assert.equal(tripTime("2026-12-28T05:30:00+00:00"), "07:30");
  assert.equal(tripTime("2026-12-27T22:00:00+00:00"), null, "midnight here: no time was given");
  assert.equal(tripTime(null), null);
  const x = extras({ trips: new Map([["r", { status: "underway", planned_start: "2026-12-28T05:30:00+00:00" }]]) });
  assert.deepEqual(lines([item({ kind: "trip", item_id: "r", title: "Malmesbury - Paarl", detail: "Thabo", state: "due_soon" })], x),
    ["12-28 Malmesbury - Paarl / Trip · Isuzu · Thabo [On the road] 07:30"]);
});

test("a task says who it is for or from, and a repeating one is seen on every day it comes round", () => {
  const mine = task({ repeat: "weekly" });
  const given = task({ id: "t2", title: "Wash", assigned_to: "me", created_by: "boss", due_time: "16:00:00" });
  const x = extras({ tasks: new Map([["t1", mine], ["t2", given]]) });
  const all = boardEntries([item({ kind: "task", item_id: "t1", title: "Order diesel", machine_name: null }), item({ kind: "task", item_id: "t2", title: "Wash" })], x, reader);
  assert.deepEqual(all.filter((e) => e.id === "t1").map((e) => [e.day, e.ahead]),
    [["2026-12-28", false], ["2027-01-04", true], ["2027-01-11", true], ["2027-01-18", true], ["2027-01-25", true]]);
  assert.equal(new Set(all.map((e) => e.key)).size, all.length, "every entry has its own key");
  assert.deepEqual(all.filter((e) => e.id === "t2").map((e) => `${e.line} ${e.time}`), ["Isuzu · from Pieter 16:00"]);
  const forThabo = boardEntries([item({ kind: "task", item_id: "t1", title: "x", machine_name: null })], extras({ tasks: new Map([["t1", task({ assigned_to: "thabo" })]]) }), reader);
  assert.equal(forThabo[0].line, "for Thabo");
});

test("inside a day: late first, then what has no time, then the day in its order, done last", () => {
  const x = extras({ tasks: new Map([
    ["1", task({ id: "1", due_time: "16:00" })], ["2", task({ id: "2", due_time: "08:00" })], ["3", task({ id: "3", done_at: "2026-12-28T06:00:00Z" })],
  ]) });
  const order = boardEntries([
    item({ kind: "task", item_id: "1", title: "Afternoon" }), item({ kind: "task", item_id: "3", title: "Done" }), item({ kind: "task", item_id: "2", title: "Morning" }),
    item({ item_id: "s", title: "Service" }), item({ item_id: "o", title: "Late", state: "overdue" }),
  ], x, reader).map((e) => e.title);
  assert.deepEqual(order, ["Late", "Service", "Morning", "Afternoon", "Done"]);
});

test("a task ticked off is not followed ahead: the next one has a row of its own", () => {
  const x = extras({ tasks: new Map([["t1", task({ repeat: "daily", done_at: "2026-12-28T06:00:00Z" })]]) });
  assert.equal(boardEntries([item({ kind: "task", item_id: "t1", title: "x" })], x, reader).length, 1);
});
