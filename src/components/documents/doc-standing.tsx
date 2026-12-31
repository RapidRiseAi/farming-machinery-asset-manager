import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { NextSteps } from "@/components/ui/next-steps";

/**
 * Where a quote or an invoice stands, above the document itself: what is asked or still owed, by when, and the one thing
 * to do next.
 *
 * It used to come last (29 Dec 2026, open request 48): a contractor scrolled past the whole invoice and four cards of
 * explanation to reach "Record a payment", and a farmer past the whole quote to say yes.
 *
 * `actions` move the document on (send, accept, record a payment), the main one first; `tools` are for the document as it
 * is (email, PDF) and always stand in the same place under them.
 */
export function DocStanding({
  label,
  badge,
  amount,
  dropped = false,
  note,
  late = false,
  footer,
  actions,
  tools,
}: {
  /** What the amount is ("Still owed"); how the document stands is the badge's to say. */
  label: string;
  badge?: ReactNode;
  amount?: string;
  /** Cancelled or written off: the amount is struck through. */
  dropped?: boolean;
  note?: ReactNode;
  /** The date has passed: the note says so in red. */
  late?: boolean;
  /** Something quieter to know, under the buttons. */
  footer?: ReactNode;
  actions?: ReactNode;
  tools?: ReactNode;
}) {
  return (
    <Card className="print:hidden">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <p className="text-sm font-medium text-ink-muted">{label}</p>
            {badge}
          </div>
          {amount ? (
            <p className={cn("mt-1 break-words text-3xl font-bold tracking-tight tabular-nums", dropped ? "text-ink-muted line-through decoration-2" : "text-ink")}>{amount}</p>
          ) : null}
          {note ? <p className={cn("mt-1 whitespace-pre-line break-words text-sm", late ? "font-medium text-status-overdue" : "text-ink-muted")}>{note}</p> : null}
        </div>
        <div className="flex flex-col gap-2 empty:hidden sm:items-end">
          {actions ? <NextSteps>{actions}</NextSteps> : null}
          {tools ? <NextSteps mainFirst={false}>{tools}</NextSteps> : null}
        </div>
      </div>
      {footer ? <div className="mt-4 border-t border-edge-soft pt-3 text-sm text-ink-muted">{footer}</div> : null}
    </Card>
  );
}
