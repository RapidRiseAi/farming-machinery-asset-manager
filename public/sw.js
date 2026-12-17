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
    try {
      const res = await fetch(asset, { credentials: "same-origin", priority: "low" });
      if (res && res.ok) await cache.put(asset, res.clone());
    } catch {
      return; // no signal: the next warm finishes it
    }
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
  warming = warmPaths(paths.slice(0, FIRST_PAGES), seen)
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
      // Low priority: the page the person is looking at always goes first.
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

async function networkFirstNav(request, url) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const res = await fetch(request);
    /*
     * Never cache a REDIRECTED response against the URL that was asked for. A single
     * auth hiccup redirects /dashboard to /login; caching that would pin the login page
     * under /dashboard and serve it offline forever, which looks exactly like "the app
     * logged me out and now it won't let me back in".
     */
    //
    // Nor a file. Every file route answers with an attachment, and a downloaded statement
    // kept here would be handed back offline as if it were current (2026-10-18).
    if (res && res.ok && !res.redirected && !isAttachment(res)) cache.put(request, res.clone());
    return res;
  } catch (err) {
    // Exact URL first, then the same path without its query, a filtered list offline is
    // better served by the unfiltered one it was reached from than by nothing.
    const cached = (await cache.match(request)) || (await cache.match(url.pathname));
    if (cached && fresh(cached)) return cached;

    // A record made on this phone with no signal (17 Dec 2026): FLEETWISE has no screen for it yet,
    // so the phone draws it from what was entered (the /on-phone page reads the queue). A record the
    // phone knows nothing about falls through to the offline page below, as before.
    if (ON_PHONE_RECORD.test(url.pathname)) {
      const local = await cache.match("/on-phone");
      if (local && fresh(local)) return local;
    }

    // A launch with no signal has no screen of its own to show, so hand over the last
    // real one we hold.
    if (LAUNCH_PATHS.includes(url.pathname)) {
      for (const path of APP_FALLBACKS) {
        const alt = await cache.match(path);
        if (alt && fresh(alt)) return alt;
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
    throw err;
  }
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
  if (request.headers.get("rsc") === "1" || url.searchParams.has("_rsc")) return;
  // A file the app is downloading (DownloadLink sets this header). Always from the server:
  // the stale-first rule below would otherwise hand back an old copy of the same report.
  if (request.headers.get("x-fw-download") === "1") return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname === "/icon-192.png") {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(networkFirstNav(request, url));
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
