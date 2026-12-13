import assert from "node:assert/strict";
import test from "node:test";
import {
  choice,
  answer,
  updateCount,
  missing,
  startCall,
  reviseCall,
  questions,
  groupFor,
  sections,
} from "./call";
import { parseQuote, calculateQuote, type QuoteDraft } from "./model";
import { SERVICES } from "./catalogue";
import { t } from "@/lib/i18n";
const change = (q: QuoteDraft, next: QuoteDraft) => reviseCall(q, next, "en");
test("13 call prompts cover every service with a review group", () => {
  assert.deepEqual(sections.flat(), questions);
  assert.equal(questions.length, 13);
  for (const s of SERVICES)
    assert.ok(questions.includes(groupFor({ ...s, service: s.id })));
  for (const key of questions)
    for (const lang of ["en", "af"] as const) {
      const k = "dfy.call.questions." + key + ".ask";
      assert.notEqual(t(k, lang), k);
      const hint = "dfy.call.questions." + key + ".hint";
      assert.notEqual(t(hint, lang), hint);
    }
});
test("all three guided examples reconcile and round trip", () => {
  for (const [preset, cents] of [
    ["small", 32500],
    ["lodge", 176666],
    ["fleetPreset", 875833],
  ] as const) {
    const q = startCall(preset, "en");
    assert.equal(calculateQuote(q).standard.grossCents, cents);
    assert.ok(!questions.some((k) => missing(q, k)));
    assert.deepEqual(parseQuote(JSON.parse(JSON.stringify(q))), q);
  }
});
test("one weekly call per site can replace employee phone activity", () => {
  let q = startCall("small", "en");
  q = change(q, answer(q, "drivers", 1));
  assert.equal(calculateQuote(q).standard.grossCents, 50555);
  assert.equal(
    q.lines.some((l) => l.service === "driver_call"),
    false,
  );
  q = change(q, answer(q, "drivers", 2));
  assert.ok(missing(q, "drivers"));
  q = change(q, updateCount(q, "drivers", 10));
  assert.equal(
    q.lines.some((l) => l.service === "foreman"),
    false,
  );
  assert.equal(calculateQuote(q).standard.grossCents, 74166);
  q = change(q, answer(q, "drivers", 0));
  assert.equal(calculateQuote(q).standard.grossCents, 32500);
});
test("setup follows the asset mix and stays separate from monthly bookings", () => {
  let q = startCall("blank", "en");
  assert.equal(choice(q, "setup"), -1);
  q = change(q, answer(q, "setup", 2));
  q = change(q, updateCount(q, "light", 4));
  q = change(q, answer(q, "maintenance", 2));
  assert.ok(missing(q, "maintenance"));
  q = change(q, updateCount(q, "bookings", 3));
  assert.equal(calculateQuote(q).setupMinutes, 40);
  assert.equal(calculateQuote(q).monthlyMinutes, 40);
  q = change(q, answer(q, "setup", 1));
  assert.equal(calculateQuote(q).setupMinutes, 45);
});
test("custom adjustments survive unrelated changes, no duplicates when switching", () => {
  let q = startCall("small", "en");
  q.lines = q.lines.filter((l) => l.service !== "due_review");
  q.lines[0].minutes = 7;
  q.lines.push({ ...q.lines[0], id: "extra", service: "custom" });
  q = change(q, answer(q, "fuel", 1));
  assert.equal(q.lines[0].minutes, 7);
  assert.ok(!q.lines.some((l) => l.service === "due_review"));
  assert.ok(q.lines.some((l) => l.id === "extra"));
  q = change(q, answer(q, "fuel", 2));
  q = change(q, updateCount(q, "fuel", 15));
  assert.equal(q.lines.filter((l) => l.service === "fuel_review").length, 1);
  assert.equal(
    calculateQuote(q).lines.find((l) => l.service === "fuel_capture")
      ?.staffMinutes,
    30,
  );
});

test("changing a visit to remote removes the mileage charge", () => {
  let q = startCall("small", "en");
  q = change(q, updateCount(q, "monthlyKm", 40));
  assert.equal(calculateQuote(q).standard.grossCents, 52500);
  q = change(q, answer(q, "visit", 0));
  assert.equal(q.monthlyKm, 0);
  assert.equal(calculateQuote(q).monthlyMinutes, 19);
});

test("switching to readings only never bills old paperwork or removes custom work", () => {
  let q = startCall("small", "en");
  q.lines.push({
    ...q.lines[0],
    service: "custom",
    id: "manual-1",
    basis: "manual",
    quantity: 1,
    title: "Collect logbook",
    frequency: "once",
    minutes: 30,
    pricing: { mode: "hour", cents: 40000 },
  });
  q = change(q, answer(q, "paper", 3));
  assert.ok(missing(q, "paper"));
  q = change(q, updateCount(q, "readings", 6));
  assert.equal(missing(q, "paper"), false);
  const r = calculateQuote(q);
  assert.equal(r.lines.find((l) => l.service === "meter_capture")?.units, 6);
  assert.ok(!r.lines.some((l) => l.service === "document_file"));
  assert.equal(r.setupLabourCents, 20000);
  q = change(q, answer(q, "paper", 1));
  assert.ok(!q.lines.some((l) => l.service === "meter_capture"));
  assert.equal(q.lines.filter((l) => l.service === "custom").length, 1);
});
