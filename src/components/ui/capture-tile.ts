import { cn } from "./cn";

/**
 * A way to add a photo, a voice note or a place to a form: the icon above its words, so two or four stand side by side
 * on a phone and "Choose a photo" still fits (reporting a problem, a checklist's photo question). No "use client": a
 * `<label>` around a file input and a `<button>` alike wear it.
 */
export function captureTileClass(state: "idle" | "added" | "recording" = "idle", extra?: string): string {
  return cn(
    "focus-ring flex min-h-[64px] min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border px-1.5 py-2 text-center text-sm font-medium leading-tight focus-within:ring-2 focus-within:ring-brand-600",
    state === "added"
      ? "border-brand-600 bg-brand-tint text-brand-ink"
      : state === "recording"
        ? "border-status-overdue bg-callout-danger-bg text-status-overdue"
        : "border-sand-300 text-sand-700 hover:bg-sand-50",
    extra,
  );
}
