"use client";

import { useEffect } from "react";

/**
 * Ask the service worker to keep this person's own screens ready for offline use.
 *
 * The offline story used to be "whatever you happened to visit while you had signal is
 * what you get", so a farmer who had only ever opened the dashboard found that
 * everything else, tapped in a shed with no bars, showed them the dashboard again. (The
 * worker's fallback list applied to every uncached page, not just a cold launch; that is
 * fixed in sw.js.)
 *
 * The fix has two halves. The worker no longer substitutes a different page for the one
 * asked for. And this component hands it the list of routes the shell has decided this
 * ROLE can reach, so a driver warms the driver's screens, a contractor theirs, and an
 * owner theirs, no hardcoded guess about who is using the app.
 *
 * It also guards the other edge of caching a signed-in page: Cache Storage is
 * origin-wide and keyed by URL alone, so on a shared browser the previous person's
 * cached screens are still sitting there. `contextKey` identifies who is signed in and
 * which farm they have open; when it changes, the worker is told to drop everything it
 * holds before warming again.
 *
 * Deliberately quiet: it runs after load, only when a worker is already controlling the
 * page, and at most every 30 minutes (or when the person or farm changes). Nothing here
 * blocks rendering. It used to ask on EVERY load, and the worker refetched every screen
 * each time, which is what B12 was: a few reloads in a row stacked those runs up.
 */
const CONTEXT_KEY = "farmgear:cache-context";
/** When this browser last asked for a warm, so a reload does not ask again (B12). */
const LAST_WARM_KEY = "farmgear:last-warm";
const WARM_EVERY_MS = 30 * 60 * 1000;

export function WarmRoutes({ paths, contextKey }: { paths: string[]; contextKey: string }) {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (paths.length === 0) return;

    let cancelled = false;
    const send = () => {
      if (cancelled) return;
      // No worker controlling the page yet: there is nobody to tell, so record nothing and
      // decide again on the next load. Recording the context or the warm time here would
      // skip both (and a context change's clear) for the next half hour.
      const controller = navigator.serviceWorker.controller;
      if (!controller) return;
      /*
       * Cache Storage is ORIGIN-wide and keyed only by URL, there is nothing in a cache
       * key about who was signed in or which farm they had open. On a shared farm-office
       * browser that means a page cached for one person could be served, offline, to the
       * next. So before warming anything, check whether the context changed since last
       * time; if it did, tell the worker to drop everything it holds first.
       */
      let previous: string | null = null;
      try {
        previous = window.localStorage.getItem(CONTEXT_KEY);
        window.localStorage.setItem(CONTEXT_KEY, contextKey);
      } catch {
        /* private mode or storage disabled, fall through and clear, which is the safe
           direction: we would rather re-fetch than serve the wrong person's page. */
      }
      const changed = previous !== contextKey;
      // Warmed recently and nothing changed: the screens are already there, and every page
      // visited is refreshed in the cache as it is opened anyway. Asking again on every load
      // is what stacked up behind B12.
      if (!changed) {
        let last = 0;
        try {
          last = Number(window.localStorage.getItem(LAST_WARM_KEY) ?? 0) || 0;
        } catch {
          /* storage unavailable: fall through and ask; the worker keeps its own cool-down */
        }
        if (Date.now() - last < WARM_EVERY_MS) return;
      }
      try {
        window.localStorage.setItem(LAST_WARM_KEY, String(Date.now()));
      } catch {
        /* storage unavailable */
      }
      // The detail screens too (offline-first, phase 1, 16 Dec 2026): every vehicle, the open and
      // recent job cards and problems, a partner's documents and clients. Asked of the server as
      // this person, so the list is exactly what they may open; without it the menu pages still warm.
      void fetch("/api/offline/routes", { credentials: "same-origin", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { paths: [] }))
        .catch(() => ({ paths: [] }))
        .then((body: { paths?: unknown }) => {
          if (cancelled) return;
          const detail = Array.isArray(body.paths) ? body.paths.filter((x): x is string => typeof x === "string") : [];
          controller.postMessage(changed ? { type: "clear-data", paths, detail } : { type: "warm", paths, detail });
        });
    };

    // Wait for a genuine idle moment: warming must never compete with the page the
    // person is actually looking at. requestIdleCallback is not in Safari, so fall back
    // to a plain delay there.
    const canIdle = "requestIdleCallback" in window;
    const idle = canIdle ? window.requestIdleCallback(send, { timeout: 8000 }) : window.setTimeout(send, 4000);

    return () => {
      cancelled = true;
      if (canIdle) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
    // `paths` is derived from the role and is stable for a session; join it so a new
    // array identity on re-render does not re-fire the warm.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths.join(","), contextKey]);

  return null;
}
