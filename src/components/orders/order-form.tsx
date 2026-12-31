"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { percentToBps, todayLocal } from "@/lib/format";
import type { PurchaseOrder } from "@/lib/purchase-orders";
import type { SupplierOption } from "@/lib/suppliers";
import { figureBox } from "@/lib/typed-number";
import { TextField, TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogPair, DialogSection } from "@/components/ui/dialog-form";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { blankLine, LineCards, LinesTotal, linesTotalCents, type LineRow } from "@/components/documents/line-cards";
import { SupplierPicker } from "@/components/suppliers/supplier-picker";
import { createOrder, updateOrder } from "@/app/(app)/orders/actions";

/**
 * The order itself: who it is with, our number for it, when they said it would come, and on a new one what is being
 * bought, all in one save (30 Dec 2026, open request 48). The items used to wait for the next screen, one page load each.
 *
 * One form raises an order and corrects it, so the two cannot drift apart. The items of an order that is there are
 * changed where they stand. The VAT is asked for as a percentage; the prices may be left out, and typed in when the
 * supplier has said them.
 */
export function OrderForm({ locale, suppliers, order, nextNumber }: {
  locale: Lang;
  suppliers: readonly SupplierOption[];
  /** The order to correct; left out for a new one. */
  order?: PurchaseOrder;
  /** For a new one: the number after the last (`nextOrderNumber`). */
  nextNumber?: string;
}) {
  const [rows, setRows] = useState<LineRow[]>([blankLine(0)]);
  const [inclusive, setInclusive] = useState(false);
  const [percent, setPercent] = useState(figureBox((order?.vat_rate_bps ?? 1500) / 100));
  const vatRateBps = percentToBps(percent) ?? 0;
  const totalCents = linesTotalCents(rows, inclusive, vatRateBps);

  return (
    <form action={order ? updateOrder : createOrder} className="flex flex-col gap-3">
      {order ? <input type="hidden" name="order_id" value={order.id} /> : <RequestIdInput action="orders:create" />}
      <DialogFields>
        <SupplierPicker
          suppliers={suppliers} chosen={order ? { id: order.supplier_id, name: order.supplier_name } : undefined}
          label={t("po.supplier", locale)} locale={locale}
        />
        <DialogPair>
          <TextField name="reference" label={t("po.reference", locale)} defaultValue={order ? (order.reference ?? "") : nextNumber} maxLength={60} autoComplete="off" />
          <TextField name="expected_date" type="date" label={t("po.expectedDate", locale)} defaultValue={order?.expected_date ?? ""} />
        </DialogPair>

        {order ? null : (
          <div className="flex min-w-0 flex-col gap-3 sm:col-span-2">
            <p className="mt-1 text-sm font-semibold text-ink">{t("po.linesTitle", locale)}</p>
            <LineCards
              rows={rows} onChange={setRows} inclusive={inclusive} onInclusive={setInclusive} vatRateBps={vatRateBps} locale={locale}
              priceName="line_unit_price" inclusiveName="lines_incl_vat" idPrefix="po" what="bought" optional
            />
            {totalCents > 0 ? <LinesTotal label={t("doc.linesTotal", locale)} cents={totalCents} locale={locale} /> : null}
          </div>
        )}

        <DialogSection title={t("po.moreDetails", locale)}>
          <TextField name="order_date" type="date" label={t("po.orderDate", locale)} defaultValue={order?.order_date ?? todayLocal()} />
          <TextField
            name="vat_percent" inputMode="decimal" label={t("po.vatPercent", locale)} hint={t("po.vatPercentHint", locale)}
            min={0} max={100} value={percent} onChange={(e) => setPercent(e.target.value)}
          />
          <TextareaField
            name="notes" rows={2} label={t("po.notes", locale)} hint={t("po.notesHint", locale)}
            defaultValue={order?.notes ?? ""} fieldClassName="sm:col-span-2"
          />
        </DialogSection>
      </DialogFields>

      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">{t(order ? "common.save" : "po.newSubmit", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
