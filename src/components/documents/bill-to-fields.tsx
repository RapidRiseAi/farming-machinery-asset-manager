import { t, type Lang } from "@/lib/i18n";
import { TextareaField, TextField } from "@/components/ui/field";
import type { BillTo } from "@/lib/partner-docs";

/**
 * Who a document is made out to, as it prints.
 *
 * The same boxes on a new document, on a draft and on the change of one that went out (29 Dec 2026, open request 48).
 * "Please put our VAT number on it" is the commonest thing a customer asks once the invoice arrives, and after the
 * document existed there was no box to type it in.
 *
 * Goes inside a `DialogSection` or `DialogFields`: the short ones stand side by side on a wide screen.
 */
export function BillToFields({ value, nameRequired = false, locale }: {
  value?: Partial<BillTo>;
  nameRequired?: boolean;
  locale: Lang;
}) {
  return (
    <>
      <TextField
        fieldClassName="sm:col-span-2" name="bill_to_name" label={t("doc.billToName", locale)} required={nameRequired}
        maxLength={200} autoComplete="off" defaultValue={value?.bill_to_name ?? ""}
      />
      <TextField
        fieldClassName="sm:col-span-2" name="bill_to_contact" label={t("doc.billToContact", locale)}
        maxLength={200} autoComplete="off" defaultValue={value?.bill_to_contact ?? ""}
      />
      <TextField name="bill_to_email" label={t("doc.billToEmail", locale)} type="email" autoComplete="off" defaultValue={value?.bill_to_email ?? ""} />
      <TextField name="bill_to_phone" label={t("doc.billToPhone", locale)} type="tel" autoComplete="off" defaultValue={value?.bill_to_phone ?? ""} />
      <TextareaField
        fieldClassName="sm:col-span-2" name="bill_to_address" label={t("doc.billToAddress", locale)} hint={t("doc.billToAddressHint", locale)}
        rows={2} maxLength={1000} defaultValue={value?.bill_to_address ?? ""}
      />
      <TextField
        name="bill_to_vat_number" label={t("doc.billToVat", locale)} hint={t("doc.billToVatHint", locale)}
        maxLength={60} autoComplete="off" defaultValue={value?.bill_to_vat_number ?? ""}
      />
      <TextField
        name="bill_to_reg_number" label={t("doc.billToReg", locale)}
        maxLength={60} autoComplete="off" defaultValue={value?.bill_to_reg_number ?? ""}
      />
    </>
  );
}
