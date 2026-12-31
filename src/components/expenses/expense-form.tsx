"use client";

import { t, type Lang } from "@/lib/i18n";
import { todayLocal } from "@/lib/format";
import type { SupplierOption } from "@/lib/suppliers";
import { Field, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogForm, DialogFields, DialogSection, DialogActions } from "@/components/ui/dialog-form";
import { PlusIcon, EditIcon } from "@/components/ui/icons";
import { createExpense, updateExpense } from "@/app/(app)/expenses/actions";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { PhotoOrFile } from "@/components/ui/photo-or-file";
import { SupplierPicker } from "@/components/suppliers/supplier-picker";
import { ExpenseCategoryField, InvoiceAmount, InvoiceSplit, InvoiceVat, useInvoiceMoney, typedInvoice } from "./invoice-parts";
import { type Expense } from "@/lib/expenses";

/**
 * Writing down a supplier's invoice, in the order the paper is read, in a dialog: who, how much, when, what for, and the
 * slip itself. The VAT and the extras (their number, when it was paid, a note) are two folds, because they are right as
 * they stand for nearly every till slip.
 *
 * One that was written down wrong is changed in the same form, out of its row's menu (30 Dec 2026, open request 48): it
 * could only be removed and typed again, photo and all. Its photo has rows of its own in that menu.
 *
 * The fields are a component of their own inside the dialog, so they mount when it opens and a second invoice never
 * starts with the first one's amount still typed in.
 */
export function ExpenseForm({ expense, ...form }: Omit<FieldsProps, "expense"> & { expense?: EditedExpense }) {
  const { locale } = form;
  return (
    <DialogForm
      trigger={t(expense ? "common.edit" : "expenses.addButton", locale)}
      triggerIcon={expense ? <EditIcon /> : <PlusIcon />}
      triggerLook={expense ? "menuItem" : "button"}
      title={t(expense ? "expenses.editTitle" : "expenses.addTitle", locale)}
      closeLabel={t("ui.close", locale)}
      size="lg"
    >
      <ExpenseFields {...form} expense={expense} />
    </DialogForm>
  );
}

export type EditedExpense = Pick<
  Expense,
  "id" | "supplier_name" | "supplier_vat_number" | "reference" | "category" | "description" | "expense_date" | "paid_on"
  | "amount_cents" | "vat_rate_bps" | "vat_cents" | "vat_claimable"
> & {
  supplier_id: string | null;
  /** Matched to a line of the bank statement, which says when it was paid. */
  from_bank: boolean;
};

type FieldsProps = { locale: Lang; vatRegistered: boolean; suppliers: readonly SupplierOption[]; expense: EditedExpense | undefined };

function ExpenseFields({ locale, vatRegistered, suppliers, expense }: FieldsProps) {
  const invoice = useInvoiceMoney(expense ? typedInvoice(expense) : { percent: vatRegistered ? "15" : "0" });
  return (
    <form action={expense ? updateExpense : createExpense}>
      {expense ? <input type="hidden" name="expense_id" value={expense.id} /> : <RequestIdInput action="expenses:create" />}
      <DialogFields>
        <SupplierPicker
          suppliers={suppliers} chosen={expense ? { id: expense.supplier_id, name: expense.supplier_name } : undefined}
          label={t("expenses.supplier", locale)} locale={locale}
        />
        <InvoiceAmount invoice={invoice} locale={locale} />
        <TextField
          name="expense_date"
          type="date"
          label={t("expenses.date", locale)}
          hint={t("expenses.dateHint", locale)}
          defaultValue={expense?.expense_date ?? todayLocal()}
        />
        <InvoiceSplit invoice={invoice} locale={locale} />
        <ExpenseCategoryField defaultValue={expense?.category ?? "parts"} locale={locale} />

        {/* Optional at capture, because the paper is usually still in the bakkie. The row
            and the VAT return carry the warning until it arrives. */}
        {expense ? null : (
          <Field
            label={t("expenses.receiptLabel", locale)}
            hint={t("expenses.receiptHint", locale)}
            htmlFor="expense_receipt"
          >
            <PhotoOrFile
              id="expense_receipt" name="receipt" takeLabel={t("upload.takePhoto", locale)} chooseLabel={t("upload.chooseFile", locale)}
            />
          </Field>
        )}

        <InvoiceVat
          invoice={invoice} registered={vatRegistered} claimable={expense?.vat_claimable} vatNumber={expense?.supplier_vat_number ?? undefined}
          locale={locale}
        />

        <DialogSection title={t("expenses.moreDetail", locale)}>
          <TextField
            name="reference" label={t("expenses.reference", locale)} hint={t("expenses.referenceHint", locale)} defaultValue={expense?.reference ?? ""}
          />
          {expense?.from_bank ? null : (
            <TextField
              name="paid_on" type="date" label={t("expenses.paidOn", locale)} hint={t("expenses.paidOnHint", locale)} defaultValue={expense?.paid_on ?? ""}
            />
          )}
          <div className="sm:col-span-2">
            <TextField name="description" label={t("expenses.description", locale)} defaultValue={expense?.description ?? ""} />
          </div>
        </DialogSection>
      </DialogFields>

      {/* A purchase changed after its VAT was sent in changes that return, the same as one taken off. */}
      <DialogActions cancelLabel={t("common.cancel", locale)} note={expense ? t("expenses.deleteConsequence", locale) : undefined}>
        <SubmitButton>{t(expense ? "common.save" : "expenses.save", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
