// Is this screen the copy kept on the phone? (17 Dec 2026)
//
// The service worker marks every kept copy it hands over with a comment before <html>
// (public/sw.js, KEPT_MARK), outside everything React hydrates. It hands one over when there is no
// signal, and also when a screen has not started answering in time on weak signal, when the phone
// may still say it is online and a quick check of the server may even succeed: the mark is what
// tells the person they are reading how the screen was, not how it is.

export const KEPT_MARK = "fw-kept";

export function isKeptCopy(doc: Document): boolean {
  return Array.from(doc.childNodes).some((node) => node.nodeType === 8 && (node as Comment).data === KEPT_MARK);
}

const RELOAD_KEY = "fleetwise:kept-reload";
/** A kept copy reloads by itself at most once a minute, so a slow server cannot set off a loop. */
export const KEPT_RELOAD_GAP_MS = 60_000;

/**
 * May a kept copy load itself afresh now that the server answers? Not while the person is filling
 * something in (a dialog open, or a field in use): that would throw away what they typed.
 */
export function mayReloadKeptCopy(doc: Document, store: Pick<Storage, "getItem" | "setItem"> | null, now: number): boolean {
  if (doc.querySelector("[role=dialog]")) return false;
  const active = doc.activeElement;
  if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return false;
  try {
    const last = Number(store?.getItem(RELOAD_KEY) ?? 0);
    if (Number.isFinite(last) && now - last < KEPT_RELOAD_GAP_MS) return false;
    store?.setItem(RELOAD_KEY, String(now));
  } catch {
    return false; // storage refused: the button still does it
  }
  return true;
}
