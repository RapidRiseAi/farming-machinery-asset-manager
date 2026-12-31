import type { ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Disclosure } from "@/components/ui/disclosure";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { rands } from "@/lib/money";
import { correctionsFor, type DocKind, type DocStatus } from "@/lib/partner-docs";
import { voidDocument, createCreditNote, createDebitNote, writeOffDocument } from "@/app/(app)/documents/actions";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";

export type CorrectionDoc = {
  id: string;
  kind: DocKind;
  status: DocStatus;
  number: string;
  /**
   * What is genuinely still owed: total less payments AND less anything already credited
   * back. Not the raw balance, an invoice with a credit note against it owes less than
   * `total − paid`, and a confirmation naming the wrong figure is worse than none.
   */
  outstanding_cents: number;
};

/**
 * "Something is wrong with this document."
 *
 * The panel exists because the honest answer used to be "phone the customer". A sent
 * document was correctly locked, and the only escape was a cancel button that erased the
 * farm's cost entry without recording a reason, so the number moved and nothing said
 * why.
 *
 * The ways to be wrong are named in the words a partner would use rather than in
 * accounting vocabulary, each with the one button that puts it right:
 *
 *   something on it is wrong → change it; the version before is kept with the reason.
 *                              First, because for a customer who pays off a monthly
 *                              statement one corrected line reads better than three
 *                              lines that net to the same number.
 *   the amount is wrong      → a credit or a debit note. The customer's account shows what
 *                              was billed AND what was credited back, which is what
 *                              actually happened.
 *   it should not exist      → void it, with a reason. Number and history stay; the money
 *                              stands down.
 *   never sent               → delete it (handled by the draft's own menu, not here).
 *
 * Voiding is behind a reason box because a void with no explanation is how a statement
 * ends up unexplainable six months later. Closed until asked for (29 Dec 2026, open
 * request 48): it is needed on one document in fifty and it filled a phone's screen on all
 * of them.
 */
