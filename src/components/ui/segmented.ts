import { cn } from "./cn";

/**
 * A segmented switch, as on every phone's settings: a sunken bar with the chosen choice as a white
 * key (5 Dec 2026, the vehicle list's Fleet assets and Support equipment). One look for every
 * switch between views of one screen (27 Dec 2026): the vehicle list, the map's lists, the offline
 * app's screens. No "use client": links and buttons alike wear it.
 */
export function segmentedBarClass(extra?: string): string {
  return cn("flex w-full gap-0.5 rounded-xl bg-sand-100 p-1", extra);
}

export function segmentClass(on: boolean, extra?: string): string {
  return cn(
    "focus-ring inline-flex min-h-[48px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm transition-colors sm:min-h-[36px]",
    on ? "bg-surface font-semibold text-ink shadow-xs ring-1 ring-sand-200 dark:bg-sand-200" : "font-medium text-ink-muted hover:text-ink",
    extra,
  );
}

/** The count beside a choice's name. */
export function segmentCountClass(on: boolean): string {
  return cn("tabular-nums", on ? "text-ink-muted" : "text-ink-subtle");
}
