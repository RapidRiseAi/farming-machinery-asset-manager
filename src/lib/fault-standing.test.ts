import assert from "node:assert/strict";
import { test } from "node:test";
import { faultActions, faultStanding, jobStillRuns, type FaultFacts } from "./fault-standing";
import { WORK_STATUSES } from "./work";

const say = (f: Partial<FaultFacts>, locale: "en" | "af" = "en") => {
  const s = faultStanding({ status: "open", ...f }, locale);
  return s.who ? `${s.label} | ${s.who}` : s.label;
};

test("a problem says where it stands once, the furthest thing that is true", () => {
  const sipho = { name: "Sipho", you: false };
  assert.equal(say({}), "Nobody looking at it yet");
  assert.equal(say({ status: "acknowledged" }), "Seen");
  assert.equal(say({ person: sipho }), "Sipho has it");
  assert.equal(say({ person: { name: "Sipho", you: true } }), "You have it");
  assert.equal(say({ status: "in_progress", person: sipho }), "In progress | Sipho has it");
  // A job card says more than who the problem was given to before it.
  assert.equal(say({ status: "in_job", job: "waiting_parts", person: sipho }), "Waiting for parts");
  // A driver may not open the card: it is on one, and that is what they can know.
  assert.equal(say({ status: "in_job", job: null }), "On a job card");
  assert.equal(say({ request: { status: "quoted", contractor: "Agri Trek" } }), "Quoted | With Agri Trek");
  assert.equal(say({ status: "resolved", job: "approved", person: sipho }), "Sorted");
});

test("only a problem nobody picked up is nobody's", () => {
  const nobody = (f: Partial<FaultFacts>) => faultStanding({ status: "open", ...f }, "en").nobody;
  assert.equal(nobody({}), true);
  for (const f of [{ status: "acknowledged" }, { status: "in_job" }, { job: "open" }, { person: { name: "S", you: false } }, { request: { status: "requested", contractor: null } }, { status: "resolved" }]) {
    assert.equal(nobody(f), false, JSON.stringify(f));
  }
});

test("every state has words in both languages", () => {
  for (const locale of ["en", "af"] as const) {
    const facts: FaultFacts[] = [
      ...["open", "in_job", "scheduled", "resolved", "acknowledged", "in_progress"].map((status) => ({ status })),
      ...["reported", "open", "in_progress", "waiting_parts", "completed", "approved"].map((job) => ({ status: "in_job", job })),
      ...WORK_STATUSES.map((status) => ({ status: "open", request: { status, contractor: "Agri Trek" } })),
    ];
    for (const f of facts) {
      const s = faultStanding(f, locale);
      assert.ok(s.label && !/[._{]/.test(`${s.label}${s.who ?? ""}`), `${locale} ${JSON.stringify(f)}: ${s.label}`);
    }
  }
});

test("what can be done with a problem follows where it is and who is reading", () => {
  const manager = { canJob: true, canResolve: true, job: null, onCard: false, asked: false };
  const contractor = { ...manager, canResolve: false };
  const driver = { ...manager, canJob: false, canResolve: false };
  assert.deepEqual(faultActions({ status: "open", ...manager }), ["give", "sorted", "start", "seen"]);
  assert.deepEqual(faultActions({ status: "acknowledged", ...manager }), ["give", "sorted", "start"]);
  assert.deepEqual(faultActions({ status: "in_progress", ...manager }), ["give", "sorted"]);
  // The job card says who and how far, and finishing it sorts the problem.
  assert.deepEqual(faultActions({ status: "in_job", ...manager, job: "in_progress", onCard: true }), []);
  assert.deepEqual(faultActions({ status: "in_job", ...manager, job: "approved", onCard: true }), ["sorted"]);
  assert.deepEqual(faultActions({ status: "open", ...manager, asked: true }), ["sorted"]);
  assert.deepEqual(faultActions({ status: "resolved", ...manager }), ["reopen"]);
  assert.deepEqual(faultActions({ status: "open", ...contractor }), ["start", "seen"]);
  // Somebody else's card, which this contractor may not open.
  assert.deepEqual(faultActions({ status: "in_job", ...contractor, onCard: true }), []);
  for (const status of ["open", "in_job", "resolved"]) assert.deepEqual(faultActions({ status, ...driver }), []);
});

test("a finished job no longer holds its problem", () => {
  assert.equal(jobStillRuns(null), false);
  assert.equal(jobStillRuns("approved"), false);
  assert.equal(jobStillRuns("completed"), false);
  assert.equal(jobStillRuns("waiting_parts"), true);
});
