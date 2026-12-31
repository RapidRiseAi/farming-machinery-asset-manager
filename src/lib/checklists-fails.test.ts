import assert from "node:assert/strict";
import { test } from "node:test";
import { answerFails } from "@/lib/checklists";

/** The form's own copy of the database's rule (`record_checklist_defects`, 20261211130000): same answers, same verdict. */
const rule = (fail_when: string | null, fail_threshold: number | null = null) => ({ fail_when, fail_threshold });

test("a yes or no question fails on the answer its rule names", () => {
  assert.equal(answerFails(rule("unchecked"), "false"), true);
  assert.equal(answerFails(rule("unchecked"), "true"), false);
  assert.equal(answerFails(rule("checked"), "true"), true);
  assert.equal(answerFails(rule("checked"), "false"), false);
});

test("a question without a rule, or without an answer, is not wrong", () => {
  assert.equal(answerFails(rule(null), "false"), false);
  assert.equal(answerFails(rule("unchecked"), null), false);
  assert.equal(answerFails(rule("below", 3), " "), false);
});

test("a figure fails past its limit, and exactly on it is fine", () => {
  assert.equal(answerFails(rule("below", 1.6), "1.5"), true);
  assert.equal(answerFails(rule("below", 1.6), "1.6"), false);
  assert.equal(answerFails(rule("above", 100), "100.5"), true);
  assert.equal(answerFails(rule("above", 100), "100"), false);
  // Words where a figure belongs, or a rule with no figure: the database leaves both alone.
  assert.equal(answerFails(rule("below", 3), "low"), false);
  assert.equal(answerFails(rule("below"), "1"), false);
});
