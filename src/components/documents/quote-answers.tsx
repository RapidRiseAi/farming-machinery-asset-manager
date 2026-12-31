import { t, type Lang } from "@/lib/i18n";
import { extendQuote, recordCustomerAnswer } from "@/app/(app)/documents/actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { TextareaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

/**
 * What a customer who is not on FLEETWISE answered, written down by the contractor (29 Dec 2026, open request 48).
 *
 * Most people say yes on the phone or at the counter. Only the customer's own link could record it, so such a quote stood
 * on "waiting" for ever and could not be made an invoice. A farm on FLEETWISE answers for itself: these are not offered.
 */
export function CustomerSaidYes({ documentId, name, amount, main, locale }: {
  documentId: string;
  name: string;
  amount: string;
  /** Their answer is what is being waited for: the filled button. */
  main: boolean;
  locale: Lang;
}) {
  return (
    <ConfirmDialog
      action={recordCustomerAnswer}
      triggerLabel={t("docAnswer.yes", locale)}
      triggerVariant={main ? "primary" : "secondary"}
      title={t("docAnswer.yesTitle", locale)}
      intro={t("docAnswer.yesBody", locale)}
      facts={[{ label: t("docAnswer.customer", locale), value: name }, { label: t("doc.total", locale), value: amount }]}
      confirmLabel={t("docAnswer.yes", locale)}
      cancelLabel={t("common.cancel", locale)}
      closeLabel={t("ui.close", locale)}
      tone="brand"
    >
      <input type="hidden" name="document_id" value={documentId} />
      <input type="hidden" name="answer" value="yes" />
    </ConfirmDialog>
  );
}

export function CustomerSaidNo({ documentId, locale }: { documentId: string; locale: Lang }) {
  return (
    <DialogForm trigger={t("docAnswer.no", locale)} triggerVariant="secondary" title={t("docAnswer.noTitle", locale)} closeLabel={t("ui.close", locale)} size="md">
      <form action={recordCustomerAnswer}>
        <input type="hidden" name="document_id" value={documentId} />
        <input type="hidden" name="answer" value="no" />
        <DialogFields columns={1}>
          <TextareaField name="reason" rows={3} label={t("docAnswer.noReason", locale)} maxLength={500} />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton>{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}

/** A quote that ran out: a new last day, and it is waiting for an answer again. */
export function ExtendQuote({ documentId, today, until, locale }: {
  documentId: string;
  today: string;
  /** The day it is offered to: the contractor's usual number of days from today. */
  until: string;
  locale: Lang;
}) {
  return (
    <DialogForm trigger={t("docAnswer.extend", locale)} title={t("docAnswer.extend", locale)} description={t("docAnswer.extendBody", locale)} closeLabel={t("ui.close", locale)} size="md">
      <form action={extendQuote}>
        <input type="hidden" name="document_id" value={documentId} />
        <DialogFields columns={1}>
          <TextField name="due_date" type="date" label={t("doc.validUntil", locale)} defaultValue={until} min={today} required />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton>{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
