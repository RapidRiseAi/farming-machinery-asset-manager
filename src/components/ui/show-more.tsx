"use client";

import { useState, type ReactNode } from "react";
import { buttonVariants } from "./button";
import { ChevronDownIcon } from "./icons";
import { cn } from "./cn";

/**
 * A long list on a phone: its first five rows, and one button for the rest (28 Dec 2026, open request 48).
 * The dashboard's attention list ran two screens deep and pushed every other widget under it. On a laptop
 * the whole list shows, scrolling inside its widget, so the button is a phone's only.
 *
 * The rows are the server's own `<li>`s; the hiding is one CSS rule, so nothing jumps when React starts.
 */
export function ShowMore({
  children, more, label, className, region,
}: {
  children: ReactNode;
  /** More rows than fit: false leaves the button out. */
  more: boolean;
  label: string;
  className?: string;
  /** What the list is, for a screen reader: a list that scrolls must be reachable by keyboard. */
  region: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ul
        tabIndex={0}
        aria-label={region}
        className={cn("focus-ring", className, more && !open && "max-lg:[&>li:nth-child(n+6)]:hidden")}
      >
        {children}
      </ul>
      {more && !open ? (
        <button type="button" onClick={() => setOpen(true)} className={buttonVariants({ variant: "ghost", size: "sm", fullWidth: true, className: "mt-2 lg:hidden" })}>
          {label} <ChevronDownIcon aria-hidden className="text-base" />
        </button>
      ) : null}
    </div>
  );
}
