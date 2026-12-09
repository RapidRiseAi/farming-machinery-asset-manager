/**
 * A screen opened before a release asking for a file only that older build had.
 *
 * Every build names its script files by content hash (`/_next/static/chunks/458-eee1….js`),
 * and the production address serves only the newest build's files. A tab or the installed
 * app left open across a release loads its next screen by fetching one of the OLD names,
 * which no longer exists: the browser reports "Loading chunk 458 failed" and the screen
 * falls through to an error page ("The app did not start", 11 times on 8 and 9 Dec 2026,
 * Sentry FLEET-WISE-G). Nothing is broken and nothing was lost; a reload fetches the new
 * build. So it reloads once by itself, and only says so if that did not help.
 *
 * Kept free of React and the DOM so it can be tested with plain values.
 */

/** Webpack's ChunkLoadError and CSS chunk failures, and the browsers' words for a failed
 *  `import()` (Chrome, Firefox, Safari). */
const STALE_BUILD = [
  /Loading chunk [\w-]+ failed/i,
  /Loading CSS chunk [\w-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
];

export function isStaleBuildError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === "ChunkLoadError") return true;
  return typeof message === "string" && STALE_BUILD.some((pattern) => pattern.test(message));
}

/** The session key that remembers the last automatic reload. */
export const STALE_RELOAD_KEY = "fw-stale-build-reload";

/** A reload this recent that did not cure it means reloading again would only loop. */
export const STALE_RELOAD_WINDOW_MS = 60_000;

type SessionStore = Pick<Storage, "getItem" | "setItem">;

/**
 * Should this screen reload itself now? Yes, once: it records the moment, and a second
 * stale-build error within the window answers no, so the screen shows its Reload button
 * instead of reloading forever. Storage that cannot be read or written (private mode, a
 * locked-down WebView) also answers no: without the record, a reload could loop.
 */
export function claimStaleReload(store: SessionStore | null, now: number): boolean {
  if (!store) return false;
  try {
    const last = Number(store.getItem(STALE_RELOAD_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < STALE_RELOAD_WINDOW_MS) return false;
    store.setItem(STALE_RELOAD_KEY, String(now));
    return store.getItem(STALE_RELOAD_KEY) === String(now);
  } catch {
    return false;
  }
}

/** `sessionStorage`, or null where touching it throws. */
export function sessionStore(): SessionStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
