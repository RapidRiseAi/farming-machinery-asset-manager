"use client";

import { t, type Lang } from "@/lib/i18n";
import { amountBox } from "@/lib/typed-number";
import type { ExpenseCategory } from "@/lib/expenses";
import type { SupplierOption } from "@/lib/suppliers";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field, TextField } from "@/components/ui/field";
import { PhotoOrFile } from "@/components/ui/photo-or-file";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { ReceiptIcon } from "@/components/ui/icons";
import { ExpenseCategoryField, InvoiceReads, InvoiceVat, useInvoiceMoney } from "@/components/expenses/invoice-parts";
import { SupplierPicker } from "@/components/suppliers/supplier-picker";
import { recordPurchase } from "@/app/(app)/banking/actions";

/** What the form opens with: the supplier the line names, and what the last purchase from them was. */
export type PurchaseStart = {
  supplier: { id: string | null; name: string };
  category: ExpenseCategory;
  percent: string;
  claimable: boolean;
  reference: string;
};

type Props = {
  line: { id: string; cents: number };
  start: PurchaseStart;
  suppliers: readonly SupplierOption[];
  /** The workshop charges VAT itself, so it may claim this back. */
  vatRegistered: boolean;
  locale: Lang;
};

/** Money that went out for something nobody had written down yet, as a purchase that is paid. */
export function RecordPurchase({ title, menu = false, ...form }: Props & {
  /** The bank line, over the form: who, how much, when. */
  title: string;
  /** As a row of the line's menu instead of a button under it. */
  menu?: boolean;
}) {
  const { locale } = form;
  return (
    <DialogForm
      trigger={t("bank.recordPurchase", locale)} triggerIcon={<ReceiptIcon />} triggerLook={menu ? "menuItem" : "button"}
      triggerVariant="secondary" triggerSize="sm" title={t("bank.recordPurchaseTitle", locale)} description={title}
      closeLabel={t("ui.close", locale)} size="lg"
    >
      <PurchaseFields {...form} />
    </DialogForm>
  );
}

function PurchaseFields({ line, start, suppliers, vatRegistered, locale }: Props) {
  // How much is the bank's, and so are the days: only how much of it is VAT is still a question.
  const invoice = useInvoiceMoney({ amount: amountBox(line.cents), percent: start.percent });
  return (
    <form action={recordPurchase}>
      <RequestIdInput action="banking:record-purchase" />
      <input type="hidden" name="line_id" value={line.id} />
      <DialogFields>
        <SupplierPicker suppliers={suppliers} chosen={start.supplier} label={t("expenses.supplier", locale)} locale={locale} />
        <ExpenseCategoryField defaultValue={start.category} locale={locale} />
        <TextField
          name="reference" label={t("expenses.reference", locale)} hint={t("expenses.referenceHint", locale)} defaultValue={start.reference}
        />
        <Field label={t("expenses.receiptLabel", locale)} hint={t("expenses.receiptHint", locale)} htmlFor="purchase_receipt">
          <PhotoOrFile id="purchase_receipt" name="receipt" takeLabel={t("upload.takePhoto", locale)} chooseLabel={t("upload.chooseFile", locale)} />
        </Field>
        <div className="empty:hidden sm:col-span-2"><InvoiceReads invoice={invoice} locale={locale} /></div>
        <InvoiceVat invoice={invoice} registered={vatRegistered} claimable={start.claimable} locale={locale} />
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton>{t("bank.recordPurchase", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
