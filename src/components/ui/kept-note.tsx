"use client";

import { Button } from "./button";
import { cn } from "./cn";
import { useUiWords } from "./ui-words";

/**
 * "Not saved yet. What you filled in is still here." with one button to begin again: the same on a form that was closed by
 * accident (ui/dialog-form.tsx) and on a checklist the phone closed halfway.
 */
export function KeptNote({ onStartOver, more, className }: {
  onStartOver: () => void;
  /** What could not be kept, in a sentence of its own. */
  more?: string;
  className?: string;
}) {
  const words = useUiWords();
  if (!words.kept) return null;
  return (
    <div
      role="status"
      className={cn("flex items-center justify-between gap-3 border-callout-info-edge bg-callout-info-bg px-5 py-2.5 text-sm text-callout-info-ink", className)}
    >
      <span className="min-w-0">{more ? `${words.kept} ${more}` : words.kept}</span>
      <Button type="button" variant="secondary" size="sm" className="shrink-0" onClick={onStartOver}>
        {words.startOver}
      </Button>
    </div>
  );
}
