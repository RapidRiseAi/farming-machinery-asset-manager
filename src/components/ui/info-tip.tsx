"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { InfoIcon } from "./icons";
import { cn } from "./cn";

/**
 * An ⓘ that shows a short explanation when tapped, and hides it on a second tap, a tap
 * elsewhere or Escape (3 Dec 2026). It replaces the explanatory paragraphs that sat under page
 * titles and on cards: a phone screen goes to what the person came to do, and the explanation
 * is one tap away when they want it.
 *
 * A toggletip, not a hover tooltip: touch screens have no hover. Only for what is nice to know.
 * Anything a person needs to finish the task stays on the screen (NN/g: tooltips must not carry
 * information vital to the task), so field hints in forms are not moved here.
 *
 * The icon is small; the tap area around it is the full 44px.
 */
export function InfoTip({
  children,
  label,
  className,
}: {
  /** The explanation. Short: one to three sentences. */
  children: ReactNode;
  /** What the button says to a screen reader; "More information" in the page's language by default. */
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);
  const [fallbackLabel, setFallbackLabel] = useState("More information");
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!label && document.documentElement.lang.startsWith("af")) setFallbackLabel("Meer inligting");
  }, [label]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const toggle = () => {
    // Open towards the side with room: an icon at the right edge opens leftwards.
    const r = button.current?.getBoundingClientRect();
    if (r) setAlignEnd(r.left > window.innerWidth / 2);
    setOpen((o) => !o);
  };

  return (
    <span ref={wrap} className={cn("relative inline-flex align-middle", className)}>
      <button
        ref={button}
        type="button"
        aria-label={label ?? fallbackLabel}
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        className="focus-ring -m-2.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink-muted hover:text-ink"
      >
        <InfoIcon className="text-lg" aria-hidden />
      </button>
      <span
        id={id}
        role="note"
        hidden={!open}
        className={cn(
          "absolute top-full z-50 mt-2 w-[min(18rem,calc(100vw-2rem))] whitespace-normal text-wrap rounded-xl border border-edge-soft bg-surface p-3 text-left text-sm font-normal normal-case leading-relaxed tracking-normal text-ink shadow-pop",
          alignEnd ? "right-0" : "left-0",
        )}
      >
        {children}
      </span>
    </span>
  );
}
