import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { daysAgo, whenText } from "@/lib/format";
import { awaitingAnswer, workPriorityChip, workPriorityTone, workAsked } from "@/lib/work";
import { Badge } from "@/components/ui/badge";
import { LinkRow } from "@/components/ui/link-row";
import { WorkStatus } from "@/components/ui/status";
import { keepWords } from "@/components/ui/keep-words";

export type WorkRowRequest = {
  id: string;
  kind: string;
  status: string;
  priority: string;
  title: string | null;
  description?: string | null;
  quote_amount_cents: number | null;
  invoice_amount_cents: number | null;
  updated_at: string;
  created_at: string;
};

/** Days without an answer before a row says so in colour. */
const LONG_WAIT_DAYS = 3;

/**
 * One request for work: the same row on Work and in the inbox (28 Dec 2026). The machine, what is wanted, its price
 * with whether it is quoted or billed, where it has got to, and who has it. One that nobody has answered says how long
 * ago it was asked, to the farm that waits and to the contractor who has not written yet.
 */
export function WorkRow({
  r,
  machine,
  counterpart,
  unread = false,
  side = "farm",
  locale,
}: {
  r: WorkRowRequest;
  machine: string;
  /** The other party: the farm for a contractor, the contractor for a farm. */
  counterpart: string | null;
  unread?: boolean;
  /** Who is reading: the farm waits for an answer, the contractor owes one. */
  side?: "farm" | "contractor";
  locale: Lang;
}) {
  const amount = r.invoice_amount_cents ?? r.quote_amount_cents;
  const amountLabel = r.invoice_amount_cents != null ? t("work.invoice", locale) : r.quote_amount_cents != null ? t("work.quote", locale) : null;
  const asked = awaitingAnswer(r.status) && counterpart != null;
  // From the day it was asked: opening it is no answer, and it used to start the count again.
  const when = whenText(asked ? r.created_at : r.updated_at, locale);
  const long = asked && (daysAgo(r.created_at) ?? 0) >= LONG_WAIT_DAYS;
  const time = t(long && side === "farm" ? "work.noAnswerWhen" : asked ? "work.askedWhen" : "workview.updated", locale).replace(asked ? "{when}" : "{date}", when);
  return (
    <LinkRow
      href={`/work/${r.id}`}
      lead={unread ? <span className="size-2 shrink-0 rounded-full bg-brand-500" role="img" aria-label={t("notifications.unread", locale)} /> : undefined}
      title={machine}
      figure={amount != null ? rands(amount) : undefined}
      figureNote={amount == null ? undefined : r.status === "quoted" || r.status === "invoiced" ? t("work.beforeVat", locale) : `${amountLabel}, ${t("work.beforeVat", locale)}`}
      sub={workAsked(r, locale)}
      badges={
        <>
          <WorkStatus value={r.status} locale={locale} />
          {/* Only a priority worth shouting about: "Low" on a row is noise. */}
          {r.priority === "high" || r.priority === "urgent" ? <Badge tone={workPriorityTone(r.priority)}>{workPriorityChip(r.priority, locale)}</Badge> : null}
        </>
      }
      meta={long ? <>{keepWords(`${counterpart} · `)}<span className="whitespace-nowrap font-medium text-status-due">{time}</span></> : [counterpart, time].filter(Boolean).join(" · ")}
    />
  );
}
