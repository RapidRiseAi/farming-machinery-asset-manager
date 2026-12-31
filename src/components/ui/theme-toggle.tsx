"use client";

import { useEffect, useState } from "react";
import { cn } from "./cn";
import { SunIcon, MoonIcon, DeviceIcon } from "./icons";

export type ThemeChoice = "system" | "light" | "dark";
const ORDER: ThemeChoice[] = ["system", "light", "dark"];
const STORAGE_KEY = "fleetwise:theme";

/**
 * Light, dark, or follow the device.
 *
 * The palette's FLEETWISE Black is a sanctioned brand ground, so the dark theme is an
 * on-brand treatment rather than an inversion. It matters for this product specifically,
 * whose users are in a workshop at night and a cab at noon.
 *
 * Three states, not two. "Match device" is the default and the one most people should stay
 * on; an explicit choice is stamped as `data-theme` on <html>, which the token blocks in
 * globals.css honour in BOTH directions, so an explicit light choice beats a dark OS and
 * the other way round.
 *
 * == Why the label is stacked rather than swapped =============================
 * The three words are different lengths, in both languages, so a button that simply
 * swapped its text changed width every time it was pressed: the control jumped under the
 * finger that had just pressed it, and anything to its right shifted with it. Reported
 * from the live site.
 *
 * All three labels are rendered, one per grid cell of a single-cell grid, so they occupy
 * the same space. The inactive two are `invisible`, which keeps their width without
 * showing them or reading them out. The button is therefore as wide as the longest word it
 * can ever show, in whatever language is loaded, and it never moves again. An explicit
 * `min-w` would have been a guess that Afrikaans breaks.
 *
 * The label is always visible: this project forbids icon-only controls, and a lone sun
 * glyph is exactly the kind of thing that reads as decoration.
 */
export function ThemeToggle({
  label,
  labels,
  className,
  variant = "cycle",
}: {
  /** Accessible name for the control as a whole, e.g. "Appearance". */
  label: string;
  /** Visible word for each state, already translated. */
  labels: Record<ThemeChoice, string>;
  className?: string;
  /**
   * `cycle` (default) is the compact one-button shortcut for menus: each press moves to
   * the next state. `segmented` shows all three side by side with the current one
   * pressed, so nobody has to tap through to find out what the options are. Use it
   * wherever there is room, such as the preferences page.
   */
  variant?: "cycle" | "segmented";
}) {
  // Start on "system" and correct after mount: the server cannot know what is in this
  // browser's localStorage, and rendering a guess would mismatch on hydration.
  const [choice, setChoice] = useState<ThemeChoice>("system");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {
      // Storage blocked (private window, locked-down machine). Follow the OS.
    }
    if (stored === "light" || stored === "dark") setChoice(stored);
    setReady(true);
  }, []);

  function apply(next: ThemeChoice) {
    setChoice(next);
    const root = document.documentElement;
    if (next === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", next);
    try {
      if (next === "system") localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // A choice that cannot be remembered still applies for this session.
    }
  }

  const shown: ThemeChoice = ready ? choice : "system";
  const Icon = shown === "dark" ? MoonIcon : shown === "light" ? SunIcon : DeviceIcon;

  if (variant === "segmented") {
    const icons: Record<ThemeChoice, typeof SunIcon> = { system: DeviceIcon, light: SunIcon, dark: MoonIcon };
    return (
      <div
        role="group"
        aria-label={label}
        className={cn("grid w-full grid-cols-3 gap-1 rounded-xl bg-sand-100 p-1 sm:inline-flex sm:w-auto", className)}
      >
        {ORDER.map((c) => {
          const I = icons[c];
          const pressed = ready && c === shown;
          return (
            <button
              key={c}
              type="button"
              aria-pressed={pressed}
              onClick={() => apply(c)}
              className={cn(
                "focus-ring inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium transition-colors sm:min-h-[40px] sm:px-3",
                pressed ? "bg-surface text-ink shadow-xs ring-1 ring-sand-200 dark:bg-edge-mid" : "text-ink-muted hover:text-ink",
              )}
            >
              <I className="shrink-0 text-base" aria-hidden />
              {labels[c]}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => apply(ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length])}
      aria-label={`${label}: ${labels[shown]}`}
      // Until the stored choice is read, the button's word could be wrong. Say nothing to
      // a screen reader rather than something false.
      aria-live="polite"
      className={cn(
        // The kit's quiet key (5 Dec 2026): it wore the heavy 3:1 control border.
        "focus-ring inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-edge-mid shadow-xs",
        "bg-surface px-3.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-hover",
        "sm:min-h-[40px]",
        className,
      )}
    >
      <Icon className="shrink-0 text-base text-ink-muted" aria-hidden />
      {/* One grid cell, three labels in it. The two that are not current keep their width
          and show nothing, which is what stops the button resizing. `aria-hidden` on them
          so the accessible name stays one word rather than three. */}
      <span className="grid">
        {ORDER.map((c) => (
          <span
            key={c}
            aria-hidden={c !== shown}
            className={cn(
              "col-start-1 row-start-1 whitespace-nowrap text-center",
              c === shown ? "visible" : "invisible",
            )}
          >
            {labels[c]}
          </span>
        ))}
      </span>
    </button>
  );
}
