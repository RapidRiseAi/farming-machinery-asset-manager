"use client";

import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { todayLocal } from "@/lib/format";
import { amountBox, figureBox } from "@/lib/typed-number";
import { Field, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogActions, DialogFields, DialogPair, DialogSection } from "@/components/ui/dialog-form";
import { PhotoOrFile } from "@/components/ui/photo-or-file";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { ExpenseCategoryField, InvoiceAmount, InvoiceSplit, InvoiceVat, useInvoiceMoney } from "@/components/expenses/invoice-parts";
import { convertOrder } from "@/app/(app)/orders/actions";

/**
 * The supplier's invoice arrived: write it down, and remember which order it settles. The only place in this feature
 * where money goes on the books; it is the same purchase it would have been without an order.
 *
 * It opens with what their invoice will probably say (`expectedInvoiceCents`), and says before anything is saved how the
 * invoice compares with what was ordered. That comparison is why orders are kept: a supplier who sends eight and bills
 * ten is not rare, and nobody catches it from memory three weeks later.
 */
export function ConvertForm({ locale, orderId, vatRateBps, vatRegistered, expectedCents, leftCents, before, vatNumber }: {
  locale: Lang;
  orderId: string;
  /** The order's own rate; their invoice may say another. */
  vatRateBps: number;
  /** The workshop charges VAT itself, so it may claim this back. */
  vatRegistered: boolean;
  /** What it will probably come to, VAT in. */
  expectedCents: number;
  /** What of the order is not invoiced yet, before VAT; null when an item was ordered without a price. */
  leftCents: number | null;
  /** Another invoice came before this one. */
  before: boolean;
  vatNumber: string | null;
}) {
  const invoice = useInvoiceMoney({
    amount: expectedCents > 0 ? amountBox(expectedCents) : "",
    percent: figureBox(vatRateBps / 100),
  });
  // Before VAT on both sides, so another rate on their invoice does not look like a higher price for the goods.
  const over = leftCents == null || invoice.typedCents <= 0 ? null : invoice.exCents - leftCents;
  return (
    <form action={convertOrder} className="flex flex-col gap-3">
      <RequestIdInput action="orders:invoice" />
      <input type="hidden" name="order_id" value={orderId} />
      <DialogFields>
        <DialogPair>
          <TextField name="reference" label={t("po.invoiceNumber", locale)} maxLength={80} autoComplete="off" />
          <TextField name="expense_date" type="date" label={t("po.invoiceDate", locale)} defaultValue={todayLocal()} />
        </DialogPair>
        <InvoiceAmount invoice={invoice} label={t("po.invoiceAmount", locale)} locale={locale} />
        <InvoiceSplit invoice={invoice} locale={locale}>
          {over == null ? null : Math.abs(over) < 100 ? (
            <p className="font-medium text-status-ok">{t(before ? "po.matchesRest" : "po.matchesOrder", locale)}</p>
          ) : over > 0 ? (
            <p className="font-medium text-status-due">{t("po.overOrder", locale).replace("{x}", rands(over))}</p>
          ) : (
            <p>{t("po.underOrder", locale).replace("{x}", rands(-over))}</p>
          )}
        </InvoiceSplit>
        <Field label={t("expenses.receiptLabel", locale)} htmlFor="order-receipt" className="sm:col-span-2">
          <PhotoOrFile id="order-receipt" name="receipt" takeLabel={t("upload.takePhoto", locale)} chooseLabel={t("upload.chooseFile", locale)} />
        </Field>
        <InvoiceVat invoice={invoice} registered={vatRegistered} vatNumber={vatNumber ?? undefined} locale={locale} />
        <DialogSection title={t("po.moreDetails", locale)}>
          <ExpenseCategoryField defaultValue="parts" locale={locale} />
          <TextField name="paid_on" type="date" label={t("expenses.paidOn", locale)} hint={t("expenses.paidOnHint", locale)} />
          <TextField name="description" label={t("expenses.description", locale)} fieldClassName="sm:col-span-2" />
        </DialogSection>
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">{t("po.convertSave", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
