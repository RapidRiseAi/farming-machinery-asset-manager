import assert from "node:assert/strict";
import { test } from "node:test";
import { JOB_SHOWS, jobGroup, jobShow, jobWords, minesFirst } from "./job-list";
import { wordsFound } from "./search-words";

test("nobody has begun a card that is open or was opened by a failed check", () => {
  assert.deepEqual(["reported", "open", "in_progress", "waiting_parts", "completed", "approved"].map(jobGroup),
    ["todo", "todo", "doing", "doing", "review", "done"]);
});

test("every state is under exactly one filter, and old links still land", () => {
  const shown = Object.values(JOB_SHOWS).flat();
  assert.deepEqual([...shown].sort(), ["approved", "completed", "in_progress", "open", "reported", "waiting_parts"]);
  assert.equal(jobShow("reported"), "open");
  assert.equal(jobShow("waiting_parts"), "waiting_parts");
  assert.equal(jobShow("toString"), undefined);
  assert.equal(jobShow("nonsense"), undefined);
  assert.equal(jobShow(undefined), undefined);
});

test("a card is about what was wrong, else what was done, else nothing", () => {
  assert.equal(jobWords({ reported_problem: " Leaks oil ", work_performed: "New seal" }), "Leaks oil");
  assert.equal(jobWords({ reported_problem: " ", work_performed: "New seal" }), "New seal");
  assert.equal(jobWords({ reported_problem: null }), null);
});

test("a mechanic reads their own jobs first, then what nobody has, and the order within stays", () => {
  const job = (id: string, mechanic_user_id: string | null, work_mode = "internal") => ({ id, mechanic_user_id, work_mode });
  const list = [job("a", "other"), job("b", null), job("c", "me"), job("d", null, "external"), job("e", null), job("f", "me")];
  assert.deepEqual(minesFirst(list, "me").map((c) => c.id), ["c", "f", "b", "e", "a", "d"]);
});

test("a search finds every word anywhere in the row, without accents or capitals", () => {
  const row = ["Môreson Hilux", "Remme skree", null, "Sipho Ndlovu"];
  assert.ok(wordsFound("moreson sipho", row));
  assert.ok(wordsFound("  REMME ", row));
  assert.ok(wordsFound("", row));
  assert.ok(!wordsFound("hilux koppelaar", row));
});
