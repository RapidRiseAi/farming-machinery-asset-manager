import type { ReactNode } from "react";
import { cn } from "./cn";
import { keepWords } from "./keep-words";

/**
 * Label-and-value rows: what a thing IS, rather than a box to type it into.
 *
 * == Why a screen needs this at all ===========================================
 * `/settings` could not answer "what is this farm configured to do?". It rendered
 * twenty-two input boxes, so reading a setting meant reading the current contents of a
 * text field, and there is no glance that takes that in. Worse, an input box is an
 * invitation: the page looked like work outstanding rather than a record of decisions
 * already made.
 *
 * A settings page, a supplier, a machine's identity: all of them are mostly READ, and
 * occasionally edited. So the page states them, and an `Edit` button opens the fields
 * for one group at a time. The number of things on screen drops by about two thirds and
 * nothing is lost, because a value you can read is strictly more informative than the
 * same value inside a control.
 *
 * `<dl>` and not a table, deliberately: these are name/value pairs, not rows of a
 * dataset, and a screen reader announces them as pairs. On a phone the value sits under
 * its label, two short facts abreast (globals.css, `dl[data-facts]`); from `sm` up a pair
 * shares a line, which is where the compactness comes from.
 */

export type FactProps = {
  label: ReactNode;
  /** The value. Pass a `<Badge>` or a formatted amount, not a form control. */
  value: ReactNode;
  /** One short line under the value, for a unit or a caveat. */
  hint?: ReactNode;
  /** Dim the value when nothing is set, so "not set" does not read as data. */
  muted?: boolean;
  /** Give it the phone's whole width. Longer text does already. */
  wide?: boolean;
};

const textLength = (n: ReactNode) => (typeof n === "string" || typeof n === "number" ? String(n).length : 0);

export function Fact({ label, value, hint, muted = false, wide = false }: FactProps) {
  const long = wide || textLength(value) > 20 || textLength(label) > 24 || textLength(hint) > 26;
  return (
    <div data-fact={long ? "long" : "short"} className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4 sm:py-2">
      <dt className="text-sm text-ink-muted sm:max-w-[50%] sm:shrink-0">{label}</dt>
      <dd
        className={cn(
          "min-w-0 break-words text-sm font-medium sm:text-right",
          muted ? "text-ink-muted" : "text-ink",
        )}
      >
        {keepWords(value)}
        {hint ? <span className="block text-xs font-normal text-ink-muted">{keepWords(hint)}</span> : null}
      </dd>
    </div>
  );
}

export function FactList({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <dl data-facts="" className={cn("sm:divide-y sm:divide-edge-soft", className)}>{children}</dl>;
}
