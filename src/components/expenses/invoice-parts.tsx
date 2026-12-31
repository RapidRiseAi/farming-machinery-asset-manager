"use client";

import { useId, useState, type ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands, parseRandsToCents } from "@/lib/money";
import { percentToBps } from "@/lib/format";
import { EXPENSE_CATEGORIES, invoiceMoney, type ExpenseCategory } from "@/lib/expenses";
import { amountBox, figureBox } from "@/lib/typed-number";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogSection } from "@/components/ui/dialog-form";
import { Field, SelectField, TextField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/**
 * The money of a supplier's invoice, asked for the same way wherever one is recorded: a purchase, the invoice of an
 * order, a standing cost, a line on the bank statement.
 *
 * The person types the big number off the paper and sees at once how it was read ("That is R1 000,00 + R150,00 VAT"),
 * which is what stops an amount with VAT in it going in as one without. The VAT their paper says may differ from the
 * rate; that one counts, and the total stays what was paid (`invoiceMoney`, which the server uses too: `expenseMoney`).
 */
export function useInvoiceMoney(start: { amount?: string; inclusive?: boolean; percent: string; ownVat?: string }) {
  const [amount, setAmount] = useState(start.amount ?? "");
  const [inclusive, setInclusive] = useState(start.inclusive ?? true);
  const [percent, setPercent] = useState(start.percent);
  const [ownVat, setOwnVat] = useState(start.ownVat ?? "");
  const rateBps = percentToBps(percent) ?? 0;
  const typedCents = parseRandsToCents(amount) ?? 0;
  const byRate = invoiceMoney({ typedCents, inclusive, rateBps });
  const money = invoiceMoney({ typedCents, inclusive, rateBps, ownVatCents: parseRandsToCents(ownVat) });
  return { amount, setAmount, inclusive, setInclusive, percent, setPercent, ownVat, setOwnVat, rateBps, typedCents, byRate, ...money };
}
export type InvoiceMoney = ReturnType<typeof useInvoiceMoney>;

/** A stored invoice as it was typed: with its VAT in, and their own VAT only when the rate does not give it. */
export function typedInvoice(stored: { amount_cents: number; vat_cents: number; vat_rate_bps: number }) {
  const totalCents = stored.amount_cents + stored.vat_cents;
  const byRate = invoiceMoney({ typedCents: totalCents, inclusive: true, rateBps: stored.vat_rate_bps });
  return {
    amount: amountBox(totalCents),
    percent: figureBox(stored.vat_rate_bps / 100),
    ownVat: byRate.vatCents === stored.vat_cents ? "" : amountBox(stored.vat_cents),
  };
}

export function InvoiceAmount({ invoice, label, locale }: { invoice: InvoiceMoney; label?: string; locale: Lang }) {
  const id = useId();
  return (
    <Field label={label ?? t("expenses.amount", locale)} htmlFor={id} required>
      <Input id={id} name="amount" inputMode="decimal" required value={invoice.amount} onChange={(e) => invoice.setAmount(e.target.value)} />
    </Field>
  );
}

/** Under the amount: whether the VAT is in it, and how that was read. There is nothing to ask or to say at 0%. */
export function InvoiceSplit({ invoice, locale, children }: { invoice: InvoiceMoney; locale: Lang; children?: ReactNode }) {
  if (invoice.rateBps === 0 && !children) return null;
  return (
    <div className="flex flex-col gap-2 sm:col-span-2">
      {invoice.rateBps > 0 ? (
        <Checkbox
          name="amount_incl_vat" checked={invoice.inclusive} onChange={(e) => invoice.setInclusive(e.target.checked)}
          label={t("expenses.inclVat", locale)}
        />
      ) : null}
      <InvoiceReads invoice={invoice} locale={locale}>{children}</InvoiceReads>
    </div>
  );
}

/** What is about to go on the books, live. `children` is what a screen compares it with. */
export function InvoiceReads({ invoice, locale, children }: { invoice: InvoiceMoney; locale: Lang; children?: ReactNode }) {
  const { typedCents, rateBps, exCents, vatCents, byRate } = invoice;
  if (typedCents <= 0 || (rateBps === 0 && !children)) return null;
  const figure = (cents: number) => <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{rands(cents)}</span>;
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-surface-sunken px-3.5 py-2.5 text-sm text-ink-muted" aria-live="polite">
      {rateBps > 0 ? (
        <p>
          {t("expenses.splitPreview", locale)} {figure(exCents)} + {figure(vatCents)} {t("expenses.splitVat", locale)} = {figure(exCents + vatCents)}
        </p>
      ) : null}
      {/* More than the rate gives is a slip of the finger (1 500 for 150): no paper says it. */}
      {rateBps > 0 && vatCents > byRate.vatCents + 100 ? <p className="font-medium text-status-due">{t("expenses.vatTooMuch", locale)}</p> : null}
      {children}
    </div>
  );
}

/** The rest of the VAT, folded: right as it stands for nearly every slip, and its closed row says what it holds. */
export function InvoiceVat({ invoice, registered, claimable = true, vatNumber = "", locale }: {
  invoice: InvoiceMoney;
  /** The workshop charges VAT itself, so it may claim this back. Without that the question has one answer (0490). */
  registered: boolean;
  claimable?: boolean;
  vatNumber?: string;
  locale: Lang;
}) {
  const id = useId();
  const { rateBps, byRate } = invoice;
  return (
    <DialogSection title={t("expenses.vatDetail", locale)}>
      <Field label={t("expenses.vatPercent", locale)} htmlFor={`${id}-rate`}>
        <div className="relative">
          <Input
            id={`${id}-rate`} name="vat_percent" inputMode="decimal" min={0} max={100} className="pr-9"
            value={invoice.percent} onChange={(e) => invoice.setPercent(e.target.value)}
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-base font-medium text-ink-muted" aria-hidden>%</span>
        </div>
      </Field>
      {rateBps > 0 ? (
        <Field label={t("expenses.vatAmount", locale)} htmlFor={`${id}-vat`} hint={t("expenses.vatAmountHint", locale)}>
          <Input
            id={`${id}-vat`} name="vat_amount" inputMode="decimal" placeholder={amountBox(byRate.vatCents)}
            value={invoice.ownVat} onChange={(e) => invoice.setOwnVat(e.target.value)}
          />
        </Field>
      ) : null}
      <div className="sm:col-span-2">
        {registered ? (
          <Checkbox name="vat_claimable" defaultChecked={claimable} label={t("expenses.claimable", locale)} hint={t("expenses.claimableHint", locale)} />
        ) : (
          <p className="rounded-xl bg-surface-sunken px-3.5 py-2.5 text-sm text-ink-muted">{t("expenses.claimableNotRegistered", locale)}</p>
        )}
      </div>
      <TextField
        name="supplier_vat_number" label={t("expenses.supplierVat", locale)} hint={t("expenses.supplierVatHint", locale)}
        defaultValue={vatNumber} fieldClassName="sm:col-span-2"
      />
    </DialogSection>
  );
}

export function ExpenseCategoryField({ label, defaultValue, locale }: { label?: string; defaultValue: ExpenseCategory; locale: Lang }) {
  return (
    <SelectField name="category" label={label ?? t("expenses.category", locale)} defaultValue={defaultValue}>
      {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{t(`expenseCategory.${c}`, locale)}</option>)}
    </SelectField>
  );
}
