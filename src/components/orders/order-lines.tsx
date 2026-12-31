import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { vatPercent } from "@/lib/format";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CheckIcon } from "@/components/ui/icons";
import { keepWords } from "@/components/ui/keep-words";
import { Sum, SumRow } from "@/components/ui/sum";
import { AddLines } from "@/components/documents/add-lines";
import { LineMenu } from "@/components/documents/line-menu";
import { lineTotalCents, formatQty, qty, type PurchaseOrder, type PurchaseOrderLine } from "@/lib/purchase-orders";
import { addLine, saveLine, removeLine } from "@/app/(app)/orders/actions";

/**
 * What is being bought and what of it has turned up, one row an item, the way a quote's lines stand (30 Dec 2026, open
 * request 48). Every item used to be an open form of six boxes with its own two buttons, so an order of five things was
 * thirty boxes to scroll past. What arrived is said in its own pop-up now, for all of them at once (`ReceiveSome`).
 */
export function OrderLines({ locale, order, lines, started }: {
  locale: Lang;
  order: PurchaseOrder;
  lines: PurchaseOrderLine[];
  /** Something has arrived: every item then says how much of it. */
  started: boolean;
}) {
  // A cancelled order is a record: nothing left to buy.
  const editable = order.status !== "cancelled";
  const owner = { name: "order_id" as const, id: order.id };
  const vat = order.vat_rate_bps > 0;
  return (
    <Card>
      <CardHeader><CardTitle>{t("po.linesTitle", locale)}</CardTitle></CardHeader>
      {lines.length === 0 ? (
        <p className="mb-4 text-sm text-ink-muted">{t("po.linesEmptyBody", locale)}</p>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-edge-soft">
            {lines.map((l) => {
              const priced = l.unit_price_cents > 0;
              return (
                <li key={l.id} className="flex items-start gap-3 py-3 text-sm first:pt-0">
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium text-ink">{keepWords(l.description)}</p>
                    <p className="mt-0.5 text-xs tabular-nums text-ink-muted">
                      {keepWords([
                        priced ? `${formatQty(l.qty_ordered)} × ${rands(l.unit_price_cents)}` : `${formatQty(l.qty_ordered)} · ${t("po.noPrice", locale)}`,
                        l.part_no,
                      ].filter(Boolean).join(" · "))}
                    </p>
                    {started ? <Arrived line={l} locale={locale} /> : null}
                  </div>
                  {priced ? <p className="shrink-0 font-medium tabular-nums text-ink">{rands(lineTotalCents(l))}</p> : null}
                  {editable ? (
                    <LineMenu
                      line={{ id: l.id, description: l.description, qty: qty(l.qty_ordered), unit_price_cents: l.unit_price_cents, part_no: l.part_no }}
                      owner={owner} update={saveLine} remove={removeLine} vat={vat} locale={locale}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
          <Sum className="mb-4 ml-auto border-t border-sand-200 pt-3 sm:max-w-xs">
            {vat ? (
              <>
                <SumRow label={t("po.subtotal", locale)}>{rands(order.subtotal_cents)}</SumRow>
                <SumRow label={`${t("po.vat", locale)} (${vatPercent(order.vat_rate_bps)})`}>{rands(order.vat_cents)}</SumRow>
              </>
            ) : null}
            <SumRow total={vat} strong label={t("po.total", locale)}>{rands(order.total_cents)}</SumRow>
          </Sum>
        </>
      )}
      {/* The filled button while the order is empty: it is then the next step. */}
      {editable ? (
        <AddLines
          owner={owner} action={addLine} requestAction="orders:add-line" what="bought" vatRateBps={order.vat_rate_bps}
          first={lines.length === 0} locale={locale}
        />
      ) : null}
    </Card>
  );
}

function Arrived({ line, locale }: { line: PurchaseOrderLine; locale: Lang }) {
  const [came, ordered] = [qty(line.qty_received), qty(line.qty_ordered)];
  if (came === ordered) {
    return (
      <p className="mt-1 flex items-center gap-1 text-xs font-medium text-status-ok">
        <CheckIcon aria-hidden className="shrink-0 text-sm" /> {t("po.lineAllHere", locale)}
      </p>
    );
  }
  const said = t("po.arrivedOf", locale).replace("{a}", formatQty(came)).replace("{b}", formatQty(ordered));
  return came > ordered ? (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
      <Badge tone="warning">{t("po.lineOverDelivered", locale)}</Badge> {said}
    </p>
  ) : <p className="mt-1 text-xs font-medium text-status-due">{said}</p>;
}