export function CorrectionPanel({
  doc,
  revise,
  canBuild,
  locale,
}: {
  doc: CorrectionDoc;
  /** A note is a document of its own: only on a plan that makes them here. */
  canBuild: boolean;
  /** "Change it", on a document that may be changed in place. */
  revise?: ReactNode;
  locale: Lang;
}) {
  const options = correctionsFor(doc).filter((o) => o !== "delete" && (canBuild || o !== "credit"));
  if (options.length === 0 && !revise) return null;

  return (
    <Disclosure summary={t("correct.title", locale)} className="print:hidden">
      <p className="text-sm text-ink-muted">{t("correct.intro", locale)}</p>
      <ul className="mt-1 divide-y divide-edge-soft">
        {revise ? (
          <Way title={t("correct.onItWrong", locale)} hint={t("correct.onItWrongHint", locale)}>{revise}</Way>
        ) : null}

        {options.includes("credit") ? (
          <>
            {/* Money back to the customer. Kept alongside the edit form rather than instead
                of it, because a refund on an invoice the customer has already PAID has to be
                its own event, you cannot correct that away, and 0417 refuses to. */}
            <Way title={t("correct.overcharged", locale)} hint={t("correct.overchargedHint", locale)}>
              <NoteDialog
                action={createCreditNote}
                documentId={doc.id}
                trigger={t("correct.startCredit", locale)}
                title={t("correct.overcharged", locale)}
                reasonHint={t("correct.reasonHint", locale)}
                fieldId="credit-reason"
                locale={locale}
              />
            </Way>
            {/* The other half of an adjustment, and the one AutoVault has that we did not:
                the invoice was too LOW. Without it, a part left off an invoice could only
                become a second invoice, which reads as an unrelated charge on a statement. */}
            <Way title={t("correct.undercharged", locale)} hint={t("correct.underchargedHint", locale)}>
              <NoteDialog
                action={createDebitNote}
                documentId={doc.id}
                trigger={t("correct.startDebit", locale)}
                title={t("correct.undercharged", locale)}
                reasonHint={t("correct.debitReasonHint", locale)}
                fieldId="debit-reason"
                locale={locale}
              />
            </Way>
          </>
        ) : null}

        {options.includes("write_off") ? (
          <Way title={t("correct.neverPaying", locale)} hint={t("correct.neverPayingHint", locale)}>
            <ConfirmDialog
              action={writeOffDocument}
              triggerLabel={t("correct.writeOff", locale)}
              triggerVariant="secondary"
              triggerSize="sm"
              triggerFullWidth
              title={t("correct.writeOffTitle", locale).replace("{number}", doc.number)}
              intro={t("correct.writeOffBody", locale)}
              facts={[{ label: t("correct.stillOwed", locale), value: rands(doc.outstanding_cents) }]}
              consequences={[
                t("correct.writeOffConsequence1", locale),
                t("correct.writeOffConsequence2", locale),
                t("correct.writeOffConsequence3", locale),
              ]}
              confirmLabel={t("correct.writeOff", locale)}
              cancelLabel={t("common.cancel", locale)}
              closeLabel={t("ui.close", locale)}
            >
              <input type="hidden" name="document_id" value={doc.id} />
              <Field label={t("correct.writeOffReason", locale)} hint={t("correct.writeOffReasonHint", locale)} htmlFor="writeoff_reason" required>
                <Input id="writeoff_reason" name="reason" required minLength={3} maxLength={500} />
              </Field>
            </ConfirmDialog>
          </Way>
        ) : null}

        {options.includes("void") ? (
          <Way title={t("correct.shouldNotExist", locale)} hint={t("correct.shouldNotExistHint", locale)}>
            <ConfirmDialog
              action={voidDocument}
              triggerLabel={t("correct.void", locale)}
              triggerVariant="secondary"
              triggerSize="sm"
              triggerFullWidth
              title={t("correct.voidTitle", locale).replace("{number}", doc.number)}
              intro={t("correct.voidBody", locale)}
              consequences={[t("correct.voidConsequence1", locale), t("correct.voidConsequence2", locale)]}
              confirmLabel={t("correct.void", locale)}
              cancelLabel={t("common.cancel", locale)}
              closeLabel={t("ui.close", locale)}
            >
              <input type="hidden" name="document_id" value={doc.id} />
              <Field label={t("correct.voidReason", locale)} hint={t("correct.voidReasonHint", locale)} htmlFor="void_reason" required>
                <Input id="void_reason" name="void_reason" required minLength={3} maxLength={500} />
              </Field>
            </ConfirmDialog>
          </Way>
        ) : null}
      </ul>
    </Disclosure>
  );
}

/** One thing that can be wrong, and the one button that puts it right. */
function Way({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-3 py-4 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="font-semibold text-ink">{title}</p>
        <p className="mt-0.5 text-sm text-ink-muted">{hint}</p>
      </div>
      <div className="shrink-0 sm:min-w-44">{children}</div>
    </li>
  );
}

/** A credit or debit note begins with why. */
function NoteDialog({ action, documentId, trigger, title, reasonHint, fieldId, locale }: {
  action: (formData: FormData) => Promise<void>;
  documentId: string;
  trigger: string;
  title: string;
  reasonHint: string;
  fieldId: string;
  locale: Lang;
}) {
  return (
    <DialogForm trigger={trigger} triggerVariant="secondary" triggerSize="sm" triggerFullWidth title={title} description={t("correct.noteNext", locale)} closeLabel={t("ui.close", locale)} size="md">
      <form action={action}>
        <RequestIdInput action="documents:create-note" />
        <input type="hidden" name="document_id" value={documentId} />
        <DialogFields columns={1}>
          <Field label={t("correct.reason", locale)} hint={reasonHint} htmlFor={fieldId}>
            <Input id={fieldId} name="reason" maxLength={200} />
          </Field>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton>{trigger}</SubmitButton>
        </DialogActions>
      </form>
    </DialogForm>
  );
}
