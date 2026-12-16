"use client";

import { useEffect } from "react";

/**
 * On the sign-in page, forget the screens kept on this phone (offline-first, 16 Dec 2026). The page
 * is only ever drawn by the server, so there is signal; whoever signs in next gets their own copies.
 * A phone reported lost or stolen lands here the next time it has signal (its sign-in has ended), so
 * this is also what takes the business's records off it.
 */
export function ForgetOfflineCopies() {
  useEffect(() => {
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: "clear-data", paths: [] });
      window.localStorage.removeItem("farmgear:cache-context");
      window.localStorage.removeItem("farmgear:last-warm");
    } catch {
      /* no worker or no storage: nothing is kept */
    }
  }, []);
  return null;
}
