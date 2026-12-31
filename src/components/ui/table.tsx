import { Children, isValidElement, type HTMLAttributes, type ReactNode, type TdHTMLAttributes, type ThHTMLAttributes } from "react";
import { cn } from "./cn";
import { ChevronUpIcon, ChevronDownIcon } from "./icons";

/**
 * Dense data table.
 *
 * == Two ways to survive a phone, and when to use which ======================
 * A table of six or more columns does not fit 360px, and this product is read standing
 * next to a truck. There are two honest answers and the kit supports both:
 *
 *   · `stacked` (this file). Below `lg` each row reads as an entry in a list: its first cell
 *     (or its `lead`) as the headline with its `figure` beside it, then the rest two abreast, each under its column's
 *     name, and a cell with nothing in it left out (28 Dec 2026, open request 48; it was a
 *     line a column, half of them saying "-"). Nothing scrolls sideways, and the page keeps
 *     ONE set of markup.
 *   · A hand-written card list beside `hidden lg:block` on the table, which is what
 *     `/machines` and `/jobcards` do. Costs a second layout, and is worth it when the
 *     mobile view wants a different SHAPE rather than the same cells restacked: a photo,
 *     a headline, and two badges is not six labelled rows.
 *
 * The one thing that is NOT an answer is the default horizontal scroller. It leaves the
 * first column visible and everything that matters off-screen to the right, with no clue
 * that there is more, which is how a farmer concludes a figure is missing.
 *
 * == How the stacking works ==================================================
 * `display: block` on the table parts below `lg`, and each `Td` renders its column name
 * from a `label` prop. A real `<th scope="col">` stays in the DOM in both modes, so the
 * table is still a table to a screen reader; the labels are `aria-hidden` repeats for
 * the eye, which is why `Th` must keep carrying the column name even when stacked.
 *
 * Put a stacked table in a `Card` (or a card `Disclosure`): the rows are entries in that card,
 * separated by hairlines, not cards of their own.
 */
export function Table({
  stacked = false,
  className,
  children,
  ...props
}: HTMLAttributes<HTMLTableElement> & {
  /** Restack each row as an entry of labelled facts below `lg`. Pair with `label` on every `Td`. */
  stacked?: boolean;
}) {
  return (
    /*
     * A stacked table still needs the scroller ONCE IT IS A TABLE AGAIN.
     *
     * Dropping the wrapper outright looked right, because below `lg` a stacked table is
     * a column of cards that cannot overflow. It is wrong from `lg` up, where it goes
     * back to being a real table with its columns: measured at a 1024px laptop, `/team`
     * laid out an 823px table inside a 687px column and pushed the whole DOCUMENT to
     * 1112px, so the page scrolled sideways. `lg:overflow-x-auto` gives it back the
     * scroll container exactly where it becomes a table.
     *
     * Not applied below `lg`: `overflow-x` forces `overflow-y` to compute to `auto`
     * too, and there is no reason to introduce a clipping context around the cards.
     *
     * `relative` makes the scroller the containing block of anything absolutely
     * positioned inside it. An `sr-only` label is `position:absolute`; without a
     * positioned ancestor inside the scroller, one in a header cell scrolled past the
     * right edge escaped the clip and widened the page (/documents/[id] at 434px).
     */
    <div className={cn("relative", stacked ? "lg:overflow-x-auto" : "-mx-4 overflow-x-auto sm:mx-0")}>
      <table
        data-stacked={stacked ? "" : undefined}
        className={cn("w-full border-collapse text-left text-sm", className)}
        {...props}
      >
        {children}
      </table>
    </div>
  );
}

export function Thead({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn("border-b border-sand-200", className)}
      {...props}
    />
  );
}

export function Tbody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  // divide-sand-100 measured 1.03:1 against the card surface in the dark theme -
  // the row separators were invisible and long lists read as one block.
  return (
    <tbody
      className={cn("divide-y divide-edge-soft", className)}
      {...props}
    />
  );
}

export function Tr({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn("transition-colors hover:bg-surface-hover", className)}
      {...props}
    />
  );
}

export type ThProps = ThHTMLAttributes<HTMLTableCellElement> & {
  /** Show a sort indicator; `null` = sortable but inactive. */
  sort?: "asc" | "desc" | null;
};

export function Th({ sort, scope = "col", className, children, ...props }: ThProps) {
  return (
    <th
      scope={scope}
      aria-sort={sort === undefined ? undefined : sort === "asc" ? "ascending" : sort === "desc" ? "descending" : "none"}
      className={cn(
        "px-3 py-2.5 first:pl-4 last:pr-4",
        // The name a row starts with is read like its cells; only a column's name is a small capital.
        scope === "row" ? "text-left align-middle font-medium text-ink" : "whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-ink-muted",
        className,
      )}
      {...props}
    >
      {sort === undefined ? (
        children
      ) : (
        <span className="inline-flex items-center gap-1">
          {children}
          {sort === "asc" ? (
            <ChevronUpIcon className="text-base" />
          ) : sort === "desc" ? (
            <ChevronDownIcon className="text-base" />
          ) : (
            <ChevronDownIcon className="text-base text-ink-subtle" />
          )}
        </span>
      )}
    </th>
  );
}

