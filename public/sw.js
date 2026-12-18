/*
 * FleetWise service worker, hand-rolled, no dependencies.
 *
 * Strategy:
 *   - Immutable build assets (/_next/static, /icon-192.png): cache-first.
 *   - Navigations (HTML): network-first, falling back to the last cached view of that
 *     URL, then to the /offline page. This lets the app open and render the last-viewed
 *     data with the network disabled.
 *   - Other same-origin GETs (JSON/images): stale-while-revalidate.
 *   - Never touches POST or /api/*, mutations flow through the IndexedDB sync queue.
 */
const VERSION = "fleetwise-v7-brand";
const SHELL_CACHE = VERSION + "-shell";
const DATA_CACHE = VERSION + "-data";
const SHELL_ASSETS = ["/offline", "/manifest.webmanifest", "/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Tolerate individual precache misses (e.g. a 404 in an odd build), never fail install.
      await Promise.all(
        SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => undefined),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") {
    self.skipWaiting();
    return;
  }
  // The page's own request for a screen had no answer in time (lib/offline/screen-wait.ts): the
  // full load it falls back to should not wait the whole NAV_WAIT_MS again. And the reverse, the
  // page has reached the server: load screens from it again.
  if (event.data && (event.data.type === "slow" || event.data.type === "reachable")) {
    slowUntil = event.data.type === "slow" ? Date.now() + SLOW_FOR_MS : 0;
    // Taken in: the page may reload now (screen-wait.ts, tellWorker).
    if (event.ports && event.ports[0]) event.ports[0].postMessage("ok");
    return;
  }
  // The app tells us which routes this person can actually reach, so they are there
  // when the signal is not.
  if (event.data && event.data.type === "clear-data") {
    // A different person, or a different farm, nothing cached for the last one may be
    // shown to this one. Warm again afterwards so offline still works for them.
    const paths = cleanPaths(event.data.paths);
    const detail = cleanPaths(event.data.detail);
    event.waitUntil(clearData().then(() => (paths.length ? warmOnce(paths, { force: true, detail }) : undefined)));
    return;
  }
  // A save made offline has just been sent: keep a fresh copy of the screens it changed now
  // (offline-first, phase 3), so offline they show it rather than how they were before.
  if (event.data && event.data.type === "refresh" && Array.isArray(event.data.paths)) {
    event.waitUntil(refreshPages(cleanPaths(event.data.paths).slice(0, 12)));
    return;
  }
  if (event.data && event.data.type === "warm" && Array.isArray(event.data.paths)) {
    event.waitUntil(warmOnce(cleanPaths(event.data.paths), { detail: cleanPaths(event.data.detail) }));
  }
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res && res.ok) cache.put(request, res.clone());
  return res;
}

/*
 * Where a LAUNCH with no signal can land, the installed app opening at `/` or `/home`,
 * which are dispatchers rather than screens, so there is nothing meaningful to show for
 * them. Role order, most-specific first.
 *
 * This list used to be applied to EVERY uncached navigation, which is why the app
 * behaved the way it did offline: tapping Reports with no signal silently rendered the
 * dashboard while the address bar still said /reports. Showing someone a different page
 * than the one they asked for, with no indication, is worse than saying "not available
 * offline", they read the dashboard's numbers believing they are looking at reports.
 * Fallbacks now apply ONLY to a launch.
 */
const LAUNCH_PATHS = ["/", "/home"];

/*
 * How long a screen may take to START answering before the copy kept on the phone is shown instead
 * (17 Dec 2026, the founder: "it almost seems like the offline functionality doesnt quite work").
 * Weak farm signal is usually not "offline": the request goes out and nothing comes back, so a
 * network-first load with no limit waited for ever and the screen stayed blank or on its grey
 * placeholders. Measured on the live site the same evening, a page starts answering in 1 to 3 s
 * (one slow load took 9.5 s), so NAV_WAIT_MS gives a slow server its time. Once one screen has had
 * no answer in time (or the page says its own request for a screen had none), the next waits only
 * NAV_WAIT_SLOW_MS, until a screen answers in time again or SLOW_FOR_MS has passed. Whatever the
 * server sends later still replaces the kept copy, so the next visit shows it.
 */
