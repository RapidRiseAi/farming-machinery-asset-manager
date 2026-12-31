import type { ReactNode } from "react";
import { cn } from "./cn";
import { keepWords } from "./keep-words";

export type StandingLine = { text: string; late?: boolean };

/**
 * Where something stands: what it is about, the amount or the answer, what there is to know, and beside it the next step
 * (31 Dec 2026, open request 48). The billing page, Rapid Rise's page about one customer and the pages of a business that
 * is stopped each had a copy of their own. On a phone the next step stands under it.
 */
export function Standing({ label, headline, figure = false, lines = [], children }: {
  label: string;
  headline: string;
  /** An amount is written larger than words. */
  figure?: boolean;
  lines?: (StandingLine | null)[];
  /** The next steps: `NextSteps`, or one form. */
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink-muted">{label}</p>
        <p className={cn("mt-1 break-words font-bold tracking-tight text-ink", figure ? "text-3xl tabular-nums" : "text-2xl")}>{headline}</p>
        {lines.filter((line) => line !== null).map((line) => (
          <p key={line.text} className={cn("mt-1 max-w-prose text-sm", line.late ? "font-medium text-status-overdue" : "text-ink-muted")}>{keepWords(line.text)}</p>
        ))}
      </div>
      {children}
    </div>
  );
}
