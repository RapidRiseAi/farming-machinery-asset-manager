import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { relativeDate } from "@/lib/format";
import { workKindLabel, workPriorityLabel, workPriorityTone } from "@/lib/work";
import { Badge } from "@/components/ui/badge";
import { LinkRow } from "@/components/ui/link-row";
import { WorkStatus } from "@/components/ui/status";

export type WorkRowRequest = {
  id: string;
  kind: string;
  status: string;
  priority: string;
  title: string | null;
  quote_amount_cents: number | null;
  invoice_amount_cents: number | null;
  updated_at: string;
};

/**
 * One request for work: the same row on Work and in the inbox (28 Dec 2026). The machine, what is wanted, its price
 * with whether it is quoted or billed, where it has got to, and who has it.
 */
export function WorkRow({
  r,
  machine,
  counterpart,
  unread = false,
  locale,
}: {
  r: WorkRowRequest;
  machine: string;
  /** The other party: the farm for a contractor, the contractor for a farm. */
  counterpart: string | null;
  unread?: boolean;
  locale: Lang;
}) {
  const amount = r.invoice_amount_cents ?? r.quote_amount_cents;
  const amountLabel = r.invoice_amount_cents != null ? t("work.invoice", locale) : r.quote_amount_cents != null ? t("work.quote", locale) : null;
  return (
    <LinkRow
      href={`/work/${r.id}`}
      lead={unread ? <span className="size-2 shrink-0 rounded-full bg-brand-500" role="img" aria-label={t("notifications.unread", locale)} /> : undefined}
      title={machine}
      figure={amount != null ? rands(amount) : undefined}
      figureNote={amount != null ? amountLabel : undefined}
      sub={`${workKindLabel(r.kind, locale)}${r.title ? ` · ${r.title}` : ""}`}
      badges={
        <>
          <WorkStatus value={r.status} locale={locale} />
          {/* Only a priority worth shouting about: "Low" on a row is noise. */}
          {r.priority === "high" || r.priority === "urgent" ? <Badge tone={workPriorityTone(r.priority)}>{workPriorityLabel(r.priority, locale)}</Badge> : null}
        </>
      }
      meta={[counterpart, t("workview.updated", locale).replace("{date}", relativeDate(r.updated_at, locale))].filter(Boolean).join(" · ")}
    />
  );
}
