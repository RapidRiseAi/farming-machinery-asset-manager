import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, generateKeyPairSync, verify } from "node:crypto";
import { validSignature, parseWebhook, hashLinkToken, phoneNumber, replyWindowOpen, validWorkerAuthorization, linkMessageToken } from "./protocol";
import { delegatedToken } from "./identity";
import { clarificationAnswer, confirmationAction, isMoreRequest, nextListPage, renderWhatsAppResponse } from "./conversation";
import type { AssistantTurnResponse } from "@/lib/assistant/types";

test("worker authorization rejects missing credentials and accepts either configured bearer", () => {
  for (const header of [null, "", "Bearer ", "Bearer undefined", "Bearer wrong", "Basic dedicated"]) {
    assert.equal(validWorkerAuthorization(header, ["dedicated", "existing"]), false);
    assert.equal(validWorkerAuthorization(header, [undefined, ""]), false);
  }
  assert.equal(validWorkerAuthorization("Bearer dedicated", ["dedicated", "existing"]), true);
  assert.equal(validWorkerAuthorization("Bearer existing", [undefined, "existing"]), true);
  assert.equal(validWorkerAuthorization("Bearer dedicated ", ["dedicated"]), false);
});

test("webhook authentication covers the exact bytes and rejects forged or absent signatures", () => {
  const secret = "test-only-signature-secret";
  const raw = '{"message":"hello"}';
  const header = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  assert.equal(validSignature(raw, header, secret), true);
  assert.equal(validSignature(raw + " ", header, secret), false);
  assert.equal(validSignature(raw, header, "other"), false);
  for (const bad of [null, "", "sha256=0", "sha1=" + "a".repeat(64)]) assert.equal(validSignature(raw, bad, secret), false);
});

test("only the configured business and receiving number route messages", () => {
  const value = { metadata: { phone_number_id: "111" }, messages: [{ id: "wamid.1", from: "27820000001", timestamp: "1790000000", type: "text", text: { body: "Hi" } }] };
  const envelope = { object: "whatsapp_business_account", entry: [{ id: "222", changes: [{ field: "messages", value }] }] };
  assert.equal(parseWebhook(envelope, "222", "111")?.length, 1);
  assert.deepEqual(parseWebhook(envelope, "333", "111"), []);
  assert.deepEqual(parseWebhook(envelope, "222", "999"), []);
  assert.equal(parseWebhook({ ...envelope, object: "other" }, "222", "111"), null);
});

test("equivalent South African phone formats match the provider's canonical sender", () => {
  for (const value of ["+27 (82) 000-0001", "0820000001", "082 000 0001", "27820000001",
    "0027 82 000 0001", "+27 (0)82 000 0001", "  +27\u00a082.000.0001  "]) {
    assert.equal(phoneNumber(value), "27820000001", value);
  }
  assert.equal(phoneNumber("+44 7700 900123"), "447700900123");
  for (const value of ["someone@example.test", "082000000", "08200000012", "+2782abc0000001",
    "++27820000001", "27820000001 ext 1", "+27 000 000 000", "", "00027820000001"]) {
    assert.equal(phoneNumber(value), null, value);
  }
});

test("link messages tolerate whitespace but never extract a code from other text", () => {
  const token = "a1".repeat(32);
  assert.equal(linkMessageToken(`  link\n${token.toUpperCase()}  `), token);
  for (const value of [undefined, `please LINK ${token}`, `LINK ${token} extra`, `LINK ${token.slice(1)}`]) {
    assert.equal(linkMessageToken(value), null);
  }
});

test("token hashes reveal no bearer", () => {
  const hash = hashLinkToken("example-secret");
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(hash, hashLinkToken("another-secret"));
});

test("free-form reply window expires at 24 hours and rejects invalid/future timestamps", () => {
  const now = Date.now();
  assert.equal(replyWindowOpen(new Date(now - 23 * 3600000).toISOString(), now), true);
  assert.equal(replyWindowOpen(new Date(now - 24 * 3600000).toISOString(), now), false);
  assert.equal(replyWindowOpen(new Date(now + 3600000).toISOString(), now), false);
  assert.equal(replyWindowOpen("bad", now), false);
});