const NAV_WAIT_MS = 8000;
const NAV_WAIT_SLOW_MS = 1500;
const SLOW_FOR_MS = 60 * 1000;
let slowUntil = 0;
// Put first in a kept copy the worker hands over, so the page can say it is one (offline-snapshot.tsx).
// A comment before <html>, outside everything React hydrates.
const KEPT_MARK = "<!--fw-kept-->";
// The screens of a record that can be made offline and opened before it is sent (/on-phone).
const ON_PHONE_RECORD = /^\/(machines|jobcards|work|documents|faults|contractor\/clients)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP_FALLBACKS = ["/dashboard", "/driver", "/contractor", "/machines"];

/*
 * Pages the app asks us to keep ready for offline use. The page posts its own nav list
 * once it is up (see `warm` in the message handler below), so what is available offline
 * is exactly what that person's role can actually reach, a driver warms the driver's
 * screens, a contractor warms theirs, rather than a hardcoded guess.
 */
/*
 * One warm at a time, and not again for a while (B12, 2026-10-15). Warming used to run in
 * full on every page load: every screen in the person's nav fetched again, each one a full
 * server render. A few quick reloads stacked those runs until the server and the connection
 * were busy with pages nobody was looking at, and the page in front of the person came
 * alive later and later (measured: 26 s to 57 s over twelve loads in one tab, flat with the
 * worker bypassed). The cool-down lives here for this worker's lifetime and in the page
 * (warm-routes.tsx) across restarts of the worker; a change of person or farm still forces
 * a fresh warm, because what is cached must belong to whoever is signed in.
 */
const WARM_COOLDOWN_MS = 30 * 60 * 1000;
let warming = null;
let lastWarmAt = 0;

/*
 * The screen the person asked for goes first (18 Dec 2026, the founder: "if i click on the job cards icon ...
 * the loading bar at the top loads but the screen never changes"). Keeping screens fetched them one after
 * another from the moment the app opened, over the same mobile connection as the person's own taps. Now a
 * screen the person opens (a full load, or the router's request for a tap; not a fetch-ahead) holds that work
 * for QUIET_MS after it, and it carries on where it stopped.
 */
const QUIET_MS = 10 * 1000;
let quietUntil = 0;

function personIsMoving() {
  quietUntil = Date.now() + QUIET_MS;
}

async function afterQuiet() {
  while (Date.now() < quietUntil) await new Promise((resolve) => setTimeout(resolve, quietUntil - Date.now()));
}

/*
 * The detail screens (every vehicle, open and recent job cards and problems, a partner's documents
 * and clients) are kept too: offline-first, phase 1 (16 Dec 2026, the founder: "this should
 * technically be an offline app"). There can be hundreds, so each is fetched again only when its
 * copy is older than DETAIL_MAX_AGE_MS, at most DETAIL_BUDGET of them per warm, oldest first; the
 * rest wait for the next warm. The list comes from /api/offline/routes, read as the person.
 */
const DETAIL_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const DETAIL_BUDGET = 80;
const FIRST_PAGES = 6;
/*
 * A copy older than this is not shown offline: a lost phone kept away from signal must not
 * show the business's records for ever. Two weeks without any signal is far past a normal stretch
 * in the field; the next connection refreshes everything.
 */
const OFFLINE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/*
 * A page kept for offline needs its own program files too. The worker fetches pages it warms
 * itself, so the browser never loaded their scripts; offline, the missing chunk failed to load and
 * read as a new release ("FLEETWISE was updated"), not as the vehicle. So with each page it keeps,
 * it keeps the build files the page names (they never change under one name), once each.
 */
