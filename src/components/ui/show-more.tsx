"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { buttonVariants } from "./button";
import { ChevronDownIcon } from "./icons";
import { cn } from "./cn";

/** Before the first paint in the browser; an effect on the server, where a layout effect only warns. */
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * A long list: its first rows, and one button for the rest (28 Dec 2026, open request 48). On a phone it is five rows:
 * the dashboard's attention list ran two screens deep and pushed every other widget under it. On a laptop the whole list
 * shows, unless it stands in a box of a fixed height (`boxed`): there as many whole rows as fit (a row that does not fit
 * wraps into a second column out of sight, never half of one), and the button lets the list scroll inside its box.
 *
 * The rows are the server's own `<li>`s; the hiding is one CSS rule, so nothing jumps when React starts.
 */
export function ShowMore({
  children, more, label, className, region, boxed = false,
}: {
  children: ReactNode;
  /** More than a phone's five rows. */
  more: boolean;
  label: string;
  className?: string;
  /** What the list is, for a screen reader: a list that scrolls must be reachable by keyboard. */
  region: string;
  /** In a box of a fixed height on a laptop, such as a dashboard's widget. */
  boxed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // Whether some rows went out of sight in the box; assumed when a phone has more too, until it is measured.
  const [hidden, setHidden] = useState(boxed && more);
  useBeforePaint(() => {
    const el = list.current;
    if (!boxed || open || !el) return;
    const look = () => setHidden(el.scrollWidth > el.clientWidth + 1);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, [boxed, open]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ul
        ref={list}
        tabIndex={0}
        aria-label={region}
        className={cn(
          "focus-ring", className, more && !open && "max-lg:[&>li:nth-child(n+6)]:hidden",
          boxed && (open ? "lg:overflow-y-auto" : "overflow-hidden lg:flex-wrap lg:content-start"),
        )}
      >
        {children}
      </ul>
      {(more || hidden) && !open ? (
        <button type="button" onClick={() => setOpen(true)} className={buttonVariants({ variant: "ghost", size: "sm", fullWidth: true, className: cn("mt-2 shrink-0", !more && "max-lg:hidden", !hidden && "lg:hidden") })}>
          {label} <ChevronDownIcon aria-hidden className="text-base" />
        </button>
      ) : null}
    </div>
  );
}
