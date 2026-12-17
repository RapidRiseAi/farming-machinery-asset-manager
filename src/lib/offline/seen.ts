// When was the screen a save comes from drawn? (17 Dec 2026, the founder: "if 2 people change the
// same record it has to be decided and reviewed which one is true".)
//
// Every edit form posts ALL of its fields, the ones nobody touched included, so FLEETWISE has to
// know which values the person actually saw: a field someone else changed after that moment is
// theirs, unless this person changed it too (then it waits for a decision, 20261217090000). The
// database works that out from the record's own history, given one time: when the screen was drawn.
//
// * A full page load: `<meta name="fw-drawn-at">`, written by the server as it draws the page. A
//   copy kept on the phone for offline use keeps its own (older) time, which is exactly right.
// * A move inside the app and a refresh: the `x-fleetwise-drawn` header on the server's answer
//   (middleware), per path.
// * A form keeps the time it had when the person first touched it, so a refresh while they type
//   cannot move it later.
//
// The time only ever errs EARLY: an early time can hold a change for review that needed none, a
// late one would let a stale value undo someone's change, which is the thing this exists to stop.

export const SEEN_HEADER = "x-fleetwise-seen";
export const MADE_HEADER = "x-fleetwise-made";
export const DRAWN_HEADER = "x-fleetwise-drawn";
export const DRAWN_META = "fw-drawn-at";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const drawnByPath = new Map<string, string>();
const formSeen = new WeakMap<HTMLFormElement, string>();
let watching = false;

export function isDrawnTime(value: unknown): value is string {
  return typeof value === "string" && ISO.test(value) && Number.isFinite(Date.parse(value));
}

/** The earlier of two times (either may be missing). */
export function earlier(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!isDrawnTime(a)) return isDrawnTime(b) ? b : null;
  if (!isDrawnTime(b)) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

function documentDrawnAt(doc: Document | undefined = typeof document === "undefined" ? undefined : document): string | null {
  const value = doc?.querySelector(`meta[name="${DRAWN_META}"]`)?.getAttribute("content");
  return isDrawnTime(value) ? value : null;
}

/** Note the server's answer to a page or refresh request: that path's screen was drawn then. */
export function noteDrawn(pathname: string, drawnAt: string | null): void {
  if (!isDrawnTime(drawnAt) || !pathname) return;
  drawnByPath.set(pathname, drawnAt);
}

/** When the screen at this path was last drawn by the server, as far as this page knows. */
export function drawnAtFor(pathname: string, doc?: Document): string | null {
  return drawnByPath.get(pathname) ?? documentDrawnAt(doc);
}

/** For tests. */
export function forgetDrawn(): void {
  drawnByPath.clear();
}

/** A form remembers the screen's time the first time the person touches it. */
export function watchFormTouches(doc: Document = document): void {
  if (watching) return;
  watching = true;
  const touch = (event: Event) => {
    const form = event.target instanceof Element ? event.target.closest("form") : null;
    if (!form || formSeen.has(form)) return;
    const at = drawnAtFor(doc.defaultView?.location.pathname ?? "", doc);
    if (at) formSeen.set(form, at);
  };
  for (const type of ["focusin", "pointerdown", "input", "change"]) doc.addEventListener(type, touch, true);
}

/** The time to send with a save from this form (or from a button with no form). */
export function seenAtFor(form: HTMLFormElement | null | undefined, pathname: string, doc?: Document): string | null {
  const page = drawnAtFor(pathname, doc);
  return form ? earlier(formSeen.get(form), page) : page;
}

/** A request the router makes for a screen (not a prefetch). */
export function isScreenRequest(headers: Headers): boolean {
  return headers.get("rsc") === "1" && !headers.get("next-router-prefetch");
}
