import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

// public/sw.js run as written, with the network, Cache Storage and timers stood in: what a full page
// load gets on weak signal, with no signal, and when the server answers late (17 Dec 2026).

const ORIGIN = "https://app.example";
const SOURCE = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");

class FakeCache {
  entries = new Map<string, Response>();
  key(req: string | { url: string }) {
    return typeof req === "string" ? new URL(req, ORIGIN).href : req.url;
  }
  async match(req: string | { url: string }) {
    return this.entries.get(this.key(req))?.clone();
  }
  async put(req: string | { url: string }, res: Response) {
    const body = await res.arrayBuffer();
    this.entries.set(this.key(req), new Response(body, { status: res.status, headers: res.headers }));
  }
  async add() {}
}

type Behaviour = "hang" | "fail" | string;

function loadWorker(network: Record<string, Behaviour>) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const stores = new Map<string, FakeCache>();
  const waits: number[] = [];
  const pending = new Map<string, (res: Response) => void>();
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new FakeCache());
    return stores.get(name)!;
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (req: string) => {
      for (const store of stores.values()) {
        const hit = await store.match(req);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const fetch = (req: { url: string }) => {
    const path = new URL(req.url).pathname;
    const how = network[path] ?? "fail";
    if (how === "fail") return Promise.reject(new TypeError("Failed to fetch"));
    if (how === "hang") return new Promise<Response>((resolve) => pending.set(path, resolve));
    return Promise.resolve(page(how));
  };
  const self = {
    addEventListener: (type: string, fn: (event: unknown) => void) => (listeners[type] = fn),
    location: { origin: ORIGIN },
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined, matchAll: async () => [] },
    registration: { showNotification: async () => undefined },
  };
  vm.runInNewContext(SOURCE, {
    self,
    caches,
    fetch,
    URL,
    Response,
    Headers,
    Promise,
    Date,
    console,
    // Every wait is recorded, and runs at once: the test reads which limit applied, not the clock.
    setTimeout: (fn: () => void, ms: number) => {
      waits.push(ms);
      return setTimeout(fn, 1);
    },
    clearTimeout,
  });
  const dataCache = async () => {
    const name = (await caches.keys()).find((n) => n.endsWith("-data"));
    return name ? stores.get(name)! : open("fleetwise-v7-brand-data");
  };
  return {
    waits,
    /** Put a kept copy of a screen on the "phone". */
    async keep(path: string, html: string) {
      const name = SOURCE.match(/const VERSION = "([^"]+)"/)![1] + "-data";
      await (await open(name)).put(path, page(html));
    },
    async kept(path: string) {
      return (await (await dataCache()).match(path))?.text();
    },
    /** The server finally answers a request that was left hanging. */
    answer(path: string, html: string) {
      pending.get(path)!(page(html));
    },
    /** A message from the page; settles with the worker's acknowledgement, as tellWorker waits for. */
    message(data: unknown) {
      let acked = false;
      listeners.message({ data, waitUntil: () => undefined, ports: [{ postMessage: () => (acked = true) }] });
      return acked;
    },
    navigate(path: string) {
      let response: Promise<Response> | undefined;
      const extended: Promise<unknown>[] = [];
      listeners.fetch({
        request: { url: ORIGIN + path, method: "GET", mode: "navigate", headers: new Headers() },
        // As a browser does, the page starts reading the answer the moment it has one: a copy for the
        // cache taken any later fails, and the late answer would never be kept.
        respondWith: (p: Promise<Response>) =>
          (response = p.then(async (res) => new Response(await res.text(), { status: res.status, headers: res.headers }))),
        waitUntil: (p: Promise<unknown>) => extended.push(p),
      });
      return { response: response!, settled: () => Promise.all(extended) };
    },
  };
}

function page(html: string) {
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", date: new Date().toUTCString() } });
}

const OLD = "<!DOCTYPE html><html><body>kept at 21:54</body></html>";

test("a screen that answers in time is the live one, and becomes the kept copy", async () => {
  const sw = loadWorker({ "/jobcards": "<!DOCTYPE html><html>live</html>" });
  await sw.keep("/jobcards", OLD);
  const nav = sw.navigate("/jobcards");
  assert.equal(await (await nav.response).text(), "<!DOCTYPE html><html>live</html>");
  await nav.settled();
  assert.equal(await sw.kept("/jobcards"), "<!DOCTYPE html><html>live</html>");
  assert.deepEqual(sw.waits, [8000]);
});

test("weak signal: the kept copy after the wait, marked as one, and the late answer still replaces it", async () => {
  const sw = loadWorker({ "/jobcards": "hang", "/machines": "hang" });
  await sw.keep("/jobcards", OLD);
  await sw.keep("/machines", OLD);
  const first = sw.navigate("/jobcards");
  const shown = await (await first.response).text();
  assert.ok(shown.startsWith("<!DOCTYPE html><!--fw-kept-->"), shown.slice(0, 40));
  assert.ok(shown.includes("kept at 21:54"));
  // The next screen does not make the person wait the whole limit again.
  await (await sw.navigate("/machines").response).text();
  assert.deepEqual(sw.waits, [8000, 1500]);
  // The server answers in the end: the next visit shows that, not the old copy.
  sw.answer("/jobcards", "<!DOCTYPE html><html>fresh</html>");
  await first.settled();
  assert.equal(await sw.kept("/jobcards"), "<!DOCTYPE html><html>fresh</html>");
});

test("weak signal with nothing kept: the server is all there is, however long it takes", async () => {
  const sw = loadWorker({ "/reports": "hang" });
  const nav = sw.navigate("/reports");
  setTimeout(() => sw.answer("/reports", "<!DOCTYPE html><html>late</html>"), 20);
  assert.equal(await (await nav.response).text(), "<!DOCTYPE html><html>late</html>");
});

test("no signal: the kept copy at once, marked; a record made on the phone only once the request has failed", async () => {
  const sw = loadWorker({ "/jobcards": "fail" });
  await sw.keep("/jobcards", OLD);
  await sw.keep("/on-phone", "<!DOCTYPE html><html>on phone</html>");
  await sw.keep("/offline", "<!DOCTYPE html><html>offline</html>");
  assert.ok((await (await sw.navigate("/jobcards").response).text()).startsWith("<!DOCTYPE html><!--fw-kept-->"));
  const record = "/jobcards/0b556bea-a987-4df2-9ae3-813e8434a6b1";
  assert.equal(await (await sw.navigate(record).response).text(), "<!DOCTYPE html><html>on phone</html>");
});

test("a slow answer for a record the server has is waited for, not swapped for the phone's own page", async () => {
  const record = "/jobcards/0b556bea-a987-4df2-9ae3-813e8434a6b1";
  const sw = loadWorker({ [record]: "hang" });
  await sw.keep("/on-phone", "<!DOCTYPE html><html>on phone</html>");
  const nav = sw.navigate(record);
  setTimeout(() => sw.answer(record, "<!DOCTYPE html><html>the record</html>"), 20);
  assert.equal(await (await nav.response).text(), "<!DOCTYPE html><html>the record</html>");
});

test("the page says the signal is poor, or back: the wait follows", async () => {
  const sw = loadWorker({ "/a": "<!DOCTYPE html>a", "/b": "<!DOCTYPE html>b" });
  assert.equal(sw.message({ type: "slow" }), true, "the worker says it has taken it in");
  await (await sw.navigate("/a").response).text();
  assert.equal(sw.message({ type: "reachable" }), true);
  await (await sw.navigate("/b").response).text();
  assert.deepEqual(sw.waits, [1500, 8000]);
});
