import assert from "node:assert/strict";
import { test } from "node:test";
import { canReachServer, forgetReach, PING_PATH } from "./reach";
import { storedActorId } from "./capture";

// 7 Dec 2026: a reading logged with no signal in the Android app was sent (the WebView always
// reports online), failed, and was never kept. The decision now rests on an answer from the server.

const answer = (status: number) => (async () => new Response(null, { status })) as typeof fetch;
// A connection that carries nothing: no answer until the request is given up on, as fetch does.
const silent = ((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
})) as typeof fetch;
const refused = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;

test("reachable only when the ping comes back", async () => {
  forgetReach();
  assert.equal(await canReachServer({ fetchImpl: answer(204) }), true);
  forgetReach();
  assert.equal(await canReachServer({ fetchImpl: refused }), false, "no network: keep it on the phone");
  forgetReach();
  assert.equal(await canReachServer({ fetchImpl: answer(503) }), false, "a failing server would fail the capture too");
  forgetReach();
  assert.equal(await canReachServer({ fetchImpl: silent, timeoutMs: 30 }), false, "a connection that carries nothing times out");
});

test("asks the ping path, uncached, and trusts a fresh answer for a few seconds", async () => {
  forgetReach();
  const asked: string[] = [];
  const spy = (async (input: RequestInfo | URL, init?: RequestInit) => {
    asked.push(String(input));
    assert.equal(init?.cache, "no-store");
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  let clock = 1_000_000;
  const now = () => clock;
  assert.equal(await canReachServer({ fetchImpl: spy, now }), true);
  assert.ok(asked[0].startsWith(PING_PATH + "?"), asked[0]);
  clock += 3_000;
  assert.equal(await canReachServer({ fetchImpl: refused, now }), true, "two captures in a row ask once");
  clock += 10_000;
  assert.equal(await canReachServer({ fetchImpl: refused, now }), false, "an old answer is asked again");
  forgetReach();
});

const session = (id: string) => "base64-" + Buffer.from(JSON.stringify({ access_token: "x", expires_at: 1, user: { id } })).toString("base64url");

test("the capture's owner is read from the stored session, even an expired one", () => {
  const id = "89f635bc-ebac-403c-8e88-eb65fac05195";
  assert.equal(storedActorId(`theme=dark; sb-abcref-auth-token=${encodeURIComponent(session(id))}`), id);
  const whole = session(id);
  const chunked = `sb-abcref-auth-token.0=${whole.slice(0, 20)}; other=1; sb-abcref-auth-token.1=${whole.slice(20)}`;
  assert.equal(storedActorId(chunked), id, "a session split across cookies");
  assert.equal(storedActorId("theme=dark"), undefined);
  assert.equal(storedActorId("sb-abcref-auth-token=garbage"), undefined);
});
