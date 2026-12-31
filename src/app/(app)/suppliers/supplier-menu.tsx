import { t, type Lang } from "@/lib/i18n";
import { errorMessage } from "@/lib/errors";
import { ActionMenu } from "@/components/ui/action-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field, TextField, TextareaField } from "@/components/ui/field";
import { TrashIcon, PauseIcon, PlayIcon, EditIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { deleteSupplier, setSupplierActive, updateSupplier } from "./actions";

export type SupplierDetails = {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  vat_number: string | null;
  account_number: string | null;
  payment_terms_days: number | null;
  notes: string | null;
  active: boolean;
};

/** What went wrong with a supplier, in words, on the list and on the supplier's own page. */
export function supplierError(code: string | undefined, locale: Lang) {
  if (code === "duplicate") return t("supplier.errDuplicate", locale);
  if (code === "need-name") return t("supplier.errNeedName", locale);
  if (code === "not-found") return t("supplier.errNotFound", locale);
  return errorMessage(code, locale);
}

/** What was agreed with them, in one line: when to pay, and the numbers to quote. */
export function supplierTerms(row: Pick<SupplierDetails, "payment_terms_days" | "account_number" | "vat_number">, locale: Lang): string[] {
  return [
    row.payment_terms_days != null
      ? row.payment_terms_days > 0
        ? t("supplier.payWithin", locale).replace("{n}", String(row.payment_terms_days))
        : t("supplier.payOnCollection", locale)
      : null,
    row.account_number ? `${t("supplier.accountShort", locale)} ${row.account_number}` : null,
    row.vat_number ? `${t("supplier.vatShort", locale)} ${row.vat_number}` : null,
  ].filter((v): v is string => v != null);
}

/**
 * Edit, stop using and remove, on the supplier's own page. They sat behind a labelled "Actions" button on every row of
 * the list, beside "Open their account" (28 Dec 2026, open request 48): two buttons a supplier, eight suppliers to a
 * screen, and the one figure the list is opened for squeezed in between. The row opens the page now.
 */
export function SupplierMenu({ row, locale }: { row: SupplierDetails; locale: Lang }) {
  const closeLabel = t("ui.close", locale);
  return (
    <ActionMenu title={row.name} label={t("common.actions", locale)} closeLabel={closeLabel}>
      <DialogForm
        triggerLook="menuItem" triggerIcon={<EditIcon />}
        trigger={t("supplier.editOpen", locale)}
        title={t("supplier.editOpen", locale)}
        description={row.name}
        closeLabel={closeLabel}
      >
        <form action={updateSupplier}>
          <input type="hidden" name="supplier_id" value={row.id} />
          <DialogFields>
            <TextField id="supplier_name" name="name" label={t("supplier.name", locale)} defaultValue={row.name} required />
            <TextField id="supplier_contact" name="contact_person" label={t("supplier.contact", locale)} defaultValue={row.contact_person ?? ""} />
            <TextField id="supplier_phone" name="phone" type="tel" label={t("supplier.phone", locale)} defaultValue={row.phone ?? ""} />
            <TextField id="supplier_email" name="email" type="email" label={t("supplier.email", locale)} defaultValue={row.email ?? ""} />
            <TextField id="supplier_vat" name="vat_number" label={t("supplier.vatNumber", locale)} defaultValue={row.vat_number ?? ""} />
            <TextField id="supplier_account" name="account_number" label={t("supplier.accountNumber", locale)} defaultValue={row.account_number ?? ""} />
            <Field label={t("supplier.terms", locale)} htmlFor="supplier_terms">
              <Input id="supplier_terms" name="payment_terms_days" inputMode="numeric" defaultValue={row.payment_terms_days != null ? String(row.payment_terms_days) : ""} />
            </Field>
            <TextField id="supplier_address" name="address" label={t("supplier.address", locale)} defaultValue={row.address ?? ""} />
            <div className="sm:col-span-2">
              <TextareaField id="supplier_notes" name="notes" label={t("supplier.notes", locale)} rows={2} defaultValue={row.notes ?? ""} />
            </div>
          </DialogFields>
          <DialogActions cancelLabel={t("common.cancel", locale)}>
            <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
          </DialogActions>
        </form>
      </DialogForm>

      {/* Stopping is reversible and touches no history, so it is a plain submit; removing is neither, so it is not. */}
      <form action={setSupplierActive}>
        <input type="hidden" name="supplier_id" value={row.id} />
        <input type="hidden" name="active" value={row.active ? "0" : "1"} />
        <SubmitButton look="menuItem" leftIcon={row.active ? <PauseIcon /> : <PlayIcon />}>{row.active ? t("supplier.deactivate", locale) : t("supplier.reactivate", locale)}</SubmitButton>
      </form>

      <ConfirmDialog
        action={deleteSupplier}
        triggerLook="menuItem"
        triggerLabel={t("common.remove", locale)}
        triggerIcon={<TrashIcon />}
        title={t("supplier.deleteTitle", locale)}
        intro={row.name}
        consequencesTitle={t("confirm.whatHappens", locale)}
        consequences={[t("supplier.deleteConsequence1", locale), t("supplier.deleteConsequence2", locale)]}
        footnote={t("supplier.deleteFootnote", locale)}
        confirmLabel={t("common.remove", locale)}
        cancelLabel={t("confirm.keepIt", locale)}
        closeLabel={closeLabel}
      >
        <input type="hidden" name="supplier_id" value={row.id} />
      </ConfirmDialog>
    </ActionMenu>
  );
}
