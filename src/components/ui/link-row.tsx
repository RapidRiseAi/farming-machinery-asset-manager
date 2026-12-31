import Link from "next/link";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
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
 * The room is the row's own (`roomy:`), not the window's: in half a laptop's page a state in a column of its own left the
 * words 150 pixels (31 Dec 2026).
 * Leave out what a row has not got; an empty part takes no space. For a row that also has a menu, use `RowHead`; for one
 * that opens a pop-up instead of a page, `DialogRow`.
 */
export function LinkRow({
  href,
  id,
  prefetch,
  aside,
  className,
  ...parts
}: RowParts & {
  /** Left out for a row with nothing to open: the same columns, no link and no chevron. */
  href?: string;
  id?: string;
  prefetch?: boolean;
  /**
   * One round button that does something without opening the row: call them. It stands after the link, where the chevron
   * was, because a link inside a link is neither. In a list where some rows have one, `null` keeps the place.
   */
  aside?: ReactNode;
  className?: string;
}) {
  const beside = aside !== undefined;
  const chevron = <ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle" />;
  return (
    <li id={id} className={beside ? "flex items-center pr-2 sm:pr-3" : undefined}>
      {href ? (
        <Link href={href} prefetch={prefetch} className={cn(ROW_LINE, ROW_PRESS, beside && "min-w-0 flex-1 pr-1 sm:pr-1", className)}>
          <RowBody {...parts} />
          {!beside ? chevron : aside ? null : <span className="flex w-11 shrink-0 justify-center">{chevron}</span>}
        </Link>
      ) : (
        <div className={cn(ROW_LINE, beside && "min-w-0 flex-1 pr-1 sm:pr-1", className)}><RowBody {...parts} /></div>
      )}
      {aside}
    </li>
  );
}

/** One line of a list, and what it does under a finger; for a row that opens a pop-up (`DialogRow`) too. */
export const ROW_LINE = "flex min-h-[60px] items-center gap-3 px-4 py-3 [container-type:inline-size] sm:px-5";
export const ROW_PRESS = "focus-ring transition-colors hover:bg-surface-hover active:bg-surface-hover";

export type RowParts = {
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
};

/** Whether anything would be drawn: `<>{late ? <Badge/> : null}</>` is something to React and nothing to a reader. */
function drawn(node: ReactNode): boolean {
  return Children.toArray(node).some((c) => (isValidElement<{ children?: ReactNode }>(c) && c.type === Fragment ? drawn(c.props.children) : true));
}

/** The columns of a row, without what the row does. */
export function RowBody({ title, figure, figureNote, sub, badges: states, meta, lead }: RowParts) {
  const badges = drawn(states) ? states : null;
  return (
    <>
        {lead}
        <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-3 roomy:grid-cols-[minmax(0,1fr)_auto_auto] roomy:gap-x-4">
          <span className="col-start-1 row-start-1 min-w-0 break-words font-semibold leading-snug text-ink">{keepWords(title)}</span>
          {/* On a phone the word under the figure is level with the line under the title: as one block with the figure
              it pushed that line down and left a hole under the name. */}
          {figure ? (
            <span className="contents text-right tabular-nums roomy:col-start-3 roomy:row-span-3 roomy:row-start-1 roomy:block roomy:min-w-24 roomy:self-center">
              <span className="col-start-2 row-start-1 block font-semibold leading-snug text-ink">{figure}</span>
              {figureNote ? <span className="col-start-2 row-start-2 mt-0.5 block text-xs leading-5 text-ink-muted">{keepWords(figureNote)}</span> : null}
            </span>
          ) : null}
          {sub ? (
            <span className={cn("row-start-2 mt-0.5 line-clamp-2 min-w-0 break-words text-sm text-ink-muted roomy:col-span-1", figure && figureNote ? "col-start-1" : "col-span-2")}>{keepWords(sub)}</span>
          ) : null}
          {badges || meta ? (
            <span className="col-span-2 row-start-3 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 roomy:contents">
              {badges ? (
                <span className="flex flex-wrap items-center gap-1.5 roomy:col-start-2 roomy:row-span-3 roomy:row-start-1 roomy:justify-end roomy:self-center">{badges}</span>
              ) : null}
              {meta ? <span className="min-w-0 break-words text-xs text-ink-muted roomy:col-start-1 roomy:row-start-3 roomy:mt-0.5">{keepWords(meta)}</span> : null}
            </span>
          ) : null}
        </span>
    </>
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
      {count != null ? <span className="ml-2 rounded-full bg-pill px-2 py-0.5 text-xs font-semibold tabular-nums text-ink-muted">{count}</span> : null}
    </h2>
  );
}
