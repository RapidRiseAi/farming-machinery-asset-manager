import assert from "node:assert/strict";
import { test } from "node:test";
import { bodyOf, currentActionId, keepBody, needsSignal, replayOutcome } from "./forms";
import { stableActionNames, stableName } from "./action-names";

test("a build's action is named by its file and export, wherever the build ran", () => {
  assert.equal(stableName("../C:\\projects\\.fw-lane-a\\src\\app\\(app)\\jobcards\\[id]\\actions.ts", "addLine"), "src/app/(app)/jobcards/[id]/actions.ts#addLine");
  assert.equal(stableName("/vercel/path0/src/app/(app)/fuel/actions.ts", "recordDraw"), "src/app/(app)/fuel/actions.ts#recordDraw");
  assert.deepEqual(stableActionNames({ node: { abc: { filename: "/x/src/a.ts", exportedName: "go" }, def: { filename: "/x/b.ts" } } }), { abc: "src/a.ts#go" });
});

test("a kept save keeps its body as it was: the form's fields and files, or its text", () => {
  const fd = new FormData();
  fd.append("0", '["$K1"]');
  fd.append("1_qty", "2");
  fd.append("1_photo", new File([new Blob(["x"])], "a.jpg"));
  const kept = keepBody(fd)!;
  assert.deepEqual(kept.entries!.slice(0, 2), [["0", '["$K1"]'], ["1_qty", "2"]]);
  assert.equal(kept.entries![2][2], "a.jpg");
  const again = bodyOf({ form_entries: kept.entries }) as FormData;
  assert.deepEqual([...again.keys()], ["0", "1_qty", "1_photo"]);
  assert.deepEqual(keepBody('["$K1"]'), { text: '["$K1"]' });
  assert.equal(bodyOf({ form_text: "[1]" }), "[1]");
  assert.equal(keepBody(new Blob(["x"])), null);
});

test("after a release the kept save is sent under the new id of the same action", () => {
  const names = { build: "b2", actions: { new9: "src/app/(app)/fuel/actions.ts#recordDraw" } };
  assert.equal(currentActionId({ form_action: "src/app/(app)/fuel/actions.ts#recordDraw", form_action_id: "old1" }, names), "new9");
  assert.equal(currentActionId({ form_action: null, form_action_id: "new9" }, names), "new9");
  // Unknown by name, or no names at all (Vercel): the id it had is tried; the server says if it is gone.
  assert.equal(currentActionId({ form_action: "src/gone.ts#x", form_action_id: "old1" }, names), "old1");
  assert.equal(currentActionId({ form_action: null, form_action_id: "old1" }, null), "old1");
  assert.deepEqual(replayOutcome({ status: 404, redirect: null, text: "Server action not found.", notFound: true }), { state: "refused", code: "form_changed" });
});

test("the server's answer: a refusal is kept for review, a blip is tried again, a save is done", () => {
  assert.deepEqual(replayOutcome({ status: 303, redirect: "/documents/1?error=still-saving;push", text: "" }), { state: "transient" });
  assert.deepEqual(replayOutcome({ status: 303, redirect: "/documents/1?error=already-sent;push", text: "" }), { state: "applied" });
  assert.deepEqual(replayOutcome({ status: 200, redirect: "/jobcards/1?saved=1;push", text: "" }), { state: "applied" });
  assert.deepEqual(replayOutcome({ status: 200, redirect: "/jobcards/1?error=line-locked;push", text: "" }), { state: "refused", code: "line-locked" });
  assert.deepEqual(replayOutcome({ status: 503, redirect: null, text: "" }), { state: "transient" });
  assert.deepEqual(replayOutcome({ status: 200, redirect: "/login?next=/x;replace", text: "" }), { state: "transient" });
  assert.deepEqual(replayOutcome({ status: 500, redirect: null, text: "" }), { state: "refused", code: "form_failed" });
  assert.deepEqual(replayOutcome({ status: 200, redirect: null, text: '0:{"a":{"error":"Template name is required."},"f":""}\n' }), { state: "refused", code: "Template name is required." });
  assert.deepEqual(replayOutcome({ status: 200, redirect: null, text: '0:{"a":"$undefined","f":""}\n' }), { state: "applied" });
});

test("signing out, paying and Rapid Rise's desks need signal now", () => {
  assert.equal(needsSignal("src/app/(app)/actions.ts#signOut"), true);
  assert.equal(needsSignal("src/app/(app)/billing/actions.ts#startCheckout"), true);
  assert.equal(needsSignal("src/app/(app)/admin/farms/actions.ts#x"), true);
  assert.equal(needsSignal("src/app/(app)/fuel/actions.ts#recordDraw"), false);
});
