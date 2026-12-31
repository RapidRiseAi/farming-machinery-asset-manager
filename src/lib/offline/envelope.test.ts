import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSyncEnvelope, queuedCaptureId } from "./envelope";

function form(fields: unknown = { reading: "10" }) {
  const fd = new FormData();
  fd.set("client_id", "8b400000-0000-4000-8000-000000000001");
  fd.set("client_ts", "2026-09-01T10:00:00Z");
  fd.set("scope", "app"); fd.set("type", "log_reading");
  fd.set("payload", JSON.stringify(fields));
  return fd;
}
test("offline envelope accepts capture timestamp and string fields", () => {
  assert.equal(parseSyncEnvelope(form())?.fields.reading, "10");
});
test("offline envelope rejects nested, null and oversized values", () => {
  for (const fields of [null, [], { reading: 10 }, { reading: {} }, { description: "x".repeat(2001) }]) {
    assert.equal(parseSyncEnvelope(form(fields)), null);
  }
});
test("offline envelope rejects future clocks, unknown scope and public crew mutations", () => {
  const fd = form(); fd.set("client_ts", "2099-01-01"); assert.equal(parseSyncEnvelope(fd), null);
  fd.set("client_ts", "2026-09-01"); fd.set("scope", "other"); assert.equal(parseSyncEnvelope(fd), null);
  fd.set("scope", "public"); fd.set("type", "complete_job"); assert.equal(parseSyncEnvelope(fd), null);
});
test("offline money ignores forged normalized cents and rejects invalid or negative amounts", () => {
  const fd = form({ kind: "part", unit_cost: "1,250.50", unit_cost_cents: "1" }); fd.set("type", "add_job_line");
  assert.equal(parseSyncEnvelope(fd)?.fields.unit_cost_cents, "125050");
  for (const unit_cost of ["nope", "-1", "99999999999999999"]) {
    fd.set("payload", JSON.stringify({ unit_cost })); assert.equal(parseSyncEnvelope(fd), null);
  }
});

test("a queued capture goes by the online attempt's request id, so a lost online save and its queued copy are one capture", () => {
  const online = "8b400000-0000-4000-8000-0000000000aa";
  assert.equal(queuedCaptureId({ reading: "10", request_id: online }, () => "fresh"), online);
  // No id on the form (an older page), or a malformed one: a fresh id, as before.
  assert.equal(queuedCaptureId({ reading: "10" }, () => "fresh"), "fresh");
  assert.equal(queuedCaptureId({ reading: "10", request_id: "not-an-id" }, () => "fresh"), "fresh");
});

test("a figure reaches the database with a dot, however it was typed (29 Dec 2026)", () => {
  assert.equal(parseSyncEnvelope(form({ reading: "69 029,5" }))?.fields.reading, "69029.5");
  assert.equal(parseSyncEnvelope(form({ reading: "1,500", litres: "45,5" }))?.fields.reading, "1500");
  assert.equal(parseSyncEnvelope(form({ litres: "45,5" }))?.fields.litres, "45.5");
  // What is no figure goes on as it was, for the database to refuse.
  assert.equal(parseSyncEnvelope(form({ reading: "ten" }))?.fields.reading, "ten");
});
