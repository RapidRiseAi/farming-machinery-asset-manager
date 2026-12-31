"use client";

import { useEffect, useRef } from "react";

/**
 * Back closes what is open (29 Dec 2026, open request 48).
 *
 * With a form up, the phone's Back left the whole page: the form went with everything typed in it, and the person was
 * on the screen before. Every phone app closes the top thing first. So whatever opens over a page (a form, a menu, a
 * question) puts itself on this pile while it is open, and Back takes the top one off.
 *
 *   The installed app  tells the page that Back was pressed (`NativeBack`), which asks `closeTopmost`.
 *   Chrome, and the app installed from it  have `CloseWatcher`, made for exactly this: Back (and Esc) becomes "close
 *     this one" without a made-up step in the history, which would need one more Back to leave the page afterwards.
 *   A browser without it  goes back a page, as before.
 */
type Close = () => void;

const pile: Close[] = [];

/** Close the last thing opened over the page. False when nothing is open, so Back may go back a page. */
export function closeTopmost(): boolean {
  const top = pile[pile.length - 1];
  if (!top) return false;
  top();
  return true;
}

/** Puts one thing on the pile; call what it returns when that thing is gone. */
export function addToPile(close: Close): () => void {
  pile.push(close);
  return () => {
    const at = pile.lastIndexOf(close);
    if (at >= 0) pile.splice(at, 1);
  };
}

type Watcher = { onclose: (() => void) | null; destroy: () => void };

/** The browser's own Back and Esc, where it can tell us. A watcher is spent once it has closed something. */
function watchBrowser(close: Close): () => void {
  const Browser = (window as { CloseWatcher?: new () => Watcher }).CloseWatcher;
  if (!Browser) return () => undefined;
  let watcher: Watcher | null = null;
  let gone = false;
  const watch = () => {
    if (gone) return;
    try {
      watcher = new Browser();
    } catch {
      return; // refused by the browser: Back goes back a page, as before
    }
    watcher.onclose = () => {
      close();
      // Still open a moment later: something in it is being saved and it would not close. Watch again, so the next
      // Back does not leave the page in the middle of that save.
      window.setTimeout(watch, 250);
    };
  };
  watch();
  return () => {
    gone = true;
    watcher?.destroy();
  };
}

/** While `open`, Back closes this instead of leaving the page. */
export function useBackCloses(open: boolean, close: Close): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const run = () => latest.current();
    const offPile = addToPile(run);
    const offBrowser = watchBrowser(run);
    return () => {
      offPile();
      offBrowser();
    };
  }, [open]);
}
