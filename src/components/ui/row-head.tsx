import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * The top of one entry in a list: what it is, its state, and its menu.
 *
 *   <RowHead badges={<FineStatus ... />} menu={<ActionMenu ...>...</ActionMenu>}>
 *     <p className="font-semibold text-ink">{name}</p>
 *     <p className="mt-0.5 text-sm text-ink-muted">{what}</p>
 *   </RowHead>
 *   <RowFacts items={[{ label, value }, ...]} />
 *
 * On a phone the state goes UNDER the words and the menu is pinned to the top right corner (28 Dec 2026, open request
 * 48). The two used to share the right hand side of a wrapping row, so a long name was squeezed into half the width,
 * and with two badges the menu landed on a line of its own, in a different place on every row. From `sm` there is room
 * for the state beside the words.
 *
 * The menu's 44px button hangs into the padding, so its dots line up with the right edge of the text below and the row
 * is no taller than its words.
 */
export function RowHead({
  children,
  badges,
  menu,
  className,
}: {
  children: ReactNode;
  badges?: ReactNode;
  menu?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2",
        menu ? "sm:grid-cols-[minmax(0,1fr)_auto_auto]" : null,
        className,
      )}
    >
      <div className={cn("min-w-0", menu ? null : "col-span-2 sm:col-span-1")}>{children}</div>
      {badges ? (
        <div className="col-span-2 row-start-2 flex flex-wrap items-center gap-1.5 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:justify-end">
          {badges}
        </div>
      ) : null}
      {menu ? <div className="-mr-2.5 -mt-2.5 col-start-2 row-start-1 sm:col-start-3">{menu}</div> : null}
    </div>
  );
}

export type RowFact = { label: ReactNode; value: ReactNode };

/**
 * The few figures under a row's head: label above value, two abreast on a phone and up to four on a laptop, the same
 * look a table has on a phone. For what used to be one long sentence of values with dots between them. An empty value
 * is left out, so a caller can list them all.
 */
export function RowFacts({ items, className }: { items: readonly RowFact[]; className?: string }) {
  const shown = items.filter((item) => item.value != null && item.value !== "" && item.value !== false);
  if (shown.length === 0) return null;
  return (
    <dl className={cn("mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4", className)}>
      {shown.map((item, i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-ink-muted">{item.label}</dt>
          <dd className="mt-0.5 break-words text-sm font-medium tabular-nums text-ink">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
