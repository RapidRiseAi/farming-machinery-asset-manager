"use client";

import { useEffect, useState } from "react";
import { canReachServer } from "@/lib/offline/reach";

/**
 * Says so when a screen is the copy kept on this phone (offline-first, phase 1, 16 Dec 2026): with no
 * signal the service worker answers with the last copy of the page, and a person must know they are
 * reading how it looked then, not now. The page carries the moment it was made on the server; this
 * shows it once the server cannot be reached, and goes away when it can.
 */
export function OfflineSnapshot({ renderedAt, label, lang }: { renderedAt: string; label: string; lang: string }) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () => void canReachServer().then((ok) => { if (alive) setOffline(!ok); });
    check();
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      alive = false;
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
    };
  }, []);
  if (!offline) return null;
  const when = new Date(renderedAt);
  const text = label.replace(
    "{time}",
    Number.isFinite(when.getTime())
      ? when.toLocaleString(lang, { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      : "",
  );
  return (
    <p role="status" data-offline-snapshot className="mb-4 rounded-xl border border-callout-warn-edge bg-callout-warn-bg px-4 py-2.5 text-sm text-callout-warn-ink">
      {text}
    </p>
  );
}
