import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { ChevronRightIcon } from "./icons";
import { keepWords } from "./keep-words";

/**
 * One entry of a list that opens something, and the list it sits in.
 *
 *   <RowList>
 *     <LinkRow href={...} title={machine} figure={rands(total)} sub={what} badges={<Status />} meta={when} />
 *   </RowList>
 *
 * The whole row is the link and the chevron says so. Seventeen screens each drew their own (28 Dec 2026, open request
 * 48): some cut the words short with "...", some put the state beside them and squeezed a name into half the phone,
 * some drew every row as a box inside a card. Now there is one:
 *
 *   phone    title                     figure  >
 *            sub, up to two lines
 *            [state] meta
 *
 *   laptop   title, sub and meta      [state]      figure  >
 *
 * Nothing is written twice: the same parts move into columns once there is room, so a screen reader hears each once.
 * Leave out what a row has not got; an empty part takes no space. For a row that also has a menu, use `RowHead`.
 */
export function LinkRow({
  href,
  title,
  figure,
  figureNote,
  sub,
  badges,
  meta,
  lead,
  id,
  prefetch,
  className,
}: {
  /** Left out for a row with nothing to open: the same columns, no link and no chevron. */
  href?: string;
  title: ReactNode;
  /** The one number of the row: an amount, a distance. Top right on a phone. */
  figure?: ReactNode;
  /** A word under the figure ("Quote", "2 h 10 min"). */
  figureNote?: ReactNode;
  sub?: ReactNode;
  badges?: ReactNode;
  /** The quiet last line: dates, who. */
  meta?: ReactNode;
  /** A photo, an icon or an unread dot, before the words. */
  lead?: ReactNode;
  id?: string;
  prefetch?: boolean;
  className?: string;
}) {
  const row = "flex min-h-[60px] items-center gap-3 px-4 py-3 sm:px-5";
  const body = (
    <>
        {lead}
        <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-x-4">
          <span className="col-start-1 row-start-1 min-w-0 break-words font-semibold leading-snug text-ink">{typeof title === "string" ? keepWords(title) : title}</span>
          {/* On a phone the word under the figure is level with the line under the title: as one block with the figure
              it pushed that line down and left a hole under the name. */}
          {figure ? (
            <span className="contents text-right tabular-nums sm:col-start-3 sm:row-span-3 sm:row-start-1 sm:block sm:min-w-24 sm:self-center">
              <span className="col-start-2 row-start-1 block font-semibold leading-snug text-ink">{figure}</span>
              {figureNote ? <span className="col-start-2 row-start-2 mt-0.5 block text-xs leading-5 text-ink-muted">{figureNote}</span> : null}
            </span>
          ) : null}
          {sub ? (
            <span className={cn("row-start-2 mt-0.5 line-clamp-2 min-w-0 break-words text-sm text-ink-muted sm:col-span-1", figure && figureNote ? "col-start-1" : "col-span-2")}>{sub}</span>
          ) : null}
          {badges || meta ? (
            <span className="col-span-2 row-start-3 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 sm:contents">
              {badges ? (
                <span className="flex flex-wrap items-center gap-1.5 sm:col-start-2 sm:row-span-3 sm:row-start-1 sm:justify-end sm:self-center">{badges}</span>
              ) : null}
              {meta ? <span className="min-w-0 break-words text-xs text-ink-muted sm:col-start-1 sm:row-start-3 sm:mt-0.5">{meta}</span> : null}
            </span>
          ) : null}
        </span>
    </>
  );
  return (
    <li id={id}>
      {href ? (
        <Link href={href} prefetch={prefetch} className={cn(row, "focus-ring transition-colors hover:bg-surface-hover active:bg-surface-hover", className)}>
          {body}
          <ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle" />
        </Link>
      ) : (
        <div className={cn(row, className)}>{body}</div>
      )}
    </li>
  );
}

/** The rows' own edge, for a list drawn by something else (`ShowMore`). */
export const ROW_SURFACE = "divide-y divide-edge-soft overflow-hidden rounded-2xl border border-sand-200 bg-surface shadow-card";

/**
 * One surface with hairlines between the rows. Inside something that already has an edge: `bare` in a flush Card, and
 * `bleed` in a padded Card or a Disclosure, where the rows reach out to its edges instead of sitting in it as a box.
 */
export function RowList({ children, bare = false, bleed = false, className }: { children: ReactNode; bare?: boolean; bleed?: boolean; className?: string }) {
  return (
    <ul
      className={cn(
        !bare && !bleed ? ROW_SURFACE : "divide-y divide-edge-soft",
        bleed && "-mx-4 overflow-hidden border-t border-edge-soft last:-mb-4 last:rounded-b-2xl sm:-mx-5 sm:last:-mb-5",
        className,
      )}
    >
      {children}
    </ul>
  );
}

/** A heading over a `RowList`, with how many are in it. */
export function ListHeading({ children, count, id }: { children: ReactNode; count?: number; id?: string }) {
  return (
    <h2 id={id} className="section-mark text-base font-bold tracking-tight text-ink">
      {children}
      {count != null ? <span className="ml-2 rounded-full bg-sand-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-ink-muted">{count}</span> : null}
    </h2>
  );
}
