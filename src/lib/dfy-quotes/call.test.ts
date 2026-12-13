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
    ["small", 28333],
    ["lodge", 115000],
    ["fleetPreset", 606666],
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
  assert.equal(calculateQuote(q).standard.grossCents, 46388);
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
  assert.equal(calculateQuote(q).standard.grossCents, 53333);
  q = change(q, answer(q, "drivers", 0));
  assert.equal(calculateQuote(q).standard.grossCents, 28333);
});
test("setup follows the asset mix and stays separate from monthly bookings", () => {
  let q = startCall("blank", "en");
  assert.equal(choice(q, "setup"), -1);
  q = change(q, answer(q, "setup", 2));
  q = change(q, updateCount(q, "light", 4));
  q = change(q, answer(q, "maintenance", 2));
  assert.ok(missing(q, "maintenance"));
  q = change(q, updateCount(q, "bookings", 3));
  assert.equal(calculateQuote(q).setupMinutes, 32);
  assert.equal(calculateQuote(q).monthlyMinutes, 22);
  q = change(q, answer(q, "setup", 1));
  assert.equal(calculateQuote(q).setupMinutes, 25);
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
    15,
  );
});

test("changing a visit to remote removes the mileage charge", () => {
  let q = startCall("small", "en");
  q = change(q, updateCount(q, "monthlyKm", 40));
  assert.equal(calculateQuote(q).standard.grossCents, 48333);
  q = change(q, answer(q, "visit", 0));
  assert.equal(q.monthlyKm, 0);
  assert.equal(calculateQuote(q).monthlyMinutes, 14);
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

test("all 13 service price sections have editable work and match the prompts that add it", () => {
  const rows = SERVICES.filter((s) => s.id !== "travel").map((s) => ({
    ...s,
    service: s.id,
  }));
  const groups = questions.map((k) => rows.filter((s) => groupFor(s) === k));
  assert.ok(groups.every((g) => g.length > 0));
  assert.equal(new Set(groups.flat().map((s) => s.id)).size, rows.length);
  assert.ok(groups[0].some((s) => s.id === "asset_change"));
  assert.ok(groups[1].some((s) => s.id === "light_setup"));
  const blank = startCall("blank", "en");
  const fleet = change(blank, updateCount(blank, "light", 4));
  assert.equal(fleet.lines.length, 0);
  for (const [index, key] of questions.entries()) {
    if (!index) continue;
    const seed = startCall("fleetPreset", "en");
    const answers = [0, 2, 2, 2, 2, 2, 4, 3, 2, 2, 3, 3, 1];
    seed.call!.choices = Array(12).fill(0);
    seed.lines = [];
    for (const k of [
      "bookings",
      "quotes",
      "invoices",
      "movements",
      "readings",
    ] as const)
      seed.call![k] = 5;
    const answered = change(seed, answer(seed, key, answers[index]));
    assert.ok(answered.lines.length, key);
    for (const item of answered.lines)
      assert.equal(groupFor(item), key, item.service);
  }
  assert.equal(
    groupFor({ service: "foreman", category: "drivers" }),
    "drivers",
  );
});