test("delegation signs a one-minute authenticated user token, never service-role", () => {
  const previous = { jwk: process.env.WHATSAPP_AUTH_PRIVATE_JWK, url: process.env.NEXT_PUBLIC_SUPABASE_URL, anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
  try {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    process.env.WHATSAPP_AUTH_PRIVATE_JWK = JSON.stringify({ ...privateKey.export({ format: "jwk" }), kid: "wa-test-key" });
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-public-key";
    const token = delegatedToken({ id: "link", user_id: "user", farm_id: "farm" }, 1000000);
    const [header, payload, signature] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    assert.equal(claims.sub, "user"); assert.equal(claims.role, "authenticated");
    assert.equal(claims.fw_link_id, "link"); assert.equal(claims.fw_farm_id, "farm");
    assert.equal(claims.exp - claims.iat, 60);
    assert.equal(verify("sha256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), true);
  } finally {
    for (const [key, value] of Object.entries({ WHATSAPP_AUTH_PRIVATE_JWK: previous.jwk, NEXT_PUBLIC_SUPABASE_URL: previous.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: previous.anon })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("confirmation is bound to the latest unexpired proposal, not a casual yes", () => {
  const pending: AssistantTurnResponse = { kind: "confirm", conversationId: "c", proposal: {
    proposalId: "12345678-1111-4111-8111-111111111111", title: "Log reading", intent: "log_reading",
    machineName: "Tractor", facts: [{ label: "Reading", value: "1200 h" }], expiresAt: new Date(Date.now() + 60000).toISOString(),
  } };
  assert.equal(confirmationAction("yes", pending), null);
  assert.equal(confirmationAction("CONFIRM 87654321", pending), null);
  assert.equal(confirmationAction("confirm 12345678", pending), "confirm");
  assert.equal(confirmationAction("REJECT 12345678", pending), "reject");
  assert.match(renderWhatsAppResponse(pending, "https://fleetwise.example"), /Reading: 1200 h/);
  pending.proposal.expiresAt = new Date(0).toISOString();
  assert.equal(confirmationAction("CONFIRM 12345678", pending), null);
});

test("clarification numbers select only server-provided options", () => {
  const pending: AssistantTurnResponse = { kind: "clarify", conversationId: "conversation", question: "Which tractor?", fields: [
    { name: "machineId", type: "select", label: "Machine", options: [{ value: "allowed", label: "Tractor A" }] },
  ] };
  assert.deepEqual(clarificationAnswer("1", pending), { interactionId: "conversation", machineId: "allowed" });
  assert.deepEqual(clarificationAnswer("other-machine-id", pending), { interactionId: "conversation", machineQuery: "other-machine-id" });
});

test("a question is said once, not again as its field's label (16 Dec 2026)", () => {
  const pending: AssistantTurnResponse = { kind: "clarify", conversationId: "c", question: "What is the problem?", fields: [
    { name: "description", type: "text", label: "What is the problem?" },
  ] };
  const text = renderWhatsAppResponse(pending, "https://fleetwise.example");
  assert.equal(text.split("\n").filter((l) => l === "What is the problem?").length, 1, text);
});

test("a long pick goes a page of nine at a time, numbered as the whole list, with MORE wrapping round", () => {
  const options = Array.from({ length: 13 }, (_, i) => ({ value: `m${i + 1}`, label: `Machine ${i + 1}` }));
  const pending: AssistantTurnResponse = { kind: "clarify", conversationId: "c", question: "Which machine?", fields: [
    { name: "machineId", type: "select", label: "Which machine?", options },
  ] };
  const first = renderWhatsAppResponse(pending, "https://x", { page: 0 });
  assert.match(first, /^1\. Machine 1$/m);
  assert.match(first, /^9\. Machine 9$/m);
  assert.doesNotMatch(first, /^10\. /m);
  assert.match(first, /^MORE\. Show 10 to 13$/m);
  const second = renderWhatsAppResponse(pending, "https://x", { page: nextListPage(0, 13) });
  assert.match(second, /^10\. Machine 10$/m);
  assert.match(second, /^13\. Machine 13$/m);
  assert.match(second, /^MORE\. Show 1 to 9 again$/m);
  assert.equal(nextListPage(1, 13), 0, "after the last page comes the first");
  // A number from any page answers from the whole list.
  assert.deepEqual(clarificationAnswer("12", pending), { interactionId: "c", machineId: "m12" });
  assert.equal(isMoreRequest("More"), true);
  assert.equal(isMoreRequest("meer"), true);
  assert.equal(isMoreRequest("more oil on the tractor"), false);
  // Ten or fewer: one list, no MORE row.
  const ten: AssistantTurnResponse = { ...pending, fields: [{ name: "machineId", type: "select", label: "Which machine?", options: options.slice(0, 10) }] };
  assert.doesNotMatch(renderWhatsAppResponse(ten, "https://x"), /MORE/);
});

test("a saved proposal names the machine once", () => {
  const pending: AssistantTurnResponse = { kind: "confirm", proposal: {
    proposalId: "946d1372-0000-4000-8000-000000000000", title: "Report this fault?", machineName: "Hilux GD-6",
    facts: [{ label: "Machine", value: "Hilux GD-6" }, { label: "Problem", value: "The car broke down" }],
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  } } as AssistantTurnResponse;
  const text = renderWhatsAppResponse(pending, "https://x");
  assert.equal((text.match(/Hilux GD-6/g) ?? []).length, 1, text);
});
