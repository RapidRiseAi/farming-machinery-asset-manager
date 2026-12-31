"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { RESULT_SHOWN_EVENT } from "./result-params";

/**
 * A thin progress bar across the top of the app while a navigation is in flight.
 *
 * Every page here is dynamic, it authenticates, resolves the farm, and queries under
 * RLS before it can render a byte. On a farm's connection that is a real wait, and
 * nothing on screen acknowledged the tap: the old page just sat there looking ignored,
 * so people pressed again.
 *
 * Deliberately driven by anchor clicks rather than `useLinkStatus`, because that hook
 * only reports for the one `<Link>` it lives inside, this has to cover every link on
 * every screen, plus the ones rendered by server components.
 *
 * The bar creeps towards 90% and never reaches it on its own: it is an honest "still
 * working", not a fake ETA. It completes only when the route actually changes.
 *
 * == Why this does NOT call useSearchParams ==================================
 *
 * It used to, to notice a query-only navigation (a filter chip writing `?type=tractor`
 * on the same path). That single hook froze the product.
 *
 * This component is mounted in the ROOT layout, so subscribing it to the search-params
 * context put every page under that subscription. After a server action called
 * `redirect()`, which almost always lands on the same path with a new query: `?saved=1`,
 * `?added=1`, `?error=…`, the router fetched the new RSC payload, the payload arrived
 * complete and on time (verified: 200, ~52 KB, under a second), and then the transition
 * never committed. The screen sat on its loading skeleton indefinitely, still stuck at
 * 40 seconds.
 *
 * Measured at 9 stuck out of 10 attempts, and on the pre-existing work-request page just
 * as much as on new ones, so EVERY server action in the product could leave someone
 * staring at a frozen screen.
 *
 * The usual remedy for `useSearchParams` is a `<Suspense>` boundary, and the root layout
 * ALREADY had one around this component. It froze anyway; re-measured with the boundary
 * in place, it was still 1 stuck in 4. Only dropping the subscription fixed it: 0 in 12,
 * across the new documents pages and the pre-existing work-request page alike. The
 * boundary has since been removed from the layout, because with no hook left to suspend
 * on it guarded nothing and implied a protection it was not providing.
 *
 * (It is also the most likely explanation for the earlier, never-established report of a
 * same-route `router.push` that appeared not to navigate. Same shape, same cause.)
 *
 * == Why it holds no React state at all (28 Dec 2026) ========================
 *
 * Completion then came from `usePathname()` plus a hard stop after eight seconds, so a save or a filter,
 * which come back to the same path, left the bar running for seconds after the page had arrived: "still
 * working" about work that was done. Sampling the address from the tick had been built and brought the
 * freeze straight back, because it SET STATE in the root layout while the router was committing. The bar is
 * now one element that is always there and is moved by hand (`style`), so nothing in this component can
 * re-render during a navigation, and the tick may look at whatever it likes. It ends when the address
 * changes, when a page says it has shown a save's result (`RESULT_SHOWN_EVENT`: `?saved=1` is put in and
 * taken out of the address in one go, too quick for a tick), when the form that was sent is no longer busy,
 * or after eight seconds.
 */
const MAX_VISIBLE_MS = 8_000;
const TICK_MS = 120;

export function RouteProgress() {
  const pathname = usePathname();
  const wrap = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const finishRef = useRef<() => void>(() => {});

  // Finish whenever the rendered path changes, the clearest signal the page arrived.
  useEffect(() => finishRef.current(), [pathname]);

  useEffect(() => {
    let timer = 0;
    let hide = 0;
    let startedAt = 0;
    let from = "";
    let share = 0;
    let form: HTMLFormElement | null = null;
    let seenBusy = false;

    const draw = (to: number, shown: boolean) => {
      share = to;
      if (bar.current) bar.current.style.transform = `scaleX(${to})`;
      if (wrap.current) wrap.current.style.opacity = shown ? "1" : "0";
    };
    const finish = () => {
      if (!timer) return;
      window.clearInterval(timer);
      timer = 0;
      form = null;
      draw(1, true);
      hide = window.setTimeout(() => draw(0, false), 220);
    };
    finishRef.current = finish;

    const start = (sent: HTMLFormElement | null) => {
      window.clearTimeout(hide);
      window.clearInterval(timer);
      startedAt = Date.now();
      from = window.location.href;
      form = sent;
      seenBusy = false;
      draw(0.08, true);
      timer = window.setInterval(() => {
        // Abandoned, or slower than anyone will wait for. Stop pretending.
        if (Date.now() - startedAt > MAX_VISIBLE_MS || window.location.href !== from) return finish();
        if (form) {
          const busy = form.isConnected && !!form.querySelector('[aria-busy="true"]');
          if (busy) seenBusy = true;
          else if (seenBusy) return finish();
        }
        // Ease off as it climbs, so a slow page still looks like it is moving.
        if (share < 0.9) draw(share + Math.max(0.006, (0.9 - share) / 14), true);
      }, TICK_MS);
    };

    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const el = (e.target as HTMLElement | null)?.closest?.("a");
      if (!(el instanceof HTMLAnchorElement)) return;
      if (el.target && el.target !== "_self") return;
      if (el.hasAttribute("download")) return;
      const href = el.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("http")) return;
      // Same page (a jump link or a no-op), nothing is loading.
      const url = new URL(el.href, window.location.href);
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      start(null);
    }

    // A server-action form post is the other thing that leaves the screen still.
    function onSubmit(e: SubmitEvent) {
      if (e.defaultPrevented) return;
      start(e.target instanceof HTMLFormElement ? e.target : null);
    }

    document.addEventListener("click", onClick, { capture: true });
    document.addEventListener("submit", onSubmit, { capture: true });
    window.addEventListener(RESULT_SHOWN_EVENT, finish);
    return () => {
      document.removeEventListener("click", onClick, { capture: true } as EventListenerOptions);
      document.removeEventListener("submit", onSubmit, { capture: true } as EventListenerOptions);
      window.removeEventListener(RESULT_SHOWN_EVENT, finish);
      finishRef.current = () => {};
      window.clearInterval(timer);
      window.clearTimeout(hide);
    };
  }, []);

  return (
    <div
      ref={wrap}
      // Decorative: the page's own loading skeleton is what a screen reader should
      // announce, and two "loading" announcements per navigation is one too many.
      aria-hidden
      // `top-safe`: just below the status bar in the Android app, where it can be seen.
      className="top-safe pointer-events-none fixed inset-x-0 z-[100] h-0.5 opacity-0 transition-opacity duration-200 print:hidden"
    >
      <div
        ref={bar}
        className="h-full origin-left scale-x-0 bg-brand-500 shadow-[0_0_8px_rgba(10,110,60,0.5)] transition-transform duration-200 ease-out"
      />
    </div>
  );
}
