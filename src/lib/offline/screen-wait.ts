// How long the router may wait for a screen to START answering (17 Dec 2026).
//
// On weak farm signal a request usually does not fail, it just never comes back. The router's
// request for the next screen had no limit, so a tap on Job cards with poor signal showed the grey
// placeholders for ever (the founder's screenshot that evening). Next.js already falls back to a
// full page load when that request fails, and the service worker answers a full load with the copy
// kept on the phone, so all this has to do is give up in time: past SCREEN_WAIT_MS it cancels the
// request and fails it like a lost connection, and tells the worker the signal is poor so the full
// load does not wait its own whole limit as well (public/sw.js, NAV_WAIT_SLOW_MS).
//
// Only the start of the answer is timed. Once the server has started sending a screen it streams
// the rest, and cutting that off would break a screen that is arriving.

/** Measured on the live site on 17 Dec 2026: 0.5 to 1.1 s to the first byte of a screen. */
export const SCREEN_WAIT_MS = 6_000;

/**
 * Any request the router makes for a screen, its fetches ahead included. Those matter as much: a tap
 * on a link the router already fetched ahead waits on that fetch, so one stuck on weak signal left
 * the tap doing nothing at all (found driving a kept copy on weak signal, 17 Dec 2026). Given up in
 * time, the router keeps "load it in full" for that link, and the tap does that.
 */
export function isRouterRequest(headers: Headers): boolean {
  return headers.get("rsc") === "1";
}

export class ScreenWaitError extends TypeError {
  constructor() {
    // Worded as a failed fetch, so everything that recognises a lost connection treats it as one.
    super("Failed to fetch: the screen did not answer in time");
    this.name = "TypeError";
  }
}

export async function fetchScreen(
  fetchImpl: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  { waitMs = SCREEN_WAIT_MS, onSlow }: { waitMs?: number; onSlow?: () => void | Promise<void> } = {},
): Promise<Response> {
  const controller = new AbortController();
  // The router's own signal (it cancels its requests when the page goes away) still cancels this
  // one, the rest of the answer included, so the listener stays for the life of the request.
  const outer = init?.signal;
  if (outer) {
    if (outer.aborted) controller.abort(outer.reason);
    else outer.addEventListener("abort", () => controller.abort(outer.reason), { once: true });
  }
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    controller.abort(new DOMException("The screen did not answer in time.", "TimeoutError"));
  }, waitMs);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } catch (failure) {
    if (late) {
      // Before failing: the full load the router falls back to must find the worker told.
      await onSlow?.();
      throw new ScreenWaitError();
    }
    throw failure;
  } finally {
    clearTimeout(timer);
  }
}

/** A save with no answer this long has the server looked for (18 Dec 2026): as long as a screen gets. */
export const SAVE_CHECK_MS = 6_000;

export class SaveWaitError extends TypeError {
  constructor() {
    // Worded as a failed fetch, so the save is kept on the phone like one sent as the signal went.
    super("Failed to fetch: the save had no answer and FLEETWISE cannot be reached");
    this.name = "TypeError";
  }
}

/**
 * A save (a form's server action) waits as long as FLEETWISE can be reached, and no longer (18 Dec 2026).
 * It had no limit at all, so on weak signal a save that got no answer kept its dialog on "saving" for
 * ever. A save may rightly take long (a photo going up a slow line, a document being read), so time alone
 * cannot end it: every SAVE_CHECK_MS without an answer the server is looked for, and only when it cannot
 * be reached is the save cancelled and failed like a lost connection. The caller then keeps it on the
 * phone and sends it later, as it does for a save cut off when the signal went (a repeatable create runs
 * once per request, `runOnce`, so one that did arrive is not made twice).
 */
export async function fetchSave(
  fetchImpl: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  { checkMs = SAVE_CHECK_MS, reachable }: { checkMs?: number; reachable: () => Promise<boolean> },
): Promise<Response> {
  const controller = new AbortController();
  const outer = init?.signal;
  if (outer) {
    if (outer.aborted) controller.abort(outer.reason);
    else outer.addEventListener("abort", () => controller.abort(outer.reason), { once: true });
  }
  let done = false;
  let gaveUp = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = async () => {
    if (done) return;
    const there = await reachable().catch(() => false);
    if (done) return;
    if (there) {
      timer = setTimeout(look, checkMs);
      return;
    }
    gaveUp = true;
    controller.abort(new DOMException("No answer, and FLEETWISE cannot be reached.", "TimeoutError"));
  };
  timer = setTimeout(look, checkMs);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } catch (failure) {
    if (gaveUp) throw new SaveWaitError();
    throw failure;
  } finally {
    done = true;
    clearTimeout(timer);
  }
}

/**
 * Tell the service worker how the signal is, so a full page load waits as long as is worth it.
 * Settles once the worker has taken it in (or after a second), so a reload that follows is not
 * answered under the old word: a kept copy that reloaded the moment the server answered got the
 * kept copy again, the message still unread (17 Dec 2026).
 */
export function tellWorker(type: "slow" | "reachable"): Promise<void> {
  return new Promise((resolve) => {
    try {
      const worker = navigator.serviceWorker?.controller;
      if (!worker) return resolve();
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve();
      setTimeout(resolve, 1_000);
      worker.postMessage({ type }, [channel.port2]);
    } catch {
      resolve(); // no worker: nothing to tell
    }
  });
}
