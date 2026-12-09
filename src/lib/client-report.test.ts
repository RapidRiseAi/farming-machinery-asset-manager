import { test } from "node:test";
import assert from "node:assert/strict";
import { reportClientError } from "./client-report";

function capture() {
  const sent: unknown[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(String(init?.body ?? "null")));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return { sent, restore: () => { globalThis.fetch = original; } };
}

test("a save's redirect is navigation, and is never reported (Sentry FLEET-WISE-N)", () => {
  const { sent, restore } = capture();
  try {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/machines/a/checklists/b;303;" });
    reportClientError(redirect, "checklists:save");
    const notFound = Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    reportClientError(notFound, "app");
    assert.equal(sent.length, 0);
  } finally {
    restore();
  }
});

test("a real failure is still reported, with its digest", () => {
  const { sent, restore } = capture();
  try {
    reportClientError(Object.assign(new Error("boom"), { digest: "12345" }), "app");
    assert.equal(sent.length, 1);
    assert.deepEqual((sent[0] as { message: string; digest: string; where: string }).message, "boom");
    assert.equal((sent[0] as { digest: string }).digest, "12345");
    assert.equal((sent[0] as { where: string }).where, "app");
  } finally {
    restore();
  }
});
