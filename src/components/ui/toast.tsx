"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "./cn";
import { CheckIcon, WarningIcon, InfoIcon, CloseIcon } from "./icons";
import type { FlashTone } from "./flash";

const TONES: Record<FlashTone, { mark: string; icon: ReactNode }> = {
  success: { mark: "bg-callout-ok-bg text-callout-ok-ink", icon: <CheckIcon /> },
  error: { mark: "bg-callout-danger-bg text-callout-danger-ink", icon: <WarningIcon /> },
  warning: { mark: "bg-callout-warn-bg text-callout-warn-ink", icon: <WarningIcon /> },
  info: { mark: "bg-callout-info-bg text-callout-info-ink", icon: <InfoIcon /> },
};

export type ToastProps = {
  message: ReactNode;
  tone?: FlashTone;
  /** Auto-dismiss after N ms (0 = never). Default 4000. */
  duration?: number;
  /**
   * The dismiss button's word, translated: `t("ui.dismiss", locale)`. Required, so no
   * caller can fall back to an English default on an Afrikaans screen.
   */
  closeLabel: string;
  onDismissed?: () => void;
  className?: string;
};

/**
 * Dismissible, auto-hiding transient alert. Client component. Mount it when you
 * want a self-clearing confirmation; for a persistent server-rendered banner use
 * `Flash`.
 *
 * A white card that floats over the page, its tone in the round mark (28 Dec 2026): it wore the
 * tone's own tint edge to edge and a "Dismiss" button as wide as its words. The clock stops while
 * a finger, a pointer or the keyboard is on it, so nobody is hurried off a sentence.
 */
export function Toast({
  message,
  tone = "success",
  duration = 4000,
  closeLabel,
  onDismissed,
  className,
}: ToastProps) {
  const [open, setOpen] = useState(true);
  const [held, setHeld] = useState(false);
  const left = useRef(duration);
  const s = TONES[tone];

  useEffect(() => {
    if (!open) {
      onDismissed?.();
      return;
    }
    if (duration <= 0 || held) return;
    const from = Date.now();
    const id = window.setTimeout(() => setOpen(false), left.current);
    return () => {
      window.clearTimeout(id);
      left.current = Math.max(800, left.current - (Date.now() - from));
    };
  }, [open, held, duration, onDismissed]);

  if (!open) return null;

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocusCapture={() => setHeld(true)}
      onBlurCapture={() => setHeld(false)}
      className={cn(
        "flex animate-toast-in items-center gap-3 rounded-2xl border border-edge-soft bg-surface py-2 pl-3 pr-1.5 text-sm font-medium text-ink shadow-pop",
        className,
      )}
    >
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-full text-lg", s.mark)} aria-hidden>
        {s.icon}
      </span>
      <span className="min-w-0 flex-1 py-1">{message}</span>
      <button
        type="button"
        onClick={() => setOpen(false)}
        aria-label={closeLabel}
        title={closeLabel}
        className="focus-ring grid size-11 shrink-0 place-items-center rounded-full text-lg text-ink-muted hover:bg-surface-hover active:bg-sand-100"
      >
        <CloseIcon />
      </button>
    </div>
  );
}
