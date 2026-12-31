import type { ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Disclosure } from "./disclosure";

/** How `RowList` lies: against the card's edges, or the same inside a fold's own padding. */
type Lie = { bleed?: boolean; bare?: boolean; className?: string };
const IN_FOLD: Lie = { bare: true, className: "-mx-5 border-y border-edge-soft sm:-mx-6" };

/**
 * The newest rows of a list in a card, and the older ones in a fold that says how many (31 Dec 2026).
 *
 * A vehicle's page showed six job cards of fourteen and eight readings of twenty-four, and never said there were more.
 * `list` draws some of the rows; the second value goes onto its `RowList`.
 */
export function NewestRows<T>({ rows, first, list, locale }: {
  rows: readonly T[];
  first: number;
  list: (some: readonly T[], lie: Lie) => ReactNode;
  locale: Lang;
}) {
  const older = rows.slice(first);
  return (
    <>
      {list(rows.slice(0, first), { bleed: true })}
      {older.length > 0 ? (
        <Disclosure variant="inline" summary={t("machine.timelineOlder", locale).replace("{n}", String(older.length))} className="mt-3">
          {list(older, IN_FOLD)}
        </Disclosure>
      ) : null}
    </>
  );
}