export type TdProps = TdHTMLAttributes<HTMLTableCellElement> & {
  /**
   * The column's name, shown beside this cell when the table is `stacked`.
   *
   * Required in practice on a stacked table: without it a phone shows a column of bare
   * values with nothing saying which is the date and which is the amount.
   */
  label?: string;
  /**
   * On a stacked table, this cell is the row's headline (a person's or a thing's name). The
   * first cell is, unless another says so; its label is not shown.
   */
  lead?: boolean;
  /**
   * On a stacked table, this cell (the row's ActionMenu) sits in the row's top-right
   * corner instead of on a line of its own at the bottom.
   */
  corner?: boolean;
  /**
   * On a stacked table, this cell is the row's figure (what it cost, what is owed): it stands beside the headline, at
   * the right, without its label. Only where the page's own title says what the figure is.
   */
  figure?: boolean;
  /**
   * On a stacked table, this cell is left out on a phone: a `PhoneLine` under the headline says it instead.
   */
  laptop?: boolean;
  /**
   * On a stacked table, this cell takes the row's whole width instead of half: a sentence, a
   * row of buttons. A cell without a label does already, and so does a longer piece of text.
   */
  wide?: boolean;
};

/** Text that needs more than half of a phone's width. */
const LONG = 24;

/** What is in a cell, for a stacked row: nothing to say, or too long for half the width. */
export function cellKind(children: ReactNode): "blank" | "long" | undefined {
  const parts = Children.toArray(children).filter((c) => c !== "");
  if (parts.length === 0 || (parts.length === 1 && parts[0] === "-")) return "blank";
  const words = parts.every((c) => typeof c === "string" || typeof c === "number") ? parts.join("") : "";
  return words.length > LONG ? "long" : undefined;
}

/** The letters in a cell; null when a component draws some of them, because those are not known here. */
function lettersOf(n: ReactNode): string | null {
  if (n == null || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) {
    const parts = n.map(lettersOf);
    return parts.includes(null) ? null : parts.join("");
  }
  return isValidElement<{ children?: ReactNode }>(n) && typeof n.type === "string" ? lettersOf(n.props.children) : null;
}

/**
 * How much room a row's figure needs beside the headline on a phone: "s" up to "R20 481,10", "m" up to "R1 234 567,89",
 * else all there is (31 Dec 2026, open request 48). Every figure held the widest one's room, so "Landbou Onderdele
 * Malmesbury" broke after its first word next to "R1 502,80". `tall` when a smaller line stands under it (its VAT),
 * which a longer line of words ran into.
 */
export function figureRoom(children: ReactNode): { size: "s" | "m" | ""; tall: boolean } {
  const [first, ...under] = Children.toArray(children).map(lettersOf);
  const tall = under.some((line) => line !== "");
  if (first == null || under.includes(null)) return { size: "", tall };
  const px = Math.max(first.length * 8.4, ...under.map((line) => (line as string).length * 6.4));
  return { size: px <= 88 ? "s" : px <= 112 ? "m" : "", tall };
}

/**
 * On a stacked table's phone layout, a quiet line under the row's headline (inside the headline's cell), for what would
 * otherwise be two or three labelled cells of a word each. Mark those cells `laptop`: from `lg` they say it.
 */
export function PhoneLine({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn("mt-0.5 block text-sm font-normal leading-5 text-ink-muted lg:hidden", className)}>{children}</span>;
}

export function Td({ label, lead, corner, figure, laptop, wide, className, children, ...props }: TdProps) {
  const kind = cellKind(children);
  const room = figure && kind !== "blank" ? figureRoom(children) : null;
  return (
    <td
      data-cell-lead={lead ? "" : undefined}
      data-cell-corner={corner ? "" : undefined}
      data-cell-figure={room?.size}
      data-figure-tall={room?.tall ? "" : undefined}
      data-cell-blank={laptop || (kind === "blank" && !lead) ? "" : undefined}
      data-cell-wide={wide || kind === "long" ? "" : undefined}
      className={cn("px-3 py-2.5 align-middle text-ink first:pl-4 last:pr-4", className)}
      {...props}
    >
      {label ? (
        <span
          aria-hidden
          data-cell-label
          className="hidden"
        >
          {label}
        </span>
      ) : null}
      {/*
        `display: contents` by default, so this wrapper is invisible to layout and every
        table that is NOT stacked renders exactly as it did: a cell holding a div, a form
        or a button row is unaffected, which an ordinary inline span would not have been.
        The stacked media query turns it into a real box so the value can sit under its
        label.
      */}
      <span data-cell-value className="contents">
        {children}
      </span>
    </td>
  );
}
