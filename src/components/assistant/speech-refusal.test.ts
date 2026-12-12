/**
 * A refused voice request says WHY (12 Dec 2026): a business with no monthly limit chosen was
 * told it had "reached its monthly limit", and its owner looked for a limit to raise.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { refusedVoiceError } from "./speech-client";

const refusal = (body: Record<string, unknown>, status = 402) => Response.json(body, { status });

test("no limit chosen yet is its own message, not a limit reached", async () => {
  const error = await refusedVoiceError(refusal({ error: "ai_limit_reached", scope: "farm", budget: "unset" }));
  assert.equal(error.code, "limit_unset");
});

test("the business's limit and a person's own limit keep their messages", async () => {
  assert.equal((await refusedVoiceError(refusal({ error: "ai_limit_reached", scope: "farm" }))).code, "limit_reached");
  assert.equal((await refusedVoiceError(refusal({ error: "ai_limit_reached", scope: "member" }))).code, "personal_limit_reached");
});

test("voice switched off for the business", async () => {
  assert.equal((await refusedVoiceError(refusal({ error: "voice_off" }, 403))).code, "voice_off");
});
