import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * A quick-action tile, as banking and fuel apps lay out their main actions (founder, 16 Dec 2026:
 * the fuel and parts pages felt "cluttered" and "unfamiliar", with a label running out of its
 * button). Every tile has the same size, an icon in a soft square, a short label and one line on
 * what it records, so a row of four reads at a glance and long words wrap instead of spilling.
 * The main job of the page is the one filled tile.
 *
 * No "use client": a Server Component builds tiles that are links (actionTileClass on a Link),
 * and DialogForm builds the ones that open a dialog.
 */
export function actionTileClass(primary: boolean, extra?: string): string {
  return cn(
    "focus-ring group flex min-h-[96px] w-full min-w-0 flex-col items-start justify-between gap-2.5 rounded-2xl border p-3.5 text-left shadow-xs transition-colors active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50",
    primary
      ? "border-transparent bg-brand-600 text-white hover:bg-brand-700"
      : "border-edge-soft bg-surface text-ink hover:border-brand-300 hover:bg-brand-tint/40",
    extra,
  );
}

export function ActionTileBody({ icon, label, hint, primary }: { icon?: ReactNode; label: ReactNode; hint?: ReactNode; primary: boolean }) {
  return (
    <>
      {icon ? (
        <span
          aria-hidden
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-xl text-xl",
            primary ? "bg-white/15 text-white" : "bg-brand-tint text-brand-ink",
          )}
        >
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="break-words text-sm font-semibold leading-5">{label}</span>
        {hint ? <span className={cn("break-words text-xs leading-4", primary ? "text-white/80" : "text-ink-muted")}>{hint}</span> : null}
      </span>
    </>
  );
}
