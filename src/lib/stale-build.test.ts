import { test } from "node:test";
import assert from "node:assert/strict";
import { claimStaleReload, isStaleBuildError, STALE_RELOAD_KEY, STALE_RELOAD_WINDOW_MS } from "./stale-build";

test("a file the older build had is recognised, in each browser's words", () => {
  // The exact message Sentry recorded on 8 Dec 2026 (FLEET-WISE-G).
  assert.equal(isStaleBuildError(new Error("Loading chunk 458 failed. (error: https://app.fleet-wise.co.za/_next/static/chunks/458-eee15c477fedeecc.js)")), true);
  assert.equal(isStaleBuildError({ name: "ChunkLoadError", message: "anything" }), true);
  assert.equal(isStaleBuildError(new Error("Loading CSS chunk 12 failed.")), true);
  assert.equal(isStaleBuildError(new TypeError("Failed to fetch dynamically imported module: https://x/a.js")), true);
  assert.equal(isStaleBuildError(new TypeError("error loading dynamically imported module")), true);
  assert.equal(isStaleBuildError(new TypeError("Importing a module script failed.")), true);
});

test("other failures are not mistaken for a stale build", () => {
  assert.equal(isStaleBuildError(new Error("Failed to fetch")), false);
  assert.equal(isStaleBuildError(new Error("An error occurred in the Server Components render.")), false);
  assert.equal(isStaleBuildError(null), false);
  assert.equal(isStaleBuildError("Loading chunk 1 failed"), false);
  assert.equal(isStaleBuildError({ message: 42 }), false);
});

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

test("it reloads once, and not again while that reload is recent", () => {
  const store = memoryStore();
  assert.equal(claimStaleReload(store, 1_000_000), true);
  assert.equal(store.getItem(STALE_RELOAD_KEY), "1000000");
  // The reload did not cure it: show the button instead of looping.
  assert.equal(claimStaleReload(store, 1_000_000 + 5_000), false);
  assert.equal(claimStaleReload(store, 1_000_000 + STALE_RELOAD_WINDOW_MS - 1), false);
  // A later release, a while on: reloading by itself is right again.
  assert.equal(claimStaleReload(store, 1_000_000 + STALE_RELOAD_WINDOW_MS), true);
});

test("no storage, or storage that throws or does not keep the mark, means no automatic reload", () => {
  assert.equal(claimStaleReload(null, 1), false);
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  assert.equal(claimStaleReload(throwing, 1), false);
  const forgetful = { getItem: () => null, setItem: () => {} };
  assert.equal(claimStaleReload(forgetful, 1), false);
  // A garbage mark is not a recent reload.
  assert.equal(claimStaleReload(memoryStore({ [STALE_RELOAD_KEY]: "nonsense" }), 1), true);
});
