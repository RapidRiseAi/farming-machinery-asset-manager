import { t, type Lang } from "@/lib/i18n";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { TextareaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

/**
 * Saying no to a quote, with a reason.
 *
 * The "no" path is deliberately as visible as the "yes", a farmer who cannot find how to
 * decline simply ignores the quote, and the partner is left guessing. Declining asks for
 * one line of reason because "too expensive" and "we fixed it ourselves" lead the partner
 * to completely different next moves, and neither is guessable from silence.
 */
export function DeclineQuote({
  locale,
  documentId,
  action,
}: {
  locale: Lang;
  documentId: string;
  action: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <DialogForm
      trigger={t("doc.decline", locale)}
      triggerVariant="secondary"
      title={t("doc.declineAsk", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <form action={action}>
        <input type="hidden" name="document_id" value={documentId} />
        <DialogFields columns={1}>
          <TextareaField
            name="reason"
            rows={3}
            label={t("doc.declineReason", locale)}
            hint={t("doc.declineReasonHint", locale)}
          />
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="danger">{t("doc.declineSend", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
