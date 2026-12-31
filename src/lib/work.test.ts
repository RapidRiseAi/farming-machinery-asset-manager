import { test } from "node:test";
import assert from "node:assert/strict";
import { WORK_STATUSES, awaitingAnswer, workAsked, workTurn } from "./work";

const w = "5a000000-0000-4000-8000-000000000001";
const of = (side: "farm" | "contractor") => Object.fromEntries(WORK_STATUSES.map((status) => [status, workTurn({ status, workshop_id: w }, side)]));

test("a price or a bill waits for the farm, everything else for the contractor", () => {
  assert.deepEqual(of("farm"), {
    requested: "theirs", viewed: "theirs", quoted: "yours", accepted: "theirs",
    in_progress: "theirs", completed: "theirs", invoiced: "yours", closed: "closed",
  });
});

test("the contractor reads the same requests the other way round", () => {
  assert.deepEqual(of("contractor"), {
    requested: "yours", viewed: "yours", quoted: "theirs", accepted: "yours",
    in_progress: "yours", completed: "yours", invoiced: "theirs", closed: "closed",
  });
});

test("a request nobody was asked to do waits for the farm", () => {
  assert.equal(workTurn({ status: "requested", workshop_id: null }, "farm"), "yours");
});

test("no answer yet covers a request that was only opened", () => {
  assert.deepEqual(WORK_STATUSES.filter(awaitingAnswer), ["requested", "viewed"]);
});

test("a request is named by its title, else by what was written, else by its kind", () => {
  assert.equal(workAsked({ kind: "repair", title: " Brakes ", description: "They squeal" }, "en"), "Brakes");
  assert.equal(workAsked({ kind: "repair", title: null, description: "Just needs a service\nand a wash" }, "en"), "Just needs a service");
  assert.equal(workAsked({ kind: "repair", title: "  ", description: " " }, "en"), "Repair");
  const long = workAsked({ kind: "repair", title: null, description: "The gearbox jumps out of third gear on every hill between the dam and the store and it is getting worse by the day" }, "en");
  assert.ok(long.length <= 101 && long.endsWith("…") && !/\s…$/.test(long), long);
});
