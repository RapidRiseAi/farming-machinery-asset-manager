"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { SelectField, TextField } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogActions, DialogFields, DialogForm, DialogPair } from "@/components/ui/dialog-form";
import { PlusIcon, TrashIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge } from "@/components/ui/badge";
import { parseRandsToCents, rands } from "@/lib/money";
import { vatPercent } from "@/lib/format";
import { documentTotals, DOC_LINE_KINDS, type DocLine, type DocLineKind } from "@/lib/partner-docs";
import { reviseDocument } from "@/app/(app)/documents/actions";

export type ReviseLine = Pick<DocLine, "kind" | "part_no" | "description" | "qty" | "unit_price_cents">;

type ReviseProps = {
  documentId: string;
  number: string;
  lines: ReviseLine[];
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
 */
export function ReviseDocument({ revision, ...form }: ReviseProps & { revision: number }) {
  const { locale, number } = form;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t("revise.title", locale)}
          {revision > 1 ? (
            <Badge tone="info" className="ml-2 align-middle">
              {t("revise.versionN", locale).replace("{n}", String(revision))}
            </Badge>
          ) : null}
        </CardTitle>
      </CardHeader>
      <p className="mb-3 text-sm text-ink-muted">{t("revise.intro", locale)}</p>
      <DialogForm
        trigger={t("revise.open", locale)}
        triggerVariant="secondary"
        title={t("revise.title", locale)}
        description={t("revise.keptOnFile", locale).replace("{number}", number)}
        closeLabel={t("ui.close", locale)}
      >
        <ReviseForm {...form} />
      </DialogForm>
    </Card>
  );
}

/** A line as it is being typed: the figures stay the words in the box until they are saved. */
type Row = { key: number; kind: DocLineKind; partNo: string; description: string; qty: string; price: string };

const qtyOf = (row: Row) => {
  const n = Number(row.qty.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const centsOf = (row: Row) => parseRandsToCents(row.price) ?? 0;

/**
 * Prices are typed the way the partner quotes them (the VAT-inclusive switch) and stored
 * ex-VAT, exactly as on the draft line form. A correction that silently changed the basis
 * of every figure would be a worse bug than the one being corrected.
 *
 * The boxes hold what was typed (29 Dec 2026): each one used to be written over with the figure it made after every
 * key, so "1250" could not be typed into a price at all.
 */
function ReviseForm({ documentId, lines, vatRateBps, totalCents, amountPaidCents, locale }: ReviseProps) {
  const [rows, setRows] = useState<Row[]>(() =>
    lines.length > 0
      ? lines.map((l, key) => ({
          key,
          kind: l.kind,
          partNo: l.part_no ?? "",
          description: l.description,
          qty: String(l.qty),
          price: (l.unit_price_cents / 100).toFixed(2),
        }))
      : [{ key: 0, kind: "part", partNo: "", description: "", qty: "1", price: "" }],
  );
  const [inclusive, setInclusive] = useState(false);

  // What the customer will owe if this is saved. Shown live, because the number moving is
  // the whole point of opening the form.
  const willBe = inclusive
    ? rows.reduce((sum, r) => sum + Math.round(qtyOf(r) * centsOf(r)), 0)
    : documentTotals(rows.map((r) => ({ qty: qtyOf(r), unit_price_cents: centsOf(r), discount_cents: 0 })), vatRateBps).totalCents;

  const set = (key: number, patch: Partial<Row>) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => setRows((prev) => [...prev, { key: Math.max(...prev.map((r) => r.key)) + 1, kind: "part", partNo: "", description: "", qty: "1", price: "" }]);

  return (
    <form action={reviseDocument} className="flex flex-col gap-4">
      <input type="hidden" name="document_id" value={documentId} />
      <input type="hidden" name="current_vat_rate_bps" value={vatRateBps} />

      <TextField name="reason" id="revise-reason" label={t("revise.reason", locale)} hint={t("revise.reasonHint", locale)} required minLength={3} maxLength={300} />

      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-2 font-semibold text-ink">{t("revise.items", locale)}</legend>
        {rows.map((r) => (
          <div key={r.key} className="rounded-xl border border-edge-soft p-3">
            <DialogFields>
              <TextField
                name="line_description" id={`rv-d${r.key}`} label={t("revise.description", locale)} required
                value={r.description} onChange={(e) => set(r.key, { description: e.target.value })} fieldClassName="sm:col-span-2"
              />
              <DialogPair>
                <TextField
                  name="line_qty" id={`rv-q${r.key}`} inputMode="decimal" label={t("revise.qty", locale)}
                  value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })}
                />
                <TextField
                  name="line_price" id={`rv-u${r.key}`} inputMode="decimal" label={t(inclusive ? "revise.priceIncl" : "revise.priceEx", locale)}
                  value={r.price} onChange={(e) => set(r.key, { price: e.target.value })}
                />
              </DialogPair>
              <DialogPair>
                <SelectField name="line_kind" id={`rv-k${r.key}`} label={t("revise.lineKind", locale)} value={r.kind} onChange={(e) => set(r.key, { kind: e.target.value as DocLineKind })}>
                  {DOC_LINE_KINDS.map((k) => (
                    <option key={k} value={k}>{t(`lineKind.${k}`, locale)}</option>
                  ))}
                </SelectField>
                <TextField name="line_part_no" id={`rv-p${r.key}`} label={t("revise.partNo", locale)} value={r.partNo} onChange={(e) => set(r.key, { partNo: e.target.value })} />
              </DialogPair>
            </DialogFields>
            {rows.length > 1 ? (
              <Button type="button" variant="ghost" size="sm" className="mt-3" leftIcon={<TrashIcon />} onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}>
                {t("revise.removeLine", locale)}
              </Button>
            ) : null}
          </div>
        ))}
        <Button type="button" variant="secondary" size="sm" className="self-start" leftIcon={<PlusIcon />} onClick={add}>
          {t("revise.addLine", locale)}
        </Button>
      </fieldset>

      <Checkbox
        name="prices_incl_vat"
        checked={inclusive}
        onChange={(e) => setInclusive(e.target.checked)}
        label={t("revise.inclVat", locale).replace("{pct}", vatPercent(vatRateBps))}
      />

      {/* What it was, and what it is about to become. */}
      <dl className="grid grid-cols-[1fr,auto] gap-y-1 rounded-xl bg-surface-sunken p-3 text-sm">
        <dt className="text-ink-muted">{t("revise.wasTotal", locale)}</dt>
        <dd className="text-right tabular-nums text-ink-muted line-through">{rands(totalCents)}</dd>
        <dt className="font-medium text-ink">{t("revise.willBeTotal", locale)}</dt>
        <dd className="text-right font-semibold tabular-nums text-ink">{rands(willBe)}</dd>
        {amountPaidCents > 0 ? (
          <>
            <dt className="text-ink-muted">{t("revise.alreadyPaid", locale)}</dt>
            <dd className="text-right tabular-nums text-ink">{rands(amountPaidCents)}</dd>
          </>
        ) : null}
      </dl>

      {amountPaidCents > 0 && willBe < amountPaidCents ? (
        <p role="alert" className="text-sm font-medium text-status-overdue">{t("revise.belowPaid", locale)}</p>
      ) : null}

      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">{t("revise.save", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
