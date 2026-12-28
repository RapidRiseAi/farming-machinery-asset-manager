"use client";

import { useEffect, useRef } from "react";
import { showNotice, type NoticeTone } from "@/lib/notice";
import { KEEP_RESULT_PARAMS_ATTR, RESULT_PARAMS, RESULT_SHOWN_EVENT, minusKept, withoutResultParams } from "./result-params";

/**
 * Takes an action's outcome (`?saved=1`, `?error=...`) out of the address bar once the page
 * has shown it, so a refresh, a Back or a shared link does not announce it again.
 *
 * `Flash` mounts it beside any message it shows, and `SavedMessage` beside its toast, so pages
 * get this without a line of their own.
 *
 * == Why `window.history.replaceState(null, ...)` and nothing else ==================
 *
 * - NOT `router.replace`: that is a navigation. It refetches the page without the
 *   parameter, so the server-rendered message would vanish the instant it appeared, and
 *   it costs a round trip on a farm's connection.
 * - `null` as the state, not `window.history.state`: Next's patched `replaceState` only
 *   syncs its own router (`usePathname`, `useSearchParams`, `router.refresh()`) when the
 *   state is NOT its own. Passing its state back would leave the router holding the old
 *   URL, and its next history write would put `?saved=1` straight back.
 * - The sync is a restore against the router's existing cache: no fetch, no re-render of
 *   the page, the message stays exactly where it is for this view.
 *
 * == Why the effect has no dependency list ==========================================
 *
 * Save twice on the same page and the second redirect lands on the same URL with the same
 * message. When React keeps this component mounted across that soft navigation, an effect
 * that ran "on mount" would clear the first `?saved=1` and never the second. It re-runs
 * on every commit instead, and does nothing unless a result key is actually present.
 *
 * It runs in the commit that put the message on screen, before React handles the next
 * tap, which matters: a restore dispatched while a navigation is pending discards that
 * navigation (Next's action queue, and the freeze documented in `route-progress.tsx` is
 * the same family). Never move this call into a timer.
 */
function clearResult(keys: readonly string[]): boolean {
  // A `KeepResultParams` marker anywhere on the page wins over every Flash.
  const kept = Array.from(document.querySelectorAll(`[${KEEP_RESULT_PARAMS_ATTR}]`), (el) =>
    el.getAttribute(KEEP_RESULT_PARAMS_ATTR),
  );
  const next = withoutResultParams(window.location.href, minusKept(keys, kept));
  if (next === null) return false;
  window.history.replaceState(null, "", next);
  // The loading bar at the top of the screen stops here: the page has answered.
  window.dispatchEvent(new Event(RESULT_SHOWN_EVENT));
  return true;
}

/** Wait this long before bringing a message into view: a refused save reopens its dialog first, and says it there. */
const REVEAL_AFTER_MS = 250;

/**
 * `reveal` brings the message it sits in into view when it is off the screen (28 Dec 2026): a save that comes
 * back to its own page leaves the person where they were, and a refusal at the top of a long page was then
 * said where nobody was looking.
 */
export function ClearResultParams({ keys = RESULT_PARAMS, reveal = false }: { keys?: readonly string[]; reveal?: boolean }) {
  const here = useRef<HTMLSpanElement>(null);
  const timer = useRef(0);
  useEffect(() => {
    if (!clearResult(keys) || !reveal) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const box = here.current?.parentElement;
      if (!box || document.querySelector("[role=dialog]")) return;
      const { top, bottom } = box.getBoundingClientRect();
      if (top < 64 || bottom > window.innerHeight - 80) box.scrollIntoView({ block: "center" });
    }, REVEAL_AFTER_MS);
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return reveal ? <span ref={here} hidden /> : null;
}

/** When a result was last taken out of the address: two messages of one save are both said. */
let clearedAt = -Infinity;
/** What has been said on which screen, so a Back to a kept copy of it does not say it again. */
const said = new Set<string>();

/**
 * A save's confirmation, said just above the phone's tab bar and gone by itself (28 Dec 2026, open request 48).
 * It was a banner at the top of the page: it pushed everything down on every save, and after a save further down
 * the page it was out of sight. Said once per save: while the address still carries the result.
 */
export function ResultNotice({ message, tone, keys = RESULT_PARAMS }: { message: string; tone: NoticeTone; keys?: readonly string[] }) {
  const first = useRef(true);
  useEffect(() => {
    const mark = `${window.location.pathname}|${message}`;
    const arrived = first.current && !said.has(mark);
    first.current = false;
    if (clearResult(keys)) clearedAt = performance.now();
    // Not this save's: a re-render of what was said already. (A result this page names in no list is said once.)
    else if (performance.now() - clearedAt > 100 && !arrived) return;
    said.add(mark);
    showNotice({ message, tone });
  });
  return null;
}
