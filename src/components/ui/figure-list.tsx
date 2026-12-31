import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { ChevronRightIcon } from "./icons";
import { keepWords } from "./keep-words";
import { ROW_PRESS, RowList } from "./link-row";
import { VALUE_TONE, type StatTone } from "./stat";

/**
 * Many small counts in one card, a line each: the name, the figure, and the page behind it.
 *
 *   <Card>
 *     <CardHeader><CardTitle>Support</CardTitle></CardHeader>
 *     <FigureList>
 *       <FigureRow label="Due today" value="2" tone="due" href="/admin/support" />
 *     </FigureList>
 *   </Card>
 *
 * Tiles are for the two to four figures a page is about. Rapid Rise's overview had thirty-four of them, most of them
 * noughts, before the list of what needed a person (31 Dec 2026, open request 48). A nought is grey here, so the eye
 * goes to what is not nought. Last thing in its card: the rows reach out to the card's edges.
 */
export function FigureList({ children }: { children: ReactNode }) {
  return <RowList bleed>{children}</RowList>;
}

export function FigureRow({ label, value, note, tone = "default", href }: {
  label: string;
  value: ReactNode;
  /** A few words under the name: last month's, or when it last happened. */
  note?: ReactNode;
  tone?: StatTone;
  /** The page behind the figure. An address on another site opens in a tab of its own. */
  href?: string;
}) {
  const nought = value === "0" && tone === "default";
  const inner = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm text-ink">{keepWords(label)}</span>
        {note ? <span className="block break-words text-xs text-ink-muted">{keepWords(note)}</span> : null}
      </span>
      <span className={cn("max-w-[50%] break-words text-right text-base tabular-nums", nought ? "font-medium text-ink-muted" : cn("font-bold", VALUE_TONE[tone]))}>
        {value}
      </span>
      {/* A row that opens nothing keeps the place, so the figures stand under one another. */}
      {href ? <ChevronRightIcon aria-hidden className="shrink-0 text-lg text-ink-subtle" /> : <span aria-hidden className="w-[1.125rem] shrink-0" />}
    </>
  );
  const line = "flex min-h-12 items-center gap-3 px-4 py-2 sm:px-5";
  if (!href) return <li className={line}>{inner}</li>;
  return (
    <li>
      {/^https?:/.test(href)
        ? <a href={href} target="_blank" rel="noopener noreferrer" className={cn(line, ROW_PRESS)}>{inner}</a>
        : <Link href={href} className={cn(line, ROW_PRESS)}>{inner}</Link>}
    </li>
  );
}
