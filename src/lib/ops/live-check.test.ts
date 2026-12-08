import assert from "node:assert/strict";
import test from "node:test";
import { runLiveCheck, UPTIME_MONITOR_EMAIL } from "./live-check";
import { bearerToken, secretMatches } from "./secret";

const USER = "a1b2c3d4-0000-4000-8000-00000000a0a1";
const BASE = { url: "https://example.supabase.co/", anonKey: "anon", serviceKey: "service" };

type Reply = { status: number; body?: unknown } | Error;

/** A stand-in for Supabase: each path answers from the table, and every call is recorded. */
function fake(replies: Partial<Record<"link" | "verify" | "api" | "logout", Reply>>) {
  const calls: { path: string; init: RequestInit }[] = [];
  const defaults: Record<string, Reply> = {
    link: { status: 200, body: { properties: { hashed_token: "h1" } } },
    verify: { status: 200, body: { access_token: "fresh", user: { id: USER } } },
    api: { status: 200, body: [{ id: USER }] },
    logout: { status: 204 },
  };
  const pick = (path: string) =>
    path.includes("generate_link") ? "link" : path.includes("/verify") ? "verify" : path.includes("/rest/") ? "api" : "logout";
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace("https://example.supabase.co", "");
    calls.push({ path, init: init ?? {} });
    const key = pick(path);
    const reply = replies[key as keyof typeof replies] ?? defaults[key];
    if (reply instanceof Error) throw reply;
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  }) as typeof fetch;
  return { calls, doFetch };
}

test("a working sign-in passes, reads the account's own row with the NEW token, and signs out", async () => {
  const { calls, doFetch } = fake({});
  const result = await runLiveCheck({ ...BASE, fetch: doFetch });
  assert.equal(result.ok, true);
  assert.deepEqual(calls.map((c) => c.path), [
    "/auth/v1/admin/generate_link",
    "/auth/v1/verify",
    `/rest/v1/users?select=id&id=eq.${USER}`,
    "/auth/v1/logout?scope=local",
  ]);
  // The link is asked for the fenced monitor account, with the service key; the read uses the
  // session's own token and the anon key, as a person's browser does.
  assert.equal(JSON.parse(String(calls[0].init.body)).email, UPTIME_MONITOR_EMAIL);
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, "Bearer service");
  assert.equal((calls[2].init.headers as Record<string, string>).authorization, "Bearer fresh");
  assert.equal((calls[2].init.headers as Record<string, string>).apikey, "anon");
  assert.ok(result.ok && result.signedOut);
});

test("the 7 Dec outage: the API refuses the fresh token as issued at future, and the check says so", async () => {
  const { calls, doFetch } = fake({ api: { status: 401, body: { code: "PGRST303", message: "JWT issued at future" } } });
  const result = await runLiveCheck({ ...BASE, fetch: doFetch });
  assert.deepEqual({ ...result, ms: 0 }, { ok: false, step: "api", code: "PGRST303", ms: 0 });
  // Signed out even though the read failed: no session is left behind by a failed run.
  assert.equal(calls.at(-1)?.path, "/auth/v1/logout?scope=local");
});

test("each step's failure is named by step and code, never by message", async () => {
  const cases: [Parameters<typeof fake>[0], string, string][] = [
    [{ link: { status: 500, body: { message: "secret detail" } } }, "auth_link", "http_500"],
    [{ link: { status: 200, body: {} } }, "auth_link", "no_token"],
    [{ verify: { status: 403, body: { error_code: "otp_expired", msg: "x" } } }, "auth_verify", "otp_expired"],
    [{ verify: { status: 200, body: { access_token: "t" } } }, "auth_verify", "no_session"],
    [{ api: { status: 503, body: null } }, "api", "http_503"],
    [{ api: { status: 200, body: [] } }, "api", "no_profile"],
    // A body that is not a code (spaces, length) never reaches the answer.
    [{ api: { status: 500, body: { code: "this is not a code but a sentence" } } }, "api", "http_500"],
  ];
  for (const [replies, step, code] of cases) {
    const result = await runLiveCheck({ ...BASE, fetch: fake(replies).doFetch });
    assert.equal(result.ok, false, `${step}/${code}`);
    if (!result.ok) assert.deepEqual([result.step, result.code], [step, code]);
  }
});

test("a request that never answers is a timeout, one that cannot connect is unreachable", async () => {
  const timeout = Object.assign(new Error("t"), { name: "TimeoutError" });
  const r1 = await runLiveCheck({ ...BASE, fetch: fake({ verify: timeout }).doFetch });
  assert.ok(!r1.ok && r1.step === "auth_verify" && r1.code === "timeout");
  const r2 = await runLiveCheck({ ...BASE, fetch: fake({ link: new TypeError("fetch failed") }).doFetch });
  assert.ok(!r2.ok && r2.step === "auth_link" && r2.code === "unreachable");
});

test("a failed sign-out does not fail a check that otherwise passed", async () => {
  const result = await runLiveCheck({ ...BASE, fetch: fake({ logout: new TypeError("fetch failed") }).doFetch });
  assert.ok(result.ok && result.signedOut === false);
});

test("a secret must match exactly, and an unset one matches nothing", () => {
  assert.equal(secretMatches("k-123", "k-123"), true);
  assert.equal(secretMatches("k-123", " k-123 "), true);
  assert.equal(secretMatches("k-12", "k-123"), false);
  assert.equal(secretMatches("", "k-123"), false);
  assert.equal(secretMatches("   ", "k-123"), false);
  assert.equal(secretMatches(null, "k-123"), false);
  assert.equal(secretMatches("anything", undefined), false);
  assert.equal(secretMatches("anything", "   "), false);
});

test("a bearer header gives its token, anything else gives nothing", () => {
  assert.equal(bearerToken("Bearer abc"), "abc");
  assert.equal(bearerToken("bearer abc "), "abc");
  assert.equal(bearerToken("Basic abc"), null);
  assert.equal(bearerToken("Bearer"), null);
  assert.equal(bearerToken(null), null);
});
