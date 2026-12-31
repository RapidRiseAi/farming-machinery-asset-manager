import { test } from "node:test";
import assert from "node:assert/strict";
import { jobStanding } from "./job-standing";

const JOB = { status: "open", mine: false, name: null as string | null, canApprove: false, approvedOn: null as string | null, approvedBy: null as string | null };

test("a job that nobody has begun says whose it is", () => {
  assert.equal(jobStanding(JOB, "en"), "Nobody is on this job yet.");
  assert.equal(jobStanding({ ...JOB, status: "reported", name: "Sipho Ndlovu" }, "en"), "Sipho Ndlovu will do this one.");
  assert.equal(jobStanding({ ...JOB, name: "Sipho Ndlovu", mine: true }, "af"), "Hierdie een is joune.");
});

test("work under way and work that waits for parts name the person too", () => {
  assert.equal(jobStanding({ ...JOB, status: "in_progress", name: "Agri Trek" }, "en"), "Agri Trek is busy with this one.");
  assert.equal(jobStanding({ ...JOB, status: "waiting_parts", mine: true, name: "Agri Trek" }, "en"), "You are waiting for parts.");
  // A name can hold what a text replacement would read as a command of its own.
  assert.equal(jobStanding({ ...JOB, status: "in_progress", name: "$& Sons" }, "en"), "$& Sons is busy with this one.");
});

test("finished work says who still has to look at it, approved work who did", () => {
  assert.notEqual(jobStanding({ ...JOB, status: "completed", canApprove: true }, "en"), jobStanding({ ...JOB, status: "completed" }, "en"));
  assert.match(jobStanding({ ...JOB, status: "approved", approvedOn: "2026-12-16T08:00:00Z", approvedBy: "Pieter Botha" }, "en"), /^Approved by Pieter Botha on 16 Dec 2026\.$/);
  assert.match(jobStanding({ ...JOB, status: "approved", approvedOn: "2026-12-16T08:00:00Z" }, "en"), /^Approved on 16 Dec 2026\.$/);
  assert.equal(jobStanding({ ...JOB, status: "approved" }, "en"), "Approved.");
});

test("every state has its sentence in both languages", () => {
  for (const status of ["reported", "open", "in_progress", "waiting_parts", "completed", "approved"]) {
    for (const mine of [true, false]) {
      for (const name of [null, "Sipho"]) {
        for (const locale of ["en", "af"] as const) assert.doesNotMatch(jobStanding({ ...JOB, status, mine, name }, locale), /jobview|\{/);
      }
    }
  }
});
