"use client";

import { useRef, type ReactNode } from "react";

import { cn } from "@/components/ui/cn";

/**
 * A map screen the way a phone's maps app is laid out (27 Dec 2026, the founder: "the drivers' map
 * and planning, all the location related pages, simplified, upgraded, better looking and easier to
 * use"). Shared by the map and Plan a route, so both feel like the same app:
 *
 *   phone ....... the map fills the screen between the top bar and the tab bar; what to search or
 *                 filter floats over its top; everything else is in a sheet at the bottom that the
 *                 person pulls up (half, nearly all) or lets down (a peek), as in Google Maps.
 *   laptop ...... the sheet is a panel on the left and the map fills the rest.
 *
 * The parent owns the map (its holder div comes in as `map`) and the sheet's size, so a tap on the
 * map can bring the sheet down to show a vehicle's card, and a list can lift it.
 */
export type SheetSize = "peek" | "half" | "full";

const ORDER: SheetSize[] = ["peek", "half", "full"];

/** How tall the sheet is on a phone; the map always ends just under a peeking sheet. */
const HEIGHT: Record<SheetSize, string> = {
  peek: "var(--sheet-peek)",
  half: "52%",
  full: "calc(100% - 4.75rem)",
};

export function MapScreen({
  map,
  top,
  sheet,
  size,
  onSize,
  labels,
  topIn = "map",
  className,
}: {
  /** The map's holder: a div the map library draws into, sized to fill. */
  map: ReactNode;
  /** Floats over the top of the map (search, filters). Its own children take pointer events. */
  top?: ReactNode;
  sheet: ReactNode;
  size: SheetSize;
  onSize: (size: SheetSize) => void;
  labels: { grow: string; shrink: string };
  /** Where `top` goes on a laptop: over the map (filters), or at the head of the panel (the planner's boxes). */
  topIn?: "map" | "panel";
  className?: string;
}) {
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const step = (by: 1 | -1) => {
    const next = ORDER[Math.min(ORDER.length - 1, Math.max(0, ORDER.indexOf(size) + by))];
    if (next !== size) onSize(next);
  };

  return (
    <div
      data-map-screen
      className={cn(
        // Edge to edge on a phone: out of the page's padding, down to the tab bar.
        "map-screen relative -mx-4 overflow-hidden bg-sand-100 sm:-mx-6",
        "lg:mx-0 lg:grid lg:grid-cols-[400px_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-4 lg:overflow-visible lg:bg-transparent",
        className,
      )}
    >
      {/* == The map ================================================================================== */}
      <div className="absolute inset-x-0 top-0 bottom-[calc(var(--sheet-peek)_-_1.5rem)] lg:relative lg:inset-auto lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-full lg:overflow-hidden lg:rounded-2xl lg:border lg:border-sand-200">
        <div className="absolute inset-0">{map}</div>
      </div>

      {/* == What floats over the top of the map (on a laptop: over the map, or the panel's head) ====== */}
      {top ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 z-[4] flex flex-col gap-2 p-3 [&>*]:pointer-events-auto",
            topIn === "panel"
              ? "lg:pointer-events-auto lg:static lg:col-start-1 lg:row-start-1 lg:p-0"
              : "lg:left-[416px] lg:max-w-xl",
          )}
        >
          {top}
        </div>
      ) : null}

      {/* == The sheet ================================================================================= */}
      <section
        data-sheet={size}
        style={{ ["--sheet-h" as string]: HEIGHT[size] }}
        className={cn(
          "absolute inset-x-0 bottom-0 z-[3] flex h-[var(--sheet-h)] flex-col rounded-t-3xl border-t border-sand-200 bg-surface",
          "shadow-[0_-10px_30px_-12px_rgba(0,0,0,0.25)] transition-[height] duration-200 ease-out motion-reduce:transition-none",
          "lg:static lg:col-start-1 lg:h-full lg:rounded-2xl lg:border lg:shadow-card lg:transition-none",
          top && topIn === "panel" ? "lg:row-start-2" : "lg:row-span-2 lg:row-start-1",
        )}
      >
        {/* The handle: tap to lift or let down, or drag it. Phones only; the panel on a laptop is
            always open. */}
        <button
          type="button"
          aria-label={size === "full" ? labels.shrink : labels.grow}
          aria-expanded={size !== "peek"}
          onPointerDown={(e) => {
            drag.current = { y: e.clientY, moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.moved || Math.abs(e.clientY - d.y) < 24) return;
            d.moved = true;
            step(e.clientY < d.y ? 1 : -1);
          }}
          onPointerUp={() => {
            const d = drag.current;
            drag.current = null;
            if (d && !d.moved) onSize(size === "full" ? "half" : size === "half" ? "full" : "half");
          }}
          onPointerCancel={() => { drag.current = null; }}
          className="focus-ring relative -mb-4 flex h-11 w-full shrink-0 touch-none items-start justify-center rounded-t-3xl pt-2.5 lg:hidden"
        >
          <span aria-hidden className="h-1.5 w-11 rounded-full bg-sand-300" />
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 lg:p-4">{sheet}</div>
      </section>
    </div>
  );
}

/**
 * A map screen's own name. On a phone the map is the screen, so the page title is a label floating
 * over it ("pill", as a maps app names a place), a slim row above it ("bar", with a way back), or
 * spoken only ("hidden", where the search box says what the screen is for); on a laptop the page
 * keeps its ordinary title and this is not shown.
 */
export function MapScreenTitle({ children, variant }: { children: ReactNode; variant: "pill" | "bar" | "hidden" }) {
  if (variant === "hidden") return <h1 className="sr-only lg:hidden">{children}</h1>;
  if (variant === "bar") return <h1 className="min-w-0 truncate text-sm font-semibold text-ink">{children}</h1>;
  return (
    <h1 className="w-fit rounded-full border border-sand-200 bg-surface/95 px-4 py-2 text-base font-bold text-ink shadow-md backdrop-blur">
      {children}
    </h1>
  );
}

/**
 * How much of a phone's map a sheet of this size hides, in pixels, so a map fitted to a route keeps
 * the route in the part still showing (27 Dec 2026: the sheet rose to show the routes and covered
 * where they end). The map ends under a peeking sheet, less its rounded 1.5rem; nothing is hidden on a
 * laptop, where the sheet is a panel beside the map.
 */
export function sheetCoverPx(screen: Element | null | undefined, size: SheetSize): number {
  if (!screen || typeof window === "undefined" || window.matchMedia("(min-width: 1024px)").matches) return 0;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const peek = (parseFloat(getComputedStyle(screen).getPropertyValue("--sheet-peek")) || 13.5) * rem;
  const height = screen.clientHeight;
  const sheet = size === "peek" ? peek : size === "half" ? height * 0.52 : height - 4.75 * rem;
  return Math.max(0, Math.round(sheet - (peek - 1.5 * rem)));
}
