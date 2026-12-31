import type { ReactNode } from "react";
import { cn } from "./cn";
import { keepWords } from "./keep-words";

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
 * and with two badges the menu landed on a line of its own, in a different place on every row. Where the row itself is
 * wide enough (`roomy:`, not the window: a list in half a laptop's page is a phone's width) the state stands beside them.
 *
 * The menu's 44px button hangs into the padding, so its dots line up with the right edge of the text below and the row
 * is no taller than its words. It stands beside the words AND the state: beside the words alone it was taller than a
 * title of one line, and held the state ten pixels away from what it is said of (31 Dec 2026).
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
    <div className={cn("[container-type:inline-size]", className)}>
      <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2", menu ? "roomy:grid-cols-[minmax(0,1fr)_auto_auto]" : null)}>
        <div className={cn("min-w-0", menu ? null : "col-span-2 roomy:col-span-1")}>{children}</div>
        {badges ? (
          <div className="col-span-2 row-start-2 flex flex-wrap items-center gap-1.5 roomy:col-span-1 roomy:col-start-2 roomy:row-start-1 roomy:justify-end">
            {badges}
          </div>
        ) : null}
        {menu ? <div className="-mr-2.5 -mt-2.5 col-start-2 row-span-2 row-start-1 roomy:col-start-3 roomy:row-span-1 roomy:row-start-1">{menu}</div> : null}
      </div>
    </div>
  );
}

export type RowFact = { label: ReactNode; value: ReactNode };

/**
 * The few figures under a row's head: label above value, two abreast on a phone and up to four where there is room, the same
 * look a table has on a phone. For what used to be one long sentence of values with dots between them. An empty value
 * is left out, so a caller can list them all.
 */
export function RowFacts({ items, className }: { items: readonly RowFact[]; className?: string }) {
  const shown = items.filter((item) => item.value != null && item.value !== "" && item.value !== false);
  if (shown.length === 0) return null;
  return (
    <div className={cn("mt-3 [container-type:inline-size]", className)}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 roomy:grid-cols-4">
        {shown.map((item, i) => (
          <div key={i} className="min-w-0">
            <dt className="text-xs text-ink-muted">{item.label}</dt>
            <dd className="mt-0.5 break-words text-sm font-medium tabular-nums text-ink">{keepWords(item.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
