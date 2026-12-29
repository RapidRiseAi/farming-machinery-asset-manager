import { test } from "node:test";
import assert from "node:assert/strict";
import { canChangeTask, isTimeOfDay, readTaskForm, remindValue, shortTime, startRemind } from "./calendar-tasks";

const form = (v: Record<string, string>) => ({ get: (k: string) => (k in v ? v[k] : null) });
const MACHINE = "0d8f3a52-6f8e-4c1a-9a0b-2f7f4b7c9e11";
const PERSON = "7b2f1c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

test("a task form is read into the row: trimmed, times cut to minutes, blanks as nothing", () => {
  const r = readTaskForm(form({
    title: "  Grease the baler ", due_date: "2027-01-04", due_time: "07:30", machine_id: MACHINE,
    assigned_to: PERSON, remind_minutes: "1440", repeat: "weekly", notes: " ",
  }));
  assert.deepEqual(r, { ok: true, value: {
    title: "Grease the baler", notes: null, due_date: "2027-01-04", due_time: "07:30", machine_id: MACHINE,
    assigned_to: PERSON, remind_minutes: 1440, repeat: "weekly",
  } });
  const plain = readTaskForm(form({ title: "Collect tyres", due_date: "2027-01-04" }));
  assert.ok(plain.ok && plain.value.remind_minutes === null && plain.value.repeat === "none" && plain.value.due_time === null);
});

test("what a task form may not hold is refused with a code to show", () => {
  assert.deepEqual(readTaskForm(form({ title: " ", due_date: "2027-01-04" })), { ok: false, error: "task-title-required" });
  assert.deepEqual(readTaskForm(form({ title: "X", due_date: "2027-02-30" })), { ok: false, error: "task-date-required" });
  assert.deepEqual(readTaskForm(form({ title: "X", due_date: "2027-01-04", due_time: "25:00" })), { ok: false, error: "bad-request" });
  assert.deepEqual(readTaskForm(form({ title: "X", due_date: "2027-01-04", remind_minutes: "5" })), { ok: false, error: "bad-request" });
  assert.deepEqual(readTaskForm(form({ title: "X", due_date: "2027-01-04", repeat: "hourly" })), { ok: false, error: "bad-request" });
  assert.deepEqual(readTaskForm(form({ title: "X", due_date: "2027-01-04", machine_id: "tractor" })), { ok: false, error: "bad-request" });
});

test("times and reminders read as people choose them", () => {
  assert.ok(isTimeOfDay("07:30") && isTimeOfDay("23:59:00") && !isTimeOfDay("7:30") && !isTimeOfDay("24:00"));
  assert.equal(shortTime("07:30:00"), "07:30");
  assert.equal(shortTime(null), "");
  assert.equal(remindValue(null), "");
  assert.equal(remindValue(60), "60");
  // A value no option has (set some other way) shows as the day before rather than as nothing.
  assert.equal(remindValue(90), "1440");
});

test("who may change a task: managers, whoever added it, whoever it is for", () => {
  const task = { created_by: "a", assigned_to: "b" };
  assert.ok(canChangeTask(task, "a", false));
  assert.ok(canChangeTask(task, "b", false));
  assert.ok(canChangeTask(task, "c", true));
  assert.ok(!canChangeTask(task, "c", false));
});

test("a new task never starts on a reminder that has already gone by", () => {
  const now = Date.parse("2026-12-29T14:00:00+02:00");
  assert.equal(startRemind("2027-01-05", "", now), "1440");
  // Tomorrow with no time: the day before at 07:00 was this morning, so tomorrow at 07:00 instead.
  assert.equal(startRemind("2026-12-30", "", now), "0");
  assert.equal(startRemind("2026-12-30", "16:00", now), "1440");
  assert.equal(startRemind("2026-12-29", "16:00", now), "0");
  assert.equal(startRemind("2026-12-29", "", now), "");
  assert.equal(startRemind("2026-12-01", "", now), "");
  assert.equal(startRemind("", "", now), "1440");
});
