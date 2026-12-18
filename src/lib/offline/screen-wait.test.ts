import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fetchSave, fetchScreen, isRouterRequest, SaveWaitError, ScreenWaitError, SCREEN_WAIT_MS } from "./screen-wait";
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

test("a save with no answer gives up only once FLEETWISE cannot be reached, and fails like a lost connection", async () => {
  let asked = 0;
  await assert.rejects(
    fetchSave(silent, "/machines/x", { method: "POST" }, { checkMs: 20, reachable: async () => (asked++, false) }),
    (failure: unknown) => {
      assert.ok(failure instanceof SaveWaitError);
      // forms.ts keeps a save on the phone only for a TypeError, and the reporters read it as the connection.
      assert.ok(failure instanceof TypeError);
      assert.equal(isConnectionFailure(failure), true);
      return true;
    },
  );
  assert.equal(asked, 1);
});

test("a slow save is left to finish while FLEETWISE can be reached (a photo going up, a document being read)", async () => {
  let asked = 0;
  let answer!: (res: Response) => void;
  const slow: typeof fetch = () => new Promise((resolve) => (answer = resolve));
  const pending = fetchSave(slow, "/machines/x", { method: "POST" }, { checkMs: 15, reachable: async () => (asked++, true) });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.ok(asked >= 2, "looked again every check");
  const res = new Response("0:{}");
  answer(res);
  assert.equal(await pending, res);
  const after = asked;
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(asked, after, "nothing is looked for once the answer is in");
});

test("a save answered in time never looks for the server, and the page's own cancel is not taken for no signal", async () => {
  let asked = 0;
  const res = new Response("0:{}");
  assert.equal(await fetchSave(async () => res, "/x", { method: "POST" }, { checkMs: 20, reachable: async () => (asked++, false) }), res);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(asked, 0);
  const page = new AbortController();
  const pending = fetchSave(silent, "/x", { method: "POST", signal: page.signal }, { checkMs: 5_000, reachable: async () => false });
  page.abort(new DOMException("left the page", "AbortError"));
  await assert.rejects(pending, (failure: unknown) => !(failure instanceof SaveWaitError));
});

test("every save that may be kept goes through the limit; one that must happen live waits as before", () => {
  const wrapper = readFileSync(join(process.cwd(), "src", "lib", "offline", "forms.ts"), "utf8");
  assert.ok(/live \? await original\(input, init\) : await fetchSave\(original, input, init, \{ reachable: \(\) => canReachServer\(\) \}\)/.test(wrapper));
  assert.ok(/if \(live \|\| !body\) throw failure;/.test(wrapper), "a live save is never kept");
});
