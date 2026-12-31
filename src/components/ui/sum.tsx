import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * A short sum: its parts, one a line, and what they come to under one unbroken rule.
 *
 *   <Sum className="sm:max-w-xs">
 *     <SumRow label={t("doc.subtotal", locale)}>{rands(subtotal)}</SumRow>
 *     <SumRow label={t("doc.vat", locale)}>{rands(vat)}</SumRow>
 *     <SumRow total label={t("doc.total", locale)}>{rands(total)}</SumRow>
 *   </Sum>
 *
 * Every money screen drew its own as a grid of loose names and amounts (30 Dec 2026, open request 48), so the rule over
 * the total was two short lines with a gap between them, and no two screens spaced or weighted theirs the same.
 */
export function Sum({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("flex flex-col gap-1.5 text-sm", className)}>{children}</dl>;
}

export type SumRowProps = {
  label: ReactNode;
  /** The amount, already written out (`rands`, `lessRands` for what comes off). */
  children: ReactNode;
  /** What the lines above it come to: under a rule, and the largest. */
  total?: boolean;
  /** A figure on the way that people look for (the VAT, still owed). */
  strong?: boolean;
  /** An "of which" under the line above it. */
  quiet?: boolean;
  tone?: "ok" | "due" | "overdue";
  className?: string;
};

const TONE = { ok: "text-status-ok", due: "text-status-due", overdue: "text-status-overdue" };

export function SumRow({ label, children, total = false, strong = false, quiet = false, tone, className }: SumRowProps) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4", total && "mt-1 border-t border-sand-200 pt-2.5", quiet && "pl-4 text-xs", className)}>
      <dt className={cn("min-w-0", total || strong ? "font-semibold text-ink" : "text-ink-muted")}>{label}</dt>
      <dd className={cn("shrink-0 text-right tabular-nums", total ? "text-base font-bold" : strong ? "font-semibold" : "", tone ? TONE[tone] : quiet ? "text-ink-muted" : "text-ink")}>
        {children}
      </dd>
    </div>
  );
}