async function keepAssets(html, seen) {
  const shell = await caches.open(SHELL_CACHE);
  const data = await caches.open(DATA_CACHE);
  const wanted = [];
  // Script and style files: named in full in the page, or as "static/chunks/..." in Next's own page data.
  // (A route's own file sits under its folder name, "app/(app)/machines/%5Bid%5D/page-…js": the
  // brackets belong to the name, so only quotes, spaces, a backslash or a tag end one.)
  for (const m of html.matchAll(/\/_next\/static\/[^"'\s\\<>]+/g)) wanted.push([m[0], shell]);
  for (const m of html.matchAll(/["']static\/(?:chunks|css|media)\/[^"'\s\\<>]+/g)) wanted.push(["/_next/" + m[0].slice(1), shell]);
  // The page's own pictures (the logo, icons) from this site.
  for (const m of html.matchAll(/(?:src|href)="(\/(?!\/)[^"?#]+\.(?:png|svg|webp|jpe?g|ico))"/g)) wanted.push([m[1], data]);
  for (const [raw, cache] of wanted) {
    const asset = raw.replace(/&amp;/g, "&");
    if (seen.has(asset)) continue;
    seen.add(asset);
    if (await cache.match(asset)) continue;
    await afterQuiet();
    try {
      const res = await fetch(asset, { credentials: "same-origin", priority: "low" });
      if (res && res.ok) await cache.put(asset, res.clone());
    } catch {
      return; // no signal: the next warm finishes it
    }
  }
}

/*
 * Every program file of the release, kept once (18 Dec 2026). keepAssets above keeps the files a kept
 * screen names in its HTML, but the app also loads code only when it is needed (a dialog's form, the next
 * screen's own file), and those were never kept: on weak signal the founder's tap on Job cards waited for
 * ever on a file that was not on the phone, and the "Log km" dialog did too. The release lists all its files
 * (src/app/api/public/offline-assets, built with the release); they are kept at low priority, never while
 * the person is opening a screen, about 1.5 MB once per release. The files of this release and the one
 * before stay (a screen kept under the last release still opens); older ones are removed, so the phone
 * does not fill up release after release.
 */
const ASSET_LIST = "/api/public/offline-assets";
const ASSET_LISTS_KEY = "/__fw/asset-lists";

function cleanAssets(list) {
  return Array.isArray(list) ? list.filter((p) => typeof p === "string" && p.startsWith("/_next/static/") && !p.includes("..")) : [];
}

async function keepBuild() {
  let files;
  try {
    const res = await fetch(ASSET_LIST, { credentials: "same-origin", cache: "no-store", priority: "low" });
    if (!res || !res.ok) return;
    files = cleanAssets((await res.json()).files);
  } catch {
    return; // no signal: the next warm
  }
  if (!files.length) return;
  const shell = await caches.open(SHELL_CACHE);
  let lists = { current: [], previous: [] };
  try {
    const held = await shell.match(ASSET_LISTS_KEY);
    if (held) lists = await held.json();
  } catch {
    /* none yet */
  }
  const current = cleanAssets(lists.current);
  if (current.join("\n") !== files.join("\n")) {
    lists = { current: files, previous: current };
    await shell.put(ASSET_LISTS_KEY, new Response(JSON.stringify(lists), { headers: { "content-type": "application/json" } }));
  }
  for (const asset of files) {
    if (await shell.match(asset)) continue;
    await afterQuiet();
    try {
      const res = await fetch(asset, { credentials: "same-origin", priority: "low" });
      if (res && res.ok) await shell.put(asset, res.clone());
    } catch {
      return; // the signal went: the next warm carries on from here
    }
  }
  // Only once there is a release before this one on record: until then nobody knows which older files a
  // kept screen still needs.
  const previous = cleanAssets(lists.previous);
  if (!previous.length) return;
  const keep = new Set([...files, ...previous]);
  for (const request of await shell.keys()) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/_next/static/") && !keep.has(path)) await shell.delete(request);
  }
}

async function keepPage(cache, path, res, seen) {
  await cache.put(path, res.clone());
  try {
    await keepAssets(await res.clone().text(), seen);
  } catch {
    /* the page is kept; its files follow on the next warm */
  }
}

function cleanPaths(list) {
  return Array.isArray(list) ? list.filter((p) => typeof p === "string" && p.startsWith("/") && !p.startsWith("//")) : [];
}

function cachedAt(res) {
  const when = Date.parse((res && res.headers.get("date")) || "");
  return Number.isFinite(when) ? when : 0;
}

/** Young enough to show offline. A copy with no date (none should lack one) is given the benefit. */
function fresh(res) {
  const at = cachedAt(res);
  return !at || Date.now() - at < OFFLINE_MAX_AGE_MS;
}

async function warmDetail(paths, seen = new Set()) {
  if (!paths.length) return;
  const cache = await caches.open(DATA_CACHE);
  const now = Date.now();
  const due = [];
  for (const path of paths) {
    const held = await cache.match(path);
    const age = held ? now - cachedAt(held) : Infinity;
    if (age >= DETAIL_MAX_AGE_MS) due.push({ path, age });
  }
  due.sort((a, b) => b.age - a.age);
  for (const { path } of due.slice(0, DETAIL_BUDGET)) {
    if (requiresLiveAccess(new URL(path, self.location.origin).pathname)) continue;
    await afterQuiet();
    try {
      const res = await fetch(path, { credentials: "same-origin", priority: "low" });
      if (res && res.ok && !res.redirected && !isAttachment(res)) await keepPage(cache, path, res, seen);
    } catch {
      return; // no signal: the rest wait for the next warm
    }
  }
}

async function refreshPages(paths) {
  const cache = await caches.open(DATA_CACHE);
  const seen = new Set();
  for (const path of paths) {
    if (requiresLiveAccess(new URL(path, self.location.origin).pathname)) continue;
    await afterQuiet();
    try {
      const res = await fetch(path, { credentials: "same-origin" });
      if (res && res.ok && !res.redirected && !isAttachment(res)) await keepPage(cache, path, res, seen);
    } catch {
      return; // the signal went again: the next warm refreshes them
    }
  }
}

function warmOnce(paths, { force = false, detail = [] } = {}) {
  if (warming) return warming;
  if (!force && Date.now() - lastWarmAt < WARM_COOLDOWN_MS) return Promise.resolve();
  // The first few menu pages (the phone's tabs come first in the list), then the detail screens,
  // then the rest of the menu: a vehicle matters more offline than the accounting pages.
  const seen = new Set();
  // The release's code comes right after the tabs: without it no kept screen works offline.
  warming = warmPaths(paths.slice(0, FIRST_PAGES), seen)
    .then(() => keepBuild())
    .then(() => warmDetail(detail, seen))
    .then(() => warmPaths(paths.slice(FIRST_PAGES), seen))
    .finally(() => {
    lastWarmAt = Date.now();
    warming = null;
  });
  return warming;
}

async function warmPaths(paths, seen = new Set()) {
  const cache = await caches.open(DATA_CACHE);
  for (const path of paths) {
    if (requiresLiveAccess(new URL(path, self.location.origin).pathname)) continue;
    try {
      /*
       * Always re-fetch rather than skipping what is already held. Cache Storage is
       * ORIGIN-wide: the key is a URL, with nothing in it about who was signed in or
       * which farm they were looking at. Skipping on a hit meant a page cached for one
       * account could sit there unrefreshed and be served, offline, to the next person
       * on a shared farm-office browser. Replacing it every warm keeps what is stored
       * belonging to whoever is signed in now.
       *
       * A context change also drops the whole cache outright, see the `clear-data`
       * message below, which the app sends when the signed-in user or the current farm
       * changes. This is the second line of defence, not the only one.
       */
      // Low priority, and never while the person is opening a screen: theirs always goes first.
      await afterQuiet();
      const res = await fetch(path, { credentials: "same-origin", priority: "low" });
      if (res && res.ok && !res.redirected) await keepPage(cache, path, res, seen);
    } catch {
      /* no signal, or the route declined, try again next time the app opens */
    }
  }
}

/*
 * Forget everything cached for the previous context.
 *
 * Cached HTML is somebody's data, their vehicles, their costs, their people. Because
 * the cache is keyed only by URL, the moment a different person signs in (or the same
 * person switches farm) every stored page is potentially the wrong one to show. The app
 * posts `clear-data` when it notices that change; we drop the data cache and let the
 * warm refill it for whoever is here now. The shell cache (build assets, the offline
 * page) is impersonal and stays.
 */
async function clearData() {
  await caches.delete(DATA_CACHE);
}

/*
 * Keep the server's answer for a screen, whenever it comes: the fetch listener hands this to
 * waitUntil, so an answer that arrives after the kept copy was already shown still replaces it.
 *
 * Never cache a REDIRECTED response against the URL that was asked for. A single auth hiccup
 * redirects /dashboard to /login; caching that would pin the login page under /dashboard and serve
 * it offline forever, which looks exactly like "the app logged me out and now it won't let me back
 * in". Nor a file. Every file route answers with an attachment, and a downloaded statement kept
 * here would be handed back offline as if it were current (2026-10-18).
 */
//
// The copy is taken the moment the answer arrives (`copyOf`, chained on the request before anything
// else is), because the page starts reading the answer as soon as it is handed over, and a copy
// taken after that fails: every live screen would then have gone unkept.
function copyOf(network) {
  return network.then((res) => (res && res.ok && !res.redirected && !isAttachment(res) ? res.clone() : null), () => null);
}

async function keepAnswer(request, copy) {
  try {
    const res = await copy;
    if (!res) return;
    const cache = await caches.open(DATA_CACHE);
    await cache.put(request, res);
  } catch {
    /* the answer broke off part way: the kept copy stays as it was */
  }
}

/** A kept copy, marked as one (KEPT_MARK) so the screen can say so. */
async function markKept(res) {
  const html = await res.text();
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  const marked = /^\s*<!doctype html>/i.test(html) ? html.replace(/^\s*(<!doctype html>)/i, `$1${KEPT_MARK}`) : KEPT_MARK + html;
  return new Response(marked, { status: 200, headers });
}

/** The copy of this screen kept on the phone, or the screen a launch lands on; null when there is none. */
async function keptScreen(request, url, { noSignal }) {
  const cache = await caches.open(DATA_CACHE);
  // Exact URL first, then the same path without its query, a filtered list offline is
  // better served by the unfiltered one it was reached from than by nothing.
  const cached = (await cache.match(request)) || (await cache.match(url.pathname));
  if (cached && fresh(cached)) return markKept(cached);

  // A record made on this phone with no signal (17 Dec 2026): FLEETWISE has no screen for it yet,
  // so the phone draws it from what was entered (the /on-phone page reads the queue). Only once the
  // request has really failed: a slow answer for a record the server has is still worth waiting for.
  if (noSignal && ON_PHONE_RECORD.test(url.pathname)) {
    const local = await cache.match("/on-phone");
    if (local && fresh(local)) return local;
  }

  // A launch with no signal has no screen of its own to show, so hand over the last
  // real one we hold.
  if (LAUNCH_PATHS.includes(url.pathname)) {
    for (const path of APP_FALLBACKS) {
      const alt = await cache.match(path);
      if (alt && fresh(alt)) return markKept(alt);
    }
  }
  return null;
}

async function networkFirstNav(request, url, network) {
  const NO_ANSWER = "no-answer";
  let timer;
  const wait = Date.now() < slowUntil ? NAV_WAIT_SLOW_MS : NAV_WAIT_MS;
  const first = await Promise.race([
    network.then((res) => res, () => null), // null: the request failed, no signal
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(NO_ANSWER), wait);
    }),
  ]);
  clearTimeout(timer);
  if (first && first !== NO_ANSWER) {
    slowUntil = 0;
    return first;
  }
  if (first === NO_ANSWER) slowUntil = Date.now() + SLOW_FOR_MS;

  const kept = await keptScreen(request, url, { noSignal: first === null });
  if (kept) return kept;

  if (first === NO_ANSWER) {
    // Nothing kept for this screen: the server is all there is, however long it takes.
    try {
      const res = await network;
      slowUntil = 0;
      return res;
    } catch {
      const local = await keptScreen(request, url, { noSignal: true });
      if (local) return local;
    }
  }

  // Anything else: say so honestly, and name the page they asked for so the offline
  // screen can offer what IS available.
  const offline = await caches.match("/offline");
  if (offline) {
    return new Response(await offline.text(), {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
  return Response.error();
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((res) => {
      if (res && res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => undefined);
  return cached || (await network) || new Response("", { status: 504, statusText: "offline" });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return; // mutations never go through the cache
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return; // same-origin only
  if (url.pathname.startsWith("/api/")) return; // dynamic; network only
  if (url.pathname.startsWith("/auth/")) return; // auth flows; network only
  if (requiresLiveAccess(url.pathname)) return;
  // Next's own page data for in-app navigation and link prefetching (an `RSC` header and an
  // `_rsc` query). Never cached here (B12, 2026-10-15): a page loads a dozen of these for its
  // menu, and passing each through the cache added work to every load and served stale data
  // to the router. When one fails offline, the router falls back to a full page load, which
  // the navigation handler below does answer from the cache.
  if (request.headers.get("rsc") === "1" || url.searchParams.has("_rsc")) {
    // A tap's own request (not a fetch-ahead): the screens being kept wait for it (afterQuiet).
    if (!request.headers.get("next-router-prefetch")) personIsMoving();
    return;
  }
  // A file the app is downloading (DownloadLink sets this header). Always from the server:
  // the stale-first rule below would otherwise hand back an old copy of the same report.
  if (request.headers.get("x-fw-download") === "1") return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname === "/icon-192.png") {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
    return;
  }
  if (request.mode === "navigate") {
    personIsMoving();
    const network = fetch(request);
    // First, before the page can start reading the answer (see keepAnswer).
    const copy = copyOf(network);
    event.waitUntil(keepAnswer(request, copy));
    event.respondWith(networkFirstNav(request, url, network));
    return;
  }
  event.respondWith(staleWhileRevalidate(request, DATA_CACHE));
});

function isAttachment(res) {
  return /^s*attachment/i.test(res.headers.get("content-disposition") || "");
}

// QR permissions, driver locations and integration credentials must be checked online.
function requiresLiveAccess(path) {
  return path.startsWith("/m/") || path.startsWith("/driver/activity") || path.startsWith("/admin/driver-integrations");
}

/*
 * Web Push (F6). Additive, the offline strategy above is untouched. Payloads are the
 * JSON encrypted by src/lib/push/webpush.ts: { title, body, url, tag }.
 */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data && event.data.text ? event.data.text() : "" };
  }
  const title = data.title || "FleetWise";
  const options = {
    body: data.body || "",
    tag: data.tag || undefined,
    icon: "/icon-192.png",
    badge: "/badge-96.png",
    data: { url: data.url || "/notifications" },
  };
  // A staff chat message reached this phone: tell FLEETWISE, so the sender sees two grey ticks
  // (20261216160000). Best effort; the app says it again when it next opens.
  const delivered = typeof options.data.url === "string" && options.data.url.startsWith("/chat/")
    ? fetch("/api/chat/delivered", { method: "POST", credentials: "same-origin" }).catch(() => undefined)
    : Promise.resolve();
  event.waitUntil(Promise.all([self.registration.showNotification(title, options), delivered]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/notifications";
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of all) {
        // Focus an existing tab and route it to the target if we can.
        if ("focus" in client) {
          await client.focus();
          if ("navigate" in client) {
            try {
              await client.navigate(target);
            } catch {
              /* cross-origin or not allowed, ignore */
            }
          }
          return;
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(target);
    })(),
  );
});
