import { t, type Lang } from "@/lib/i18n";
import { rands, lessRands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { movementsByBucket, CASH_BUCKETS, type CashflowMovement } from "@/lib/cashflow";
import { LinkRow, RowList } from "@/components/ui/link-row";

/**
 * What is behind each bucket, one row per expected movement.
 *
 * A total nobody can take apart is a total nobody believes, the same reason 0460 split
 * the expense breakdown out of the P&L. Here it matters more than usual, because the
 * reader's next action is almost always about ONE of these lines: phone the farmer who is
 * 40 days late, or ring the supplier and ask for another two weeks.
 *
 * So each row opens that one: the invoice, the standing invoice, the order. A supplier's bill has no page of its own
 * and opens the bills still to be paid.
 *
 * Every amount is GROSS, because that is what moves through the bank; the screen says so
 * once, at the top, rather than on every row.
 */
const OPENS: Record<CashflowMovement["source"], (id: string) => string> = {
  invoice: (id) => `/documents/${id}`,
  recurring: (id) => `/recurring/${id}`,
  purchase_order: (id) => `/orders/${id}`,
  expense: () => "/expenses?show=unpaid",
};

export function MovementList({
  items,
  locale,
}: {
  items: readonly CashflowMovement[];
  locale: Lang;
}) {
  const grouped = movementsByBucket(items);

  return (
    <div className="flex flex-col gap-5">
      {CASH_BUCKETS.map((key) => {
        const rows = grouped.get(key) ?? [];
        if (rows.length === 0) return null;
        return (
          <section key={key} aria-labelledby={`cash-group-${key}`}>
            <h3
              id={`cash-group-${key}`}
              className="mb-2 text-sm font-semibold text-ink"
            >
              {t(`cash.bucket.${key}`, locale)}
            </h3>
            <RowList>
              {rows.map((m) => (
                <LinkRow
                  key={`${m.source}-${m.source_id}`}
                  href={OPENS[m.source](m.source_id)}
                  title={m.party}
                  figure={m.direction === "in" ? rands(m.amount_cents) : lessRands(m.amount_cents)}
                  sub={`${t(`cash.source.${m.source}`, locale)} · ${m.ref}`}
                  badges={m.days_late > 0 ? <Badge tone="danger">{t("cash.daysLate", locale).replace("{days}", String(m.days_late))}</Badge> : undefined}
                  meta={t(m.days_late > 0 ? "cash.wasDue" : "cash.expectedOn", locale).replace("{date}", shortDate(m.expected_date, locale))}
                />
              ))}
            </RowList>
          </section>
        );
      })}
    </div>
  );
}
