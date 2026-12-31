import type { ReactNode } from "react";
import { ChevronDownIcon } from "./icons";
import { cn } from "./cn";

/**
 * Secondary content, collapsed until asked for.
 *
 * == Why this exists as a component ==========================================
 * Thirteen pages had grown their own `<details>`, and they had grown apart: three
 * distinct treatments were in the tree at once, a `rounded-2xl` card with a rotating
 * chevron on `/tyres` and `/incidents`, a bare `text-xs` link on `/fines`, a
 * `min-h-[2.75rem]` inline summary on `/suppliers`. Same control, same job, three
 * looks, so nothing taught you what a collapsed thing looks like on this product.
 *
 * == Why native `<details>` and not a client component =======================
 * It needs no JavaScript, which keeps it usable on the first paint and inside a
 * server-rendered page with no client boundary at all, and the browser gives the
 * correct semantics and keyboard behaviour for free. `DialogForm` is the client
 * component for CAPTURE; this is for READING, where a dialog would be the wrong
 * shape: history, breakdowns, reference tables, the detail under a summary figure.
 *
 * Rule of thumb, stated so the next person does not have to guess:
 *   · fields to fill in         → `DialogForm`
 *   · actions on one row        → `ActionMenu`
 *   · more detail to read       → `Disclosure`
 */

export type DisclosureProps = {
  /** For a link that leads here. The browser does not open a closed fold for an address: give the page a reason to (`defaultOpen`). */
  id?: string;
  summary: ReactNode;
  /** Right-aligned in the summary row, e.g. a count or a total. */
  meta?: ReactNode;
  /** `card` stands alone on the page; `inline` sits inside one. */
  variant?: "card" | "inline";
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
};

export function Disclosure({
  id,
  summary,
  meta,
  variant = "card",
  defaultOpen = false,
  children,
  className,
}: DisclosureProps) {
  const card = variant === "card";
  return (
    <details
      id={id}
      open={defaultOpen}
      data-card={card ? "" : undefined}
      className={cn(
        "group",
        card && "rounded-2xl border border-sand-200 bg-surface shadow-xs",
        id && "scroll-mt-20",
        className,
      )}
    >
      <summary
        className={cn(
          // `list-none` plus the webkit pseudo-element: Safari keeps drawing its own
          // triangle from `::-webkit-details-marker` even once `list-style` is gone,
          // so the row rendered with two arrows on iOS.
          "focus-ring flex cursor-pointer list-none items-center justify-between gap-3",
          "[&::-webkit-details-marker]:hidden",
          // The inline one (a dialog's More details) is a button with an edge, not green words
          // (28 Dec 2026, open request 46: "actual buttons").
          card ? "p-4 sm:p-5" : "min-h-[48px] rounded-xl border border-edge-soft bg-surface px-3.5 py-2 shadow-xs hover:bg-surface-hover sm:min-h-[40px]",
        )}
      >
        <span className={cn("min-w-0", card ? "section-mark font-bold tracking-tight text-ink sm:text-lg" : "text-sm font-semibold text-ink")}>
          {summary}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {meta ? <span className="text-sm text-sand-600">{meta}</span> : null}
          <ChevronDownIcon className="shrink-0 text-sand-500 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className={cn(card ? "px-4 pb-4 sm:px-5 sm:pb-5" : "px-1 pb-2 pt-3")}>{children}</div>
    </details>
  );
}

/**
 * Several folds as one list: a set of questions, a set of rules. One surface with hairlines between them, instead of a
 * column of separate cards each with its own edge and shadow (28 Dec 2026, open request 48).
 */
export function DisclosureList({ children }: { children: ReactNode }) {
  return (
    <div
      data-card=""
      className="divide-y divide-edge-soft overflow-hidden rounded-2xl border border-sand-200 bg-surface shadow-xs [&>details]:rounded-none [&>details]:border-x-0 [&>details]:border-b-0 [&>details]:border-edge-soft [&>details]:shadow-none [&>details:first-child]:border-t-0 [&_summary_.section-mark]:pl-0 [&_summary_.section-mark]:text-base [&_summary_.section-mark]:font-semibold [&_summary_.section-mark]:before:hidden"
    >
      {children}
    </div>
  );
}
