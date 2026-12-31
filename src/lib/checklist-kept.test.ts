import assert from "node:assert/strict";
import { test } from "node:test";
import { keptKey, keptText, readKept } from "@/lib/checklist-kept";

const typed = { templateId: "t1", answers: { q1: "true", q2: "" }, notes: { q1: "Low" }, meterReading: "4 806,5", overallNotes: "", photos: true };
const now = new Date("2026-12-30T10:00:00Z");

test("what was typed comes back the same day, and not the day after", () => {
  const raw = keptText(typed, now)!;
  const back = readKept(raw, new Date("2026-12-30T16:00:00Z"));
  assert.deepEqual(back, { templateId: "t1", answers: { q1: "true" }, notes: { q1: "Low" }, meterReading: "4 806,5", overallNotes: "", photos: true, at: now.toISOString() });
  assert.equal(readKept(raw, new Date("2026-12-31T10:00:01Z")), null);
  assert.equal(readKept(raw, new Date("2026-12-30T09:00:00Z")), null, "a phone whose clock was put back");
});

test("nothing typed is nothing kept, and a damaged copy is left alone", () => {
  assert.equal(keptText({ templateId: "t1", answers: { q1: "" }, notes: {}, meterReading: " ", overallNotes: "", photos: false }, now), null);
  for (const raw of [null, "", "{", "[]", "null", JSON.stringify({ at: now.toISOString(), answers: "x" })]) assert.equal(readKept(raw, now), null);
});

test("every person and every checklist being finished has a place of its own", () => {
  const keys = [keptKey("u1", "m1"), keptKey("u2", "m1"), keptKey("u1", "m2"), keptKey("u1", "m1", "d1")];
  assert.equal(new Set(keys).size, 4);
});
