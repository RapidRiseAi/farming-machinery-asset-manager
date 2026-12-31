import assert from "node:assert/strict";
import { test } from "node:test";
import { firstChecklist, formatChecklistValue, openAnswers, questionOf, savedAnswerWrong, type AskedQuestion, type OpenAnswer } from "@/lib/checklists";

const oil: AskedQuestion = { id: "new", field_type: "checkbox", label: "Oil level OK", config: null, fail_when: "unchecked", fail_threshold: null };
const score: AskedQuestion = { id: "s", field_type: "rating", label: "Overall condition", config: { max: 5 }, fail_when: "below", fail_threshold: 2 };
const none = { template: "Daily check", problems: [] };

test("an answer from before the checklist was changed is judged by the same question today", () => {
  const before = { template_field_id: null, field_type: "checkbox", label: " oil level ok ", value_text: "false" };
  assert.equal(questionOf(before, [score, oil])?.id, "new");
  assert.equal(savedAnswerWrong(before, [oil], none), true);
  assert.equal(savedAnswerWrong({ ...before, value_text: "true" }, [oil], none), false);
  // The same words asked in another way are another question.
  assert.equal(questionOf({ ...before, field_type: "text" }, [oil]), null);
});

test("a question that was reworded is still its own", () => {
  assert.equal(questionOf({ template_field_id: "new", field_type: "checkbox", label: "Oil?" }, [oil])?.id, "new");
});

test("an answer that reported a problem stays wrong, whatever the checklist says since", () => {
  const no = { template_field_id: null, field_type: "checkbox", label: "Lights work", value_text: "false" };
  assert.equal(savedAnswerWrong(no, [], none), false);
  assert.equal(savedAnswerWrong(no, [], { template: "Daily check", problems: ["Daily check, Lights work: left one"] }), true);
  assert.equal(savedAnswerWrong(no, [], { template: "Daily check", problems: ["Daily check, Lights work"] }), true);
  assert.equal(savedAnswerWrong(no, [], { template: "Daily check", problems: ["Daily check, Lights work inside", null] }), false);
});

test("a score says out of how many, and no answer says so", () => {
  assert.equal(formatChecklistValue("rating", "2", "en", score), "2 of 5");
  assert.equal(formatChecklistValue("rating", "2", "en"), "2");
  assert.equal(formatChecklistValue("number", null, "en"), "Not filled in");
  assert.equal(formatChecklistValue("checkbox", "", "af"), "Nie ingevul nie");
});

const answer = (over: Partial<OpenAnswer>): OpenAnswer =>
  ({ id: "a", template_field_id: null, field_type: "checkbox", label: "Oil level OK", value_text: null, notes: null, attachment_id: null, ...over });

test("an unfinished checklist is carried on with what it says, put to today's questions", () => {
  const litres: AskedQuestion = { id: "l", field_type: "number", label: "Fuel level", config: null, fail_when: null, fail_threshold: null };
  const said = [
    answer({ id: "1", value_text: "false", notes: "a litre short" }),
    answer({ id: "2", field_type: "number", label: "Fuel level", template_field_id: "l", value_text: "45.5" }),
    answer({ id: "3", field_type: "photo", label: "Damage", template_field_id: "s", attachment_id: "file" }),
    // A question that was taken out of the checklist since: there is nowhere to put its answer.
    answer({ id: "4", field_type: "text", label: "Anything else", value_text: "no" }),
  ];
  const open = openAnswers(said, [oil, litres, { ...score, field_type: "photo", label: "Damage" }]);
  assert.deepEqual(open.answers, { new: "false", l: "45,5" });
  assert.deepEqual(open.notes, { new: "a litre short" });
  assert.deepEqual(open.photos, { s: "file" });
  // The checklist itself was removed: every answer is its own question, so nothing is lost.
  assert.deepEqual(Object.keys(openAnswers(said, null).answers), ["1", "2", "4"]);
});

test("the form opens on the checklist this person used last", () => {
  const last = [
    { template_id: "gone", performed_by: "me" }, { template_id: "weekly", performed_by: "you" }, { template_id: "daily", performed_by: "me" },
  ];
  const ids = ["before", "daily", "weekly"];
  assert.equal(firstChecklist(ids, { asked: "weekly", last, userId: "me" }), "weekly");
  assert.equal(firstChecklist(ids, { asked: "not-one-of-them", last, userId: "me" }), "daily");
  assert.equal(firstChecklist(ids, { last, userId: "somebody-new" }), "weekly");
  assert.equal(firstChecklist(ids, { last: [], userId: "me" }), "before");
  assert.equal(firstChecklist([], { last, userId: "me" }), undefined);
});
