import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightIcon } from "./icons";
import { cn } from "./cn";

/**
 * The actions on a working page, sorted by KIND so each kind looks like what it does
 * (founder, 12 December 2026: "different types of buttons for different types of actions").
 *
 *   primary  the one thing people come here to do: a filled green button, full width on a phone.
 *   record   other things to write down (came in, went out, counted): outlined, with an icon,
 *            two to a row on a phone.
 *   setup    changes to how the page is set up (add a tank, add a part, edit questions):
 *            quiet, smaller, below the record buttons.
 *   goTo     a different page about the same work: a link chip with an arrow (GoToLinks).
 *
 * Buttons are passed in built (a DialogForm trigger, a Link with buttonVariants): this only
 * places them, so the dialogs keep their own state and the page its own rules.
 */
export function ActionBar({
  primary,
  record = [],
  setup = [],
  goTo,
  className,
  tiles = false,
}: {
  primary?: ReactNode;
  record?: ReactNode[];
  setup?: ReactNode[];
  goTo?: ReactNode;
  className?: string;
  /** The main and record actions are tiles (DialogForm triggerLook="tile"): one even grid,
   *  two across on a phone, four on a computer (16 Dec 2026). */
  tiles?: boolean;
}) {
  const recordItems = record.filter(Boolean);
  const setupItems = setup.filter(Boolean);
  if (!primary && !recordItems.length && !setupItems.length && !goTo) return null;
  return (
    <section className={cn("flex flex-col gap-3", className)} data-action-bar="">
      {tiles && (primary || recordItems.length) ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4" data-action-kind="tiles">
          {primary ? <div className="contents" data-action-kind="primary">{primary}</div> : null}
          {recordItems.map((item, i) => <div key={i} className="contents">{item}</div>)}
        </div>
      ) : primary || recordItems.length ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {primary ? <div className="[&>*]:w-full sm:[&>*]:w-auto" data-action-kind="primary">{primary}</div> : null}
          {recordItems.length ? (
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap [&>*]:w-full sm:[&>*]:w-auto" data-action-kind="record">
              {recordItems.map((item, i) => <div key={i} className="contents">{item}</div>)}
            </div>
          ) : null}
        </div>
      ) : null}
      {setupItems.length ? (
        <div className="flex flex-wrap items-center gap-2" data-action-kind="setup">
          {setupItems.map((item, i) => <div key={i} className="contents">{item}</div>)}
        </div>
      ) : null}
      {goTo}
    </section>
  );
}

export type GoToLink = { href: string; label: string };

/**
 * "Go to" chips: the next place a person usually needs from here, one tap away (the founder's
 * "smart buttons for if someone gets lost": from a vehicle's service list to the parts on the
 * shelf, from parts to the job cards waiting for them). Always links, never actions.
 */
export function GoToLinks({ label, links, className }: { label: string; links: GoToLink[]; className?: string }) {
  if (!links.length) return null;
  return (
    <nav aria-label={label} className={cn("flex flex-wrap items-center gap-2", className)} data-go-to="">
      <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className="focus-ring inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-brand-200 bg-brand-tint/40 px-3.5 text-sm font-medium text-brand-ink hover:bg-brand-tint"
        >
          {link.label}
          <ArrowRightIcon className="text-base" aria-hidden />
        </Link>
      ))}
    </nav>
  );
}
