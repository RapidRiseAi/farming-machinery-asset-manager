import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { fcmBody, getFcmConfig, resetFcmTokenCache, sendFcm, serviceAccountJwt } from "./fcm";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
// Assembled, never a credential-shaped literal in the source (CLAUDE.md).
const ACCOUNT = { type: "service" + "_account", project_id: "fleetwise-test", client_email: "push@fleetwise-test.iam.gserviceaccount.com", private_key: PEM };
const CONFIG = { projectId: "fleetwise-test", clientEmail: ACCOUNT.client_email, privateKey: PEM };

test("the Firebase key is read raw or base64, and anything else is no key", () => {
  const raw = JSON.stringify(ACCOUNT);
  assert.deepEqual(getFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: raw }), CONFIG);
  assert.deepEqual(getFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: Buffer.from(raw).toString("base64") }), CONFIG);
  assert.equal(getFcmConfig({}), null);
  assert.equal(getFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: "  " }), null);
  assert.equal(getFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: "[SENSITIVE]" }), null);
  assert.equal(getFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ ...ACCOUNT, private_key: "nope" }) }), null);
  assert.equal(getFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ ...ACCOUNT, project_id: "Bad Project!" }) }), null);
});

test("the token request is signed by the service account for Firebase messaging only", () => {
  const jwt = serviceAccountJwt(CONFIG, 1_000_000);
  const [head, claims, signature] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(head, "base64url").toString()), { alg: "RS256", typ: "JWT" });
  const body = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.equal(body.iss, ACCOUNT.client_email);
  assert.equal(body.scope, "https://www.googleapis.com/auth/firebase.messaging");
  assert.equal(body.aud, "https://oauth2.googleapis.com/token");
  assert.equal(body.exp - body.iat, 3600);
  assert.ok(verify("RSA-SHA256", Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, "base64url")));
});

test("the message shows on the alerts channel with the app's icon and opens the page it is about", () => {
  const body = fcmBody("tok", { title: "Service", body: "Due", url: "/machines", tag: "n1" });
  assert.deepEqual(body.message.notification, { title: "Service", body: "Due" });
  assert.deepEqual(body.message.data, { url: "/machines", tag: "n1" });
  assert.equal(body.message.android.notification.channel_id, "alerts");
  assert.equal(body.message.android.notification.icon, "ic_stat_fleetwise");
  assert.equal(body.message.android.notification.tag, "n1");
});

function fakeFetch(answers: Record<string, () => Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const key = String(url).includes("oauth2") ? "token" : "send";
    return answers[key]();
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}
const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

test("a send asks Google for an access token once and reuses it", async () => {
  resetFcmTokenCache();
  const f = fakeFetch({ token: () => json(200, { access_token: "ya29.test", expires_in: 3599 }), send: () => json(200, { name: "x" }) });
  try {
    const msg = { title: "T", body: "B", url: "/faults", tag: "n" };
    assert.equal((await sendFcm("tok-1", msg, CONFIG, () => 0)).statusCode, 200);
    assert.equal((await sendFcm("tok-2", msg, CONFIG, () => 60_000)).statusCode, 200);
    assert.equal(f.calls.filter((c) => c.url.includes("oauth2")).length, 1);
    const send = f.calls.find((c) => c.url.includes("messages:send"))!;
    assert.equal(send.url, "https://fcm.googleapis.com/v1/projects/fleetwise-test/messages:send");
    assert.equal((send.init.headers as Record<string, string>).Authorization, "Bearer ya29.test");
    assert.equal(JSON.parse(String(send.init.body)).message.token, "tok-1");
  } finally {
    f.restore();
  }
});

for (const [status, body, expected] of [
  [404, { error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }, 410],
  [400, { error: { status: "INVALID_ARGUMENT", details: [{ errorCode: "INVALID_ARGUMENT" }] } }, 410],
  [500, { error: { status: "INTERNAL" } }, 500],
  [429, { error: { status: "RESOURCE_EXHAUSTED", details: [{ errorCode: "QUOTA_EXCEEDED" }] } }, 429],
] as const) {
  test(`Firebase ${status} answers ${expected}`, async () => {
    resetFcmTokenCache();
    const f = fakeFetch({ token: () => json(200, { access_token: "ya29.test", expires_in: 3599 }), send: () => json(status, body) });
    try {
      assert.equal((await sendFcm("tok", { title: "T", body: "B", url: "/", tag: "n" }, CONFIG, () => 0)).statusCode, expected);
    } finally {
      f.restore();
    }
  });
}

test("a refused access token is an error the delivery pass retries", async () => {
  resetFcmTokenCache();
  const f = fakeFetch({ token: () => json(400, { error: "invalid_grant" }), send: () => json(200, {}) });
  try {
    await assert.rejects(sendFcm("tok", { title: "T", body: "B", url: "/", tag: "n" }, CONFIG, () => 0), /fcm-token-400/);
  } finally {
    f.restore();
  }
});
