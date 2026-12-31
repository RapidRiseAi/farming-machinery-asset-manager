"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { DialogActions, DialogFields, DialogForm, DialogSection } from "@/components/ui/dialog-form";
import { TextareaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { parseRandsToCents, rands } from "@/lib/money";
import type { BillTo, DocLine, PartnerDocument } from "@/lib/partner-docs";
import { reviseDocument } from "@/app/(app)/documents/actions";
import { BillToFields } from "./bill-to-fields";
import { blankLine, LineCards, LinesTotal, linesTotalCents, type LineRow } from "./line-cards";
import { amountBox, figureBox } from "@/lib/typed-number";

export type ReviseLine = Pick<DocLine, "kind" | "part_no" | "description" | "qty" | "unit_price_cents">;

/** The rest of the document that may be put right. */
export type ReviseRest = BillTo & Pick<PartnerDocument, "kind" | "subject" | "due_date" | "discount_cents" | "notes" | "terms">;

type ReviseProps = {
  documentId: string;
  number: string;
  lines: ReviseLine[];
  rest: ReviseRest;
  vatRateBps: number;
  totalCents: number;
  amountPaidCents: number;
  locale: Lang;
};

/**
 * Correct a document that has already gone out.
 *
 * A monthly-account customer never looks at an individual invoice, they pay off a
 * statement. For them, an invoice plus a credit note plus a replacement invoice, where one
 * corrected line belongs, makes the statement harder to read rather than more honest. So
 * the amount is editable, and the guarantee is that every version is kept.
 *
 * The form says that out loud before you start typing, because the person doing this
 * should know that what they are about to change is on file either way. That is not a
 * warning, it is the reason they are allowed to do it at all.
 *
 * The customer's details, the last day, the discount and the notes stand in two folds under the
 * lines (29 Dec 2026): the database has always allowed them, and the form never offered them, so
 * a VAT number left off an invoice meant voiding it.
 */
export function ReviseDocument(form: ReviseProps) {
  const { locale, number } = form;
  return (
    <DialogForm
      trigger={t("revise.open", locale)}
      triggerVariant="secondary"
      triggerSize="sm"
      triggerFullWidth
      title={t("revise.title", locale)}
      description={t("revise.keptOnFile", locale).replace("{number}", number)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <ReviseForm {...form} />
    </DialogForm>
  );
}

/**
 * Prices are typed the way the partner quotes them (the VAT-inclusive switch) and stored
 * ex-VAT, exactly as on the draft line form. A correction that silently changed the basis
 * of every figure would be a worse bug than the one being corrected.
 */
function ReviseForm({ documentId, lines, rest, vatRateBps, totalCents, amountPaidCents, locale }: ReviseProps) {
  const [rows, setRows] = useState<LineRow[]>(() =>
    lines.length > 0
      ? lines.map((l, key) => ({
          key,
          kind: l.kind,
          partNo: l.part_no ?? "",
          description: l.description,
          qty: figureBox(l.qty),
          price: amountBox(l.unit_price_cents),
        }))
      : [blankLine(0)],
  );
  const [inclusive, setInclusive] = useState(false);
  const [discount, setDiscount] = useState(() => (rest.discount_cents ? amountBox(rest.discount_cents) : ""));
  const lastDay = rest.kind === "quote" ? "doc.validUntil" : rest.kind === "invoice" ? "doc.dueBy" : null;

  // What the customer will owe if this is saved. Shown live, because the number moving is
  // the whole point of opening the form.
  const willBe = linesTotalCents(rows, inclusive, vatRateBps, parseRandsToCents(discount) ?? 0);

  return (
    <form action={reviseDocument} className="flex flex-col gap-3">
      <input type="hidden" name="document_id" value={documentId} />
      <input type="hidden" name="current_vat_rate_bps" value={vatRateBps} />

      <TextField name="reason" id="revise-reason" label={t("revise.reason", locale)} hint={t("revise.reasonHint", locale)} required minLength={3} maxLength={300} />

      <LineCards
        rows={rows} onChange={setRows} inclusive={inclusive} onInclusive={setInclusive} vatRateBps={vatRateBps}
        locale={locale} priceName="line_price" inclusiveName="prices_incl_vat" idPrefix="rv"
      />

      <DialogFields>
        <DialogSection title={t("doc.customerDetails", locale)}>
          <BillToFields value={rest} nameRequired locale={locale} />
          <TextField name="bill_to_reference" label={t("doc.theirReference", locale)} maxLength={200} autoComplete="off" defaultValue={rest.bill_to_reference ?? ""} />
        </DialogSection>
        <DialogSection title={t("doc.details", locale)}>
          {lastDay ? <TextField name="due_date" type="date" label={t(lastDay, locale)} defaultValue={rest.due_date ?? ""} /> : null}
          <TextField
            name="discount" inputMode="decimal" label={t("doc.discountRands", locale)}
            value={discount} onChange={(e) => setDiscount(e.target.value)}
          />
          <TextField fieldClassName="sm:col-span-2" name="subject" label={t("doc.newSubject", locale)} maxLength={300} defaultValue={rest.subject ?? ""} />
          <TextareaField fieldClassName="sm:col-span-2" name="notes" rows={3} label={t("doc.notes", locale)} hint={t("doc.notesHint", locale)} defaultValue={rest.notes ?? ""} />
          <TextareaField fieldClassName="sm:col-span-2" name="terms" rows={3} label={t("doc.terms", locale)} defaultValue={rest.terms ?? ""} />
        </DialogSection>
      </DialogFields>

      {/* What it was, and what it is about to become. */}
      <LinesTotal label={t("revise.willBeTotal", locale)} cents={willBe} was={totalCents} locale={locale} />

      {amountPaidCents > 0 ? (
        willBe < amountPaidCents ? (
          <p role="alert" className="text-sm font-medium text-status-overdue">{t("revise.belowPaid", locale)}</p>
        ) : (
          <p className="text-sm text-ink-muted">{t("revise.alreadyPaid", locale)}: <span className="tabular-nums">{rands(amountPaidCents)}</span></p>
        )
      ) : null}

      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">{t("revise.save", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
