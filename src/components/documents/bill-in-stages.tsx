"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands, parseRandsToCents } from "@/lib/money";
import { amountBox, typedNumber } from "@/lib/typed-number";
import { TextField, SelectField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { billQuoteStage } from "@/app/(app)/documents/actions";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { DialogActions, DialogFields, DialogForm, DialogPair } from "@/components/ui/dialog-form";
import type { ButtonVariant } from "@/components/ui/button";
import { segmentClass, segmentedBarClass } from "@/components/ui/segmented";

export type QuoteBilling = {
  quoted_cents: number;
  billed_cents: number;
  draft_cents: number;
  remaining_cents: number;
  over_billed: boolean;
  invoice_count: number;
};

/**
 * "Bill part of this job."
 *
 * A deposit up front and a payment on completion are the same act to a ledger, an
 * invoice for part of an agreed job, so this is one control, not two features. The
 * quick buttons are the amounts a workshop actually says out loud (half up front, the
 * rest at the end); the amount box is there for everything else.
 *
 * It shows what has already been billed against the quote, because the question a
 * partner has at this moment is never "what does the job cost", they wrote the quote -
 * it is "how much of it have I already asked for".
 *
 * One button on the quote's card, with the figures inside the pop-up (29 Dec 2026, open request 48): it was a card of
 * its own with a paragraph and a table, on every quote.
 */
export function BillInStages({
  documentId,
  billing,
  triggerVariant = "secondary",
  locale,
}: {
  documentId: string;
  billing: QuoteBilling;
  triggerVariant?: ButtonVariant;
  locale: Lang;
}) {
  return (
    <DialogForm
      trigger={t("stage.open", locale)}
      triggerVariant={triggerVariant}
      title={t("stage.title", locale)}
      description={t("stage.intro", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <StageForm documentId={documentId} billing={billing} locale={locale} />
    </DialogForm>
  );
}

function StageForm({ documentId, billing, locale }: { documentId: string; billing: QuoteBilling; locale: Lang }) {
  const [amount, setAmount] = useState("");
  const [percent, setPercent] = useState("");

  const typed = parseRandsToCents(amount);
  const pct = typedNumber(percent);
  const willBe =
    typed != null && typed > 0
      ? typed
      : pct != null && pct > 0
        ? Math.round((billing.quoted_cents * pct) / 100)
        : 0;
  const rest = amountBox(billing.remaining_cents);

  return (
    <form action={billQuoteStage} className="flex flex-col gap-4">
      <RequestIdInput action="documents:bill-stage" />
      <input type="hidden" name="document_id" value={documentId} />

      <dl className="grid grid-cols-[1fr,auto] gap-x-6 gap-y-1 rounded-xl bg-surface-sunken px-3.5 py-3 text-sm">
        <dt className="text-ink-muted">{t("stage.quoted", locale)}</dt>
        <dd className="text-right tabular-nums text-ink">{rands(billing.quoted_cents)}</dd>
        {billing.billed_cents > 0 ? (
          <>
            <dt className="text-ink-muted">{t("stage.billed", locale)}</dt>
            <dd className="text-right tabular-nums text-ink">{rands(billing.billed_cents)}</dd>
          </>
        ) : null}
        {billing.draft_cents > 0 ? (
          <>
            <dt className="text-ink-muted">{t("stage.inDraft", locale)}</dt>
            <dd className="text-right tabular-nums text-ink">{rands(billing.draft_cents)}</dd>
          </>
        ) : null}
        <dt className="font-medium text-ink">{t("stage.remaining", locale)}</dt>
        <dd className="text-right font-semibold tabular-nums text-ink">{rands(billing.remaining_cents)}</dd>
      </dl>

      {/* Billing past the quote is allowed, jobs grow, but it is never a silent thing. */}
      {billing.over_billed ? <p className="text-sm text-status-warn">{t("stage.overBilled", locale)}</p> : null}

      <DialogFields columns={1}>
        <div className={segmentedBarClass()} role="group" aria-label={t("stage.percent", locale)}>
          {[25, 50, 75].map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={amount === "" && pct === p}
              onClick={() => { setPercent(String(p)); setAmount(""); }}
              className={segmentClass(amount === "" && pct === p)}
            >
              {p}%
            </button>
          ))}
          <button
            type="button"
            aria-pressed={amount !== "" && amount === rest}
            onClick={() => { setAmount(rest); setPercent(""); }}
            className={segmentClass(amount !== "" && amount === rest)}
          >
            {t("stage.theRest", locale)}
          </button>
        </div>

        <DialogPair>
          <TextField
            name="percent" id="stage_percent" inputMode="decimal" label={t("stage.percent", locale)}
            value={percent} onChange={(e) => { setPercent(e.target.value); setAmount(""); }}
            required={amount.trim() === ""}
          />
          <TextField
            name="amount" id="stage_amount" inputMode="decimal" label={t("stage.amount", locale)}
            value={amount} onChange={(e) => { setAmount(e.target.value); setPercent(""); }}
          />
        </DialogPair>

        <SelectField name="billing_stage" label={t("stage.which", locale)} defaultValue={billing.invoice_count === 0 ? "deposit" : "progress"}>
          <option value="deposit">{t("stage.kindDeposit", locale)}</option>
          <option value="progress">{t("stage.kindProgress", locale)}</option>
          <option value="final">{t("stage.kindFinal", locale)}</option>
        </SelectField>
        <TextField name="stage_label" label={t("stage.label", locale)} hint={t("stage.labelHint", locale)} maxLength={120} />
      </DialogFields>

      <dl className="grid grid-cols-[1fr,auto] items-baseline gap-y-1 rounded-xl bg-surface-sunken px-3.5 py-3 text-sm" aria-live="polite">
        <dt className="font-medium text-ink">{t("stage.preview", locale)}</dt>
        <dd className="text-right text-base font-semibold tabular-nums text-ink">{rands(willBe)}</dd>
        {willBe > billing.remaining_cents ? <dd className="col-span-2 text-status-warn">{t("stage.previewOver", locale)}</dd> : null}
      </dl>

      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton>{t("stage.create", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
