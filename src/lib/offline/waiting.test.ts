import assert from "node:assert/strict";
import { test } from "node:test";
import { belongsHere, needsSignalNow, pathNeedsSignal } from "./form-summary";
import { entryPairs } from "./waiting-text";
import { pagesTouched } from "./sync";
import type { QueuedMutation } from "./types";

const VEHICLE = "0b7d6a1e-2c3f-4a5b-9c8d-7e6f5a4b3c2d";
const JOB = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

function kept(over: Partial<QueuedMutation>): QueuedMutation {
  return { client_id: "c1", client_ts: "2026-12-17T08:00:00Z", type: "form", scope: "app", fields: {}, queued_at: 1, ...over };
}

test("a waiting save shows on the page it was made on, and on the pages of the records it names", () => {
  const line = kept({ form_path: `/jobcards/${JOB}?tab=lines`, form_entries: [["1_job_card_id", JOB], ["1_part", "Oil filter"]] });
  assert.equal(belongsHere(line, `/jobcards/${JOB}`), true);
  assert.equal(belongsHere(line, `/jobcards/${JOB}/`), true);
  assert.equal(belongsHere(line, "/jobcards"), false);
  // Made on the vehicle's page, about its job card: shown on the job card too.
  const fromVehicle = kept({ form_path: `/machines/${VEHICLE}`, form_entries: [["1_job_card_id", JOB.toUpperCase()]] });
  assert.equal(belongsHere(fromVehicle, `/jobcards/${JOB}`), true);
  assert.equal(belongsHere(fromVehicle, `/machines/${VEHICLE}`), true);
  assert.equal(belongsHere(fromVehicle, "/fuel"), false);
  // A field capture: on its vehicle and on its list, not elsewhere.
  const fuel = kept({ type: "log_fuel", fields: { machine_id: VEHICLE, litres: "40" } });
  assert.equal(belongsHere(fuel, `/machines/${VEHICLE}`), true);
  assert.equal(belongsHere(fuel, "/fuel"), true);
  assert.equal(belongsHere(fuel, "/faults"), false);
  assert.equal(belongsHere(fuel, `/machines/${JOB}`), false);
  // A text body (an action called with values) is searched as well.
  assert.equal(belongsHere(kept({ form_path: "/dashboard", form_text: `["${VEHICLE}",3]` }), `/machines/${VEHICLE}`), true);
});

test("signing out, paying and the desks never wait for signal; other saves may", () => {
  for (const path of ["/billing", "/billing/plan", "/activate", "/admin/ideas", "/mfa", "/support", "/login", "/suspended", "/closed"]) {
    assert.equal(pathNeedsSignal(path), true, path);
  }
  for (const path of ["/", "/machines", "/billingx", "/fuel", "/work/documents/1"]) assert.equal(pathNeedsSignal(path), false, path);
  const marked = { closest: (s: string) => (s === "[data-needs-signal]" ? ({} as Element) : null) } as unknown as Element;
  const plain = { closest: () => null } as unknown as Element;
  assert.equal(needsSignalNow("/machines", { form: marked, submitter: null }), true);
  assert.equal(needsSignalNow("/machines", { form: plain, submitter: marked }), true);
  assert.equal(needsSignalNow("/machines", { form: plain, submitter: plain }), false);
  assert.equal(needsSignalNow("/machines", null), false);
  assert.equal(needsSignalNow("/billing", null), true);
});

test("a waiting save is described as the screen showed it, else by its fields without ids", () => {
  assert.deepEqual(entryPairs(kept({ form_summary: [["Vehicle", "Hilux"], ["Litres", "40"]], form_entries: [["1_machine_id", VEHICLE]] })), [["Vehicle", "Hilux"], ["Litres", "40"]]);
  assert.deepEqual(
    entryPairs(kept({ form_entries: [["0", '["$K1"]'], ["1_machine_id", VEHICLE], ["1_litres", "40"], ["1_request_id", "r"], ["1_note", ""], ["$ACTION_1:0", "x"]] })),
    [["litres", "40"]],
  );
  assert.deepEqual(entryPairs(kept({ type: "log_reading", fields: { machine_id: VEHICLE, reading: "2219", token: "t" } })), [["reading", "2219"]]);
});

test("a sent save refreshes the kept copies of the page it was made on and the records it names", () => {
  assert.deepEqual(pagesTouched({ form_path: `/jobcards/${JOB}?tab=lines`, fields: {} }), [`/jobcards/${JOB}`]);
  assert.deepEqual(pagesTouched({ fields: { machine_id: VEHICLE } }), [`/machines/${VEHICLE}`]);
  assert.deepEqual(pagesTouched({ fields: {} }), []);
});
