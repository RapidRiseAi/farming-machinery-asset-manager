import assert from "node:assert/strict";
import { test } from "node:test";

import { ANSWER_PAGES, GUIDE_TOPICS, answerLines, answerPages, askedPlan, guideTopics, helpReader, type HelpHas, type HelpReader } from "@/lib/help-answers";
import { t, type Lang } from "@/lib/i18n";

const ALL: HelpHas = { dashboard: true, fuel: true, routes: true, chat: true };
const NONE: HelpHas = { dashboard: false, fuel: false, routes: false, chat: false };
const READERS: HelpReader[] = ["driver", "mechanic", "contractor", "manager", "owner"];
const LANGS: Lang[] = ["en", "af"];

test("the money topics are the owner's alone", () => {
  for (const reader of READERS) {
    const money = guideTopics(reader, ALL).filter((topic) => ["spaces", "payments", "spending"].includes(topic));
    assert.equal(money.length, reader === "owner" ? 3 : 0, reader);
  }
});

test("what a business has not got is not explained", () => {
  for (const reader of READERS) {
    assert.ok(!guideTopics(reader, NONE).some((topic) => topic === "routes" || topic === "chat"), reader);
    assert.ok(!answerPages(reader, NONE).some((page) => page === "fuel" || page === "dashboard"), reader);
    assert.ok(guideTopics(reader, NONE).length > 0, `${reader} still finds how phones work`);
    assert.ok(answerPages(reader, NONE).length >= 3, `${reader} still finds answers`);
  }
});

test("each role reads its own answers", () => {
  assert.equal(helpReader("owner", false), "owner");
  assert.equal(helpReader("rr_admin", false), "owner");
  assert.equal(helpReader("mechanic", false), "mechanic");
  assert.equal(helpReader("operator", false), "driver");
  assert.equal(helpReader(null, false), "driver");
  assert.equal(helpReader(null, true), "contractor");
});

test("every answer is written in both languages, as a sentence and its points", () => {
  for (const lang of LANGS) {
    for (const page of Object.keys(ANSWER_PAGES)) {
      for (const part of ["Title", "What", "Does"]) assert.ok(!t(`pageInfo.${page}${part}`, lang).startsWith("pageInfo."), `${page}${part} ${lang}`);
    }
    for (const topic of GUIDE_TOPICS) {
      assert.ok(!t(`help.guide.${topic}Title`, lang).startsWith("help."), `${topic} ${lang}`);
      const { what, does } = answerLines(t(`help.guide.${topic}Body`, lang));
      assert.ok(what && does.length >= 3, `${topic} ${lang}: ${does.length}`);
    }
  }
  for (const topic of GUIDE_TOPICS) {
    assert.equal(answerLines(t(`help.guide.${topic}Body`, "en")).does.length, answerLines(t(`help.guide.${topic}Body`, "af")).does.length, topic);
  }
});

test("only a plan we sell opens the question filled in", () => {
  assert.deepEqual(askedPlan({ ask: "plan", plan: "complete", billing_period: "annual" }), { plan: "complete", period: "annual" });
  assert.deepEqual(askedPlan({ ask: "plan", plan: "done_for_you" }), { plan: "done_for_you", period: "monthly" });
  assert.equal(askedPlan({ ask: "plan", plan: "toString" }), null);
  assert.equal(askedPlan({ plan: "complete" }), null);
});
