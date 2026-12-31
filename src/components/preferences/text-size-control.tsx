"use client";

import { useEffect, useState } from "react";
import { cn } from "@/components/ui/cn";
import { segmentClass, segmentedBarClass } from "@/components/ui/segmented";
import { TEXT_SIZE_KEY, TEXT_SIZES, type TextSize } from "./text-size";

/**
 * Smaller, Standard, Large or Largest text on THIS device (Smaller added 3 Dec 2026).
 *
 * For reading a phone in the sun or without reading glasses. It sets `data-text` on
 * <html>, which globals.css maps to a larger root font size, so every rem-based size
 * in the type scale grows together. Pinch zoom still works on top of it. The 48px touch
 * floors are px, so they stay floors rather than growing.
 *
 * Stored in localStorage like the theme, and applied before paint by the root layout's
 * head script, so there is no flash of small text on a cold load.
 */
export function TextSizeControl({
  label,
  labels,
  className,
  compact = false,
}: {
  label: string;
  labels: Record<TextSize, string>;
  className?: string;
  /** Just the sample letters, each named for a screen reader: for the account menu. */
  compact?: boolean;
}) {
  const [size, setSize] = useState<TextSize>("normal");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(TEXT_SIZE_KEY);
    } catch {
      // Storage blocked: the standard size, which is what the page already shows.
    }
    if (stored === "small" || stored === "large" || stored === "larger") setSize(stored);
    setReady(true);
  }, []);

  function apply(next: TextSize) {
    setSize(next);
    const root = document.documentElement;
    if (next === "normal") root.removeAttribute("data-text");
    else root.setAttribute("data-text", next);
    try {
      if (next === "normal") localStorage.removeItem(TEXT_SIZE_KEY);
      else localStorage.setItem(TEXT_SIZE_KEY, next);
    } catch {
      // Applies for this visit even if it cannot be remembered.
    }
  }

  return (
    <div
      role="group"
      aria-label={label}
      className={compact ? cn("inline-flex max-w-full gap-1 rounded-lg border border-edge bg-surface-sunken p-1", className) : segmentedBarClass(className)}
    >
      {TEXT_SIZES.map((s, i) => {
        const pressed = ready && s === size;
        return (
          <button
            key={s}
            type="button"
            aria-pressed={pressed}
            aria-label={compact ? labels[s] : undefined}
            onClick={() => apply(s)}
            className={
              compact
                ? cn(
                    "focus-ring inline-flex min-h-[48px] min-w-[44px] items-center justify-center rounded-md px-2 font-medium transition-colors sm:min-h-[40px]",
                    pressed ? "bg-surface text-ink shadow-xs" : "text-ink-muted hover:text-ink",
                  )
                : segmentClass(pressed, "flex-col !gap-0 !px-1 py-1")
            }
          >
            {/* A sample "A" at each step, so the choice shows its own size. */}
            <span aria-hidden className={cn("flex h-7 items-center font-semibold leading-none", ["text-xs", "text-sm", "text-base", "text-lg"][i] ?? "text-lg")}>
              A
            </span>
            {compact ? null : <span className="text-xs">{labels[s]}</span>}
          </button>
        );
      })}
    </div>
  );
}
