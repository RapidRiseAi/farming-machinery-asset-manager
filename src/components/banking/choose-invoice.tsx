"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { SelectField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { DocumentsIcon } from "@/components/ui/icons";
import { confirmMatch } from "@/app/(app)/banking/actions";

/** An invoice that is still owed, as the list to pick from shows it. */
export type OpenInvoice = { id: string; label: string; owedCents: number };

/**
 * The invoice a payment was for, picked by hand: a customer who paid a part, or wrote no number, is on nobody's list of
 * suggestions, and the payment had to be typed over on the invoice with the bank line left standing (30 Dec 2026).
 *
 * One that owes less than came in cannot be picked, because the rest of the money would then be nowhere.
 */
export function ChooseInvoice({ lineId, cents, title, invoices, menu = false, locale }: {
  lineId: string;
  cents: number;
  /** The bank line, over the form: who, how much, when. */
  title: string;
  invoices: readonly OpenInvoice[];
  /** As a row of the line's menu instead of a button under it. */
  menu?: boolean;
  locale: Lang;
}) {
  return (
    <DialogForm
      trigger={t("bank.chooseInvoice", locale)} triggerIcon={<DocumentsIcon />} triggerLook={menu ? "menuItem" : "button"}
      triggerVariant="secondary" triggerSize="sm" title={t("bank.chooseInvoiceTitle", locale)} description={title}
      closeLabel={t("ui.close", locale)} size="md"
    >
      <Pick lineId={lineId} cents={cents} invoices={invoices} locale={locale} />
    </DialogForm>
  );
}

function Pick({ lineId, cents, invoices, locale }: { lineId: string; cents: number; invoices: readonly OpenInvoice[]; locale: Lang }) {
  const [id, setId] = useState("");
  const left = (invoices.find((i) => i.id === id)?.owedCents ?? 0) - cents;
  return (
    <form action={confirmMatch}>
      <input type="hidden" name="line_id" value={lineId} />
      <input type="hidden" name="target_kind" value="invoice" />
      <DialogFields columns={1}>
        <SelectField name="target_id" label={t("bank.whichInvoice", locale)} value={id} onChange={(e) => setId(e.target.value)} required>
          <option value="" disabled>{t("bank.pickInvoice", locale)}</option>
          {invoices.map((i) => <option key={i.id} value={i.id} disabled={i.owedCents < cents}>{`${i.label} · ${rands(i.owedCents)}`}</option>)}
        </SelectField>
        {id ? (
          <p className="rounded-xl bg-surface-sunken px-3.5 py-2.5 text-sm text-ink-muted" aria-live="polite">
            {left === 0 ? t("bank.paysInFull", locale) : t("bank.leavesOwed", locale).replace("{x}", rands(left))}
          </p>
        ) : invoices.some((i) => i.owedCents < cents) ? (
          <p className="text-sm text-ink-muted">{t("bank.owesLess", locale)}</p>
        ) : null}
      </DialogFields>
      <DialogActions cancelLabel={t("common.cancel", locale)} note={t("bank.confirmFootnote", locale)}>
        <SubmitButton>{t("bank.recordPayment", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
