"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { canReachServer } from "@/lib/offline/reach";
import { tellWorker } from "@/lib/offline/screen-wait";
import { isKeptCopy, mayReloadKeptCopy } from "@/lib/offline/kept-copy";
import { buttonVariants } from "@/components/ui/button";

/** How often to ask again while the banner shows: weak signal sends no online or offline event. */
const RECHECK_MS = 15_000;

/**
 * Says so when a screen is the copy kept on this phone (offline-first, phase 1, 16 Dec 2026): with no
 * signal the service worker answers with the last copy of the page, and a person must know they are
 * reading how it looked then, not now. The page carries the moment it was made on the server; this
 * shows it once the server cannot be reached, and goes away when it can.
 *
 * 17 Dec 2026: weak signal is not "offline" (no event fires, the phone says it is online), and the
 * worker now hands over the kept copy when a screen has not started answering in time, so a copy is
 * also known by the worker's mark (`isKeptCopy`), and the server is asked again every RECHECK_MS
 * while the banner shows. When it answers, the screen updates by itself, as the banner promises: a
 * live screen asks the server again, a kept copy loads afresh (unless the person is filling something
 * in, or it already did so a minute ago; then a button does it).
 */
export function OfflineSnapshot({
  renderedAt,
  label,
  backLabel,
  loadLabel,
  lang,
}: {
  renderedAt: string;
  label: string;
  backLabel: string;
  loadLabel: string;
  lang: string;
}) {
  const router = useRouter();
  const [kept, setKept] = useState(false);
  const [reach, setReach] = useState<"unknown" | "yes" | "no">("unknown");
  const reachRef = useRef(reach);
  reachRef.current = reach;

  useEffect(() => {
    let alive = true;
    const isKept = isKeptCopy(document);
    setKept(isKept);
    const check = () =>
      void canReachServer().then((ok) => {
        if (!alive) return;
        const before = reachRef.current;
        reachRef.current = ok ? "yes" : "no";
        setReach(reachRef.current);
        if (!ok) return;
        // The worker first, so the fresh load waits for the server rather than the kept copy.
        void tellWorker("reachable").then(() => {
          if (!alive) return;
          if (isKept) {
            if (mayReloadKeptCopy(document, window.sessionStorage ?? null, Date.now())) window.location.reload();
          } else if (before === "no") {
            router.refresh();
          }
        });
      });
    check();
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    // Asked again only while there is something to say (an unreachable server, or a kept copy).
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && (isKept || reachRef.current === "no")) check();
    }, RECHECK_MS);
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  // Nothing until the first answer (at most PING_TIMEOUT_MS): a kept copy handed over because the
  // server was slow must not say "offline" while the check is still out.
  if (reach === "unknown" || (!kept && reach !== "no")) return null;
  const when = new Date(renderedAt);
  const time = Number.isFinite(when.getTime())
    ? when.toLocaleString(lang, { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "";
  // A kept copy with the server answering again: say so, and offer the fresh screen.
  const back = kept && reach === "yes";
  return (
    <div
      role="status"
      data-offline-snapshot={back ? "back" : "offline"}
      className="mb-4 rounded-xl border border-callout-warn-edge bg-callout-warn-bg px-4 py-2.5 text-sm text-callout-warn-ink"
    >
      <p>{(back ? backLabel : label).replace("{time}", time)}</p>
      {back ? (
        <button type="button" onClick={() => window.location.reload()} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-1.5" })}>
          {loadLabel}
        </button>
      ) : null}
    </div>
  );
}
