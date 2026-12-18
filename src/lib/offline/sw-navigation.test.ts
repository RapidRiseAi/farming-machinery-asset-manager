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
  async keys() {
    return [...this.entries.keys()].map((url) => ({ url }));
  }
  async delete(req: string | { url: string }) {
    return this.entries.delete(this.key(req));
  }
}

type Behaviour = "hang" | "fail" | string;

function loadWorker(network: Record<string, Behaviour>) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const stores = new Map<string, FakeCache>();
  const waits: number[] = [];
  const pending = new Map<string, (res: Response) => void>();
  // The worker's clock moves on as its waits run (each runs at once, see setTimeout below), so a wait
  // for "ten seconds of quiet" ends after one wait, as it would in a browser.
  let clock = Date.now();
  class WorkerDate extends Date {
    static now() {
      return clock;
    }
  }
  const fetched: { path: string; at: number }[] = [];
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
  const fetch = (req: string | { url: string }) => {
    const path = new URL(typeof req === "string" ? req : req.url, ORIGIN).pathname;
    fetched.push({ path, at: clock });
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
    Date: WorkerDate,
    console,
    // Every wait is recorded, and runs at once: the test reads which limit applied, not the clock.
    setTimeout: (fn: () => void, ms: number) => {
      waits.push(ms);
      return setTimeout(() => {
        clock += Math.max(0, ms || 0);
        fn();
      }, 1);
    },
    clearTimeout,
  });
  const dataCache = async () => {
    const name = (await caches.keys()).find((n) => n.endsWith("-data"));
    return name ? stores.get(name)! : open("fleetwise-v7-brand-data");
  };
  return {
    waits,
    fetched,
    now: () => clock,
    /** A message whose work the test waits for (a warm runs inside the message's waitUntil). */
    async messageDone(data: unknown) {
      const extended: Promise<unknown>[] = [];
      listeners.message({ data, waitUntil: (p: Promise<unknown>) => extended.push(p), ports: [] });
      await Promise.all(extended);
    },
    /** The router's request for a screen: a tap's own, or a fetch-ahead. */
    routerRequest(path: string, { prefetch = false } = {}) {
      const headers = new Headers({ rsc: "1" });
      if (prefetch) headers.set("next-router-prefetch", "1");
      listeners.fetch({ request: { url: ORIGIN + path + "?_rsc=abc", method: "GET", mode: "cors", headers }, respondWith: () => undefined, waitUntil: () => undefined });
    },
    /** Put a kept copy of a screen on the "phone". */
    async keep(path: string, html: string) {
      const name = SOURCE.match(/const VERSION = "([^"]+)"/)![1] + "-data";
      await (await open(name)).put(path, page(html));
    },
    async kept(path: string) {
      return (await (await dataCache()).match(path))?.text();
    },
    /** What the phone holds of the release's program files. */
    async code() {
      const shell = stores.get(SOURCE.match(/const VERSION = "([^"]+)"/)![1] + "-shell");
      return shell ? [...shell.entries.keys()].map((url) => new URL(url).pathname).filter((p) => p.startsWith("/_next/static/")).sort() : [];
    },
    /** The release changes: a new list of program files. */
    release(files: string[]) {
      network["/api/public/offline-assets"] = JSON.stringify({ files });
      for (const file of files) network[file] = "code";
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

test("the screen the person opens goes first: keeping screens waits for quiet, a fetch-ahead does not hold it", async () => {
  const html = "<!DOCTYPE html><html>page</html>";
  // A tap (the router's own request): the screens being kept wait ten seconds after it.
  const tapped = loadWorker({ "/dashboard": html, "/machines": html });
  const at = tapped.now();
  tapped.routerRequest("/jobcards");
  await tapped.messageDone({ type: "warm", paths: ["/dashboard", "/machines"], detail: [] });
  const kept = tapped.fetched.filter((f) => f.path === "/dashboard" || f.path === "/machines");
  assert.equal(kept.length, 2);
  assert.ok(kept[0].at >= at + 10_000, `kept a screen ${kept[0].at - at} ms after the tap`);
  assert.ok(tapped.waits.includes(10_000), JSON.stringify(tapped.waits));

  // A full load counts as the person moving too.
  const loaded = loadWorker({ "/dashboard": html, "/jobcards": html });
  const at2 = loaded.now();
  await (await loaded.navigate("/jobcards").response).text();
  await loaded.messageDone({ type: "warm", paths: ["/dashboard"], detail: [] });
  assert.ok(loaded.fetched.find((f) => f.path === "/dashboard")!.at >= at2 + 10_000);

  // The router fetching ahead on its own is not the person: nothing waits for it.
  const ahead = loadWorker({ "/dashboard": html });
  const at3 = ahead.now();
  ahead.routerRequest("/jobcards", { prefetch: true });
  await ahead.messageDone({ type: "warm", paths: ["/dashboard"], detail: [] });
  assert.equal(ahead.fetched.find((f) => f.path === "/dashboard")!.at, at3);
  assert.ok(!ahead.waits.includes(10_000), JSON.stringify(ahead.waits));
});

test("the whole release's code is kept once, files no screen names included; two releases stay, older ones go", async () => {
  const html = "<!DOCTYPE html><html>page</html>";
  const sw = loadWorker({ "/dashboard": html });
  const first = ["/_next/static/chunks/5221-aaaa.js", "/_next/static/chunks/app/(app)/jobcards/page-aaaa.js", "/_next/static/css/a.css"];
  sw.release(first);
  await sw.messageDone({ type: "warm", paths: ["/dashboard"], detail: [] });
  assert.deepEqual(await sw.code(), [...first].sort(), "the dialog's file and the next screen's file are on the phone");

  // A file already kept is not fetched again.
  const second = ["/_next/static/chunks/5221-bbbb.js", "/_next/static/chunks/app/(app)/jobcards/page-bbbb.js", "/_next/static/css/a.css"];
  sw.release(second);
  const before = sw.fetched.length;
  await sw.messageDone({ type: "clear-data", paths: ["/dashboard"], detail: [] }); // a forced warm, past the cool-down
  const asked = sw.fetched.slice(before).map((f) => f.path);
  assert.ok(!asked.includes("/_next/static/css/a.css"), "kept files are not fetched again");
  // The last release's files stay: a screen kept under it still opens offline.
  assert.deepEqual(await sw.code(), [...new Set([...first, ...second])].sort());

  // A third release: the first one's files go, the second's stay.
  const third = ["/_next/static/chunks/5221-cccc.js", "/_next/static/css/a.css"];
  sw.release(third);
  await sw.messageDone({ type: "clear-data", paths: ["/dashboard"], detail: [] });
  assert.deepEqual(await sw.code(), [...new Set([...second, ...third])].sort());
});

test("the list of code is only ever this site's build files", async () => {
  const sw = loadWorker({ "/dashboard": "<!DOCTYPE html><html>page</html>" });
  // The list is the server's; still, nothing outside the build folder is fetched from it.
  sw.release(["/_next/static/chunks/ok.js", "/api/secret", "/_next/static/../../etc"]);
  await sw.messageDone({ type: "warm", paths: ["/dashboard"], detail: [] });
  assert.deepEqual(await sw.code(), ["/_next/static/chunks/ok.js"]);
  assert.ok(!sw.fetched.some((f) => f.path === "/api/secret"));
});
