import type { ReactNode } from "react";
import { rands } from "@/lib/money";
import { Card } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/components/ui/cn";

export type OwedAge = {
  key: string;
  /** "31-60 days late" */
  label: string;
  cents: number;
  /** Past its day: the amount is coloured. */
  late: boolean;
};

/**
 * What an account owes today, the amount large, and how old it is.
 *
 * A customer's statement and a supplier's account each drew five equal tiles, most of them R0,00 (30 Dec 2026, open
 * request 48): on a laptop the amounts broke inside a number and nothing said which of the five mattered. Only the ages
 * that hold money are named now; when all of it is one age, that age is said in words under the amount.
 *
 * `children` is what decides whose account it is (the customer's picker), above the amount.
 */
export function OwedNow({ label, hint, totalCents, ages, none, children }: {
  label: string;
  /** How the ages are counted, behind the (i). */
  hint: ReactNode;
  totalCents: number;
  ages: OwedAge[];
  /** Said under R0,00: "Nothing is owed". */
  none: string;
  children?: ReactNode;
}) {
  const held = ages.filter((a) => a.cents !== 0);
  const only = held.length === 1 ? held[0] : undefined;
  return (
    <Card data-span="full">
      <div className={cn("grid gap-4", (children != null || held.length > 1) && "md:grid-cols-2 md:gap-8")}>
        {children ? <div className={cn("min-w-0", held.length > 1 && "md:col-start-1")}>{children}</div> : null}
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-medium text-ink-muted">{label} <InfoTip>{hint}</InfoTip></p>
          <p className="mt-1 break-words text-3xl font-bold tracking-tight tabular-nums text-ink">{rands(totalCents)}</p>
          {held.length === 0 ? <p className="mt-1 text-sm text-ink-muted">{none}</p> : null}
          {only ? <p className={cn("mt-1 text-sm", only.late ? "font-medium text-status-overdue" : "text-ink-muted")}>{only.label}</p> : null}
        </div>
        {held.length > 1 ? (
          <dl className={cn("flex flex-col divide-y divide-edge-soft self-end text-sm", children != null && "md:col-start-2 md:row-span-2 md:row-start-1")}>
            {held.map((a) => (
              <div key={a.key} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
                <dt className="min-w-0 text-ink-muted">{a.label}</dt>
                <dd className={cn("shrink-0 font-semibold tabular-nums", a.late ? "text-status-overdue" : "text-ink")}>{rands(a.cents)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </Card>
  );
}
