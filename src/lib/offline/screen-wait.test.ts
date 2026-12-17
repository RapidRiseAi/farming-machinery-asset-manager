import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fetchScreen, isRouterRequest, ScreenWaitError, SCREEN_WAIT_MS } from "./screen-wait";
import { isKeptCopy, KEPT_MARK, mayReloadKeptCopy } from "./kept-copy";
import { isConnectionFailure } from "../single-flight";

// A fetch that never answers (weak signal), until its signal is aborted.
const silent: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new DOMException("aborted", "AbortError")));
  });

test("a screen with no answer in time fails like a lost connection, and the worker is told", async () => {
  let told = 0;
  const started = Date.now();
  await assert.rejects(fetchScreen(silent, "/jobcards?_rsc=1", { headers: { RSC: "1" } }, { waitMs: 30, onSlow: () => void told++ }), (failure: unknown) => {
    assert.ok(failure instanceof ScreenWaitError);
    // Next.js falls back to a full page load on any failure; the error screen and the reporter
    // must read it as the connection, not as a fault.
    assert.equal(isConnectionFailure(failure), true);
    return true;
  });
  assert.equal(told, 1);
  assert.ok(Date.now() - started < 2_000);
});

test("a screen that starts answering in time is handed over untouched, and nothing is told", async () => {
  let told = 0;
  const answer = new Response("0:{}", { headers: { "content-type": "text/x-component" } });
  const res = await fetchScreen(async () => answer, "/jobcards?_rsc=1", undefined, { waitMs: 30, onSlow: () => void told++ });
  assert.equal(res, answer);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(told, 0, "the limit is cleared once the answer has started");
});

test("the router's own cancel still cancels, and is not taken for weak signal", async () => {
  let told = 0;
  const router = new AbortController();
  const pending = fetchScreen(silent, "/jobcards?_rsc=1", { signal: router.signal }, { waitMs: 5_000, onSlow: () => void told++ });
  router.abort(new DOMException("page hidden", "AbortError"));
  await assert.rejects(pending, (failure: unknown) => !(failure instanceof ScreenWaitError));
  assert.equal(told, 0);
});

test("a fetch-ahead is limited as well as a screen: a tap waits on one still under way", () => {
  assert.equal(isRouterRequest(new Headers({ RSC: "1" })), true);
  assert.equal(isRouterRequest(new Headers({ RSC: "1", "Next-Router-Prefetch": "1" })), true);
  assert.equal(isRouterRequest(new Headers({ accept: "text/html" })), false);
  const wrapper = readFileSync(join(process.cwd(), "src", "lib", "offline", "forms.ts"), "utf8");
  assert.ok(/isRouterRequest\(routerHeaders\)\) return original/.test(wrapper), "the page's fetch limits every router request");
});

test("the limit is generous next to what the live site takes, and the worker's is longer", () => {
  // Measured 17 Dec 2026: 0.5 to 1.1 s to the first byte of a screen, 1 to 3 s for a whole page.
  assert.ok(SCREEN_WAIT_MS >= 5_000);
  const worker = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");
  const navWait = Number(worker.match(/const NAV_WAIT_MS = (\d+);/)?.[1]);
  assert.ok(navWait >= SCREEN_WAIT_MS, "a full page load gets at least as long as a screen");
  assert.ok(worker.includes(`const KEPT_MARK = "<!--${KEPT_MARK}-->";`), "the worker's mark is the one the page looks for");
});

// A stand-in for the bits of a Document these read.
function fakeDoc({ kept = false, dialog = false, typing = false } = {}) {
  return {
    childNodes: [{ nodeType: 10 }, ...(kept ? [{ nodeType: 8, data: KEPT_MARK }] : [{ nodeType: 8, data: "other" }]), { nodeType: 1 }],
    querySelector: (selector: string) => (selector === "[role=dialog]" && dialog ? {} : null),
    activeElement: typing ? { tagName: "INPUT" } : { tagName: "BODY" },
  } as unknown as Document;
}

function memoryStore() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}

test("a kept copy is known by the worker's mark", () => {
  assert.equal(isKeptCopy(fakeDoc({ kept: true })), true);
  assert.equal(isKeptCopy(fakeDoc()), false);
});

test("a kept copy reloads by itself once a minute at most, and never over what is being filled in", () => {
  const store = memoryStore();
  assert.equal(mayReloadKeptCopy(fakeDoc({ kept: true, dialog: true }), store, 1_000_000), false);
  assert.equal(mayReloadKeptCopy(fakeDoc({ kept: true, typing: true }), store, 1_000_000), false);
  assert.equal(mayReloadKeptCopy(fakeDoc({ kept: true }), store, 1_000_000), true);
  assert.equal(mayReloadKeptCopy(fakeDoc({ kept: true }), store, 1_030_000), false, "a slow server cannot set off a loop");
  assert.equal(mayReloadKeptCopy(fakeDoc({ kept: true }), store, 1_061_000), true);
});
