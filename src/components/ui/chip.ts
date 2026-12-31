import { cn } from "./cn";

/**
 * One choice of several as a pill: a period, a kind of job, a filter. The chosen one is pale green with a green edge and
 * heavier words, the same on every screen (29 Dec 2026, open request 48: it was black in four places, solid green in
 * three and pale green in six). Say which one is chosen for a screen reader too: `aria-pressed` on a button,
 * `aria-current` on a link, a real radio inside a label. No "use client": links, buttons and labels alike wear it.
 *
 * For two or three views of one screen use the bar in segmented.ts; for something to DO, a button.
 */
export function chipClass(on: boolean, extra?: string): string {
  return cn(
    "focus-ring inline-flex min-h-[44px] max-w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border px-4 text-sm transition-colors active:translate-y-px sm:min-h-[40px]",
    on ? "border-brand-600 bg-brand-tint font-semibold text-brand-ink" : "border-sand-300 bg-surface font-medium text-ink hover:bg-surface-hover",
    extra,
  );
}

/** How many are behind a choice. */
export function chipCountClass(on: boolean): string {
  return cn("tabular-nums", on ? "text-brand-ink" : "text-ink-muted");
}
