"use client";

import { useEffect, useRef } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFields, DialogPair } from "@/components/ui/dialog-form";
import { SelectField, TextField } from "@/components/ui/field";
import { CloseIcon, PlusIcon } from "@/components/ui/icons";
import { exVatCents, parseRandsToCents, rands } from "@/lib/money";
import { documentTotals, DOC_LINE_KINDS, NEW_DOC_MAX_LINES, type DocLineKind } from "@/lib/partner-docs";
import { typedQty, figureStart } from "@/lib/typed-number";
import { useFieldsReturning } from "@/components/ui/fields-restored";

/**
 * The lines of a quote or an invoice, one card per line: what was done, how many, the price, and what kind of line it is.
 *
 * One editor for the three places lines are typed (29 Dec 2026, open request 48): a new document, more lines on a draft,
 * and the change of one that went out. Each had its own, so a draft took its lines one at a time with a page load
 * between them. "Add another line" puts a new card under the last with the cursor in it.
 *
 * The boxes hold what was typed: a box written over with the figure it made after every key could not take "1250" at all.
 *
 * A purchase order's items are typed in the same cards (`what="bought"`, 30 Dec 2026): there is no kind of line to
 * choose, and the price may be left out, because on the phone it is often not known yet.
 */
export type LineRow = { key: number; kind: DocLineKind; partNo: string; description: string; qty: string; price: string };

export const blankLine = (key: number): LineRow => ({ key, kind: "part", partNo: "", description: "", qty: "1", price: "" });

const qtyOf = (row: LineRow) => Math.max(0, typedQty(row.qty) ?? 0);
const centsOf = (row: LineRow) => parseRandsToCents(row.price) ?? 0;

/**
 * What these lines come to, VAT in, added up as the document will be: a price typed with VAT in it is kept without it,
 * and a discount on the whole document comes off before the VAT.
 */
export function linesTotalCents(rows: LineRow[], inclusive: boolean, vatRateBps: number, discountCents = 0): number {
  const lines = rows.map((r) => ({
    qty: qtyOf(r),
    unit_price_cents: inclusive ? exVatCents(centsOf(r), vatRateBps) : centsOf(r),
    discount_cents: 0,
  }));
  return documentTotals(lines, vatRateBps, discountCents).totalCents;
}

export function LineCards({
  rows,
  onChange,
  inclusive,
  onInclusive,
  vatRateBps,
  locale,
  priceName,
  inclusiveName,
  idPrefix,
  optional = false,
  what = "billed",
}: {
  rows: LineRow[];
  onChange: (update: (rows: LineRow[]) => LineRow[]) => void;
  inclusive: boolean;
  onInclusive: (inclusive: boolean) => void;
  /** 0 when the partner charges no VAT: prices then have nothing to include. Left out when it is not known here. */
  vatRateBps?: number;
  locale: Lang;
  /** What the action calls the price and the VAT tick; the other names are the same everywhere. */
  priceName: string;
  inclusiveName: string;
  idPrefix: string;
  /** A document may be started without a line: only a row somebody began is asked to be finished. */
  optional?: boolean;
  what?: "billed" | "bought";
}) {
  const list = useRef<HTMLOListElement>(null);
  const focusOn = useRef<number | null>(null);
  useEffect(() => {
    if (focusOn.current == null) return;
    list.current?.querySelector<HTMLInputElement>(`#${idPrefix}-d${focusOn.current}`)?.focus();
    focusOn.current = null;
  }, [rows.length, idPrefix]);

  useFieldsReturning(list, (sent) => {
    const [qty, price, kind, partNo] = ["line_qty", priceName, "line_kind", "line_part_no"].map(sent);
    const back = sent("line_description").map((description, i): LineRow => ({
      key: i, description, qty: figureStart(qty[i], 3), price: figureStart(price[i], 2),
      kind: DOC_LINE_KINDS.find((k) => k === kind[i]) ?? "part", partNo: partNo[i] ?? "",
    }));
    if (back.length > 0) onChange(() => back);
  });

  const set = (key: number, patch: Partial<LineRow>) => onChange((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const bought = what === "bought";
  const partNumber = (r: LineRow) => (
    <TextField
      name="line_part_no" id={`${idPrefix}-p${r.key}`} label={t("doc.linePartNo", locale)} maxLength={200} autoComplete="off"
      value={r.partNo} onChange={(e) => set(r.key, { partNo: e.target.value })}
    />
  );
  const add = () => {
    const key = Math.max(0, ...rows.map((r) => r.key)) + 1;
    focusOn.current = key;
    onChange((all) => [...all, blankLine(key)]);
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ol ref={list} className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <li key={r.key} className="rounded-2xl border border-sand-200 bg-surface p-3" data-line-row="">
            <div className="mb-1 flex min-h-10 items-center justify-between gap-2">
              <span className="text-sm font-bold text-ink">{t("doc.newLineN", locale).replace("{n}", String(i + 1))}</span>
              {rows.length > 1 ? (
                <Button
                  type="button"
                  variant="icon"
                  size="sm"
                  aria-label={t("doc.newLineRemove", locale).replace("{n}", String(i + 1))}
                  onClick={() => onChange((all) => all.filter((x) => x.key !== r.key))}
                >
                  <CloseIcon aria-hidden />
                </Button>
              ) : null}
            </div>
            <DialogFields columns={1}>
              <TextField
                name="line_description" id={`${idPrefix}-d${r.key}`} label={t(bought ? "po.lineDescription" : "doc.lineDescription", locale)}
                required={!optional || r.price.trim() !== "" || r.partNo.trim() !== ""} maxLength={2000} autoComplete="off"
                value={r.description} onChange={(e) => set(r.key, { description: e.target.value })}
              />
              <DialogPair>
                <TextField
                  name="line_qty" id={`${idPrefix}-q${r.key}`} inputMode="decimal" step="0.001" label={t("doc.lineQty", locale)} required={!optional}
                  value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })}
                />
                <TextField
                  name={priceName} id={`${idPrefix}-u${r.key}`} inputMode="decimal" label={t("doc.lineUnitRands", locale)} required={!optional && !bought}
                  value={r.price} onChange={(e) => set(r.key, { price: e.target.value })}
                />
              </DialogPair>
              {bought ? partNumber(r) : (
                <DialogPair>
                  <SelectField
                    name="line_kind" id={`${idPrefix}-k${r.key}`} label={t("doc.lineKind", locale)}
                    value={r.kind} onChange={(e) => set(r.key, { kind: e.target.value as DocLineKind })}
                  >
                    {DOC_LINE_KINDS.map((k) => <option key={k} value={k}>{t(`lineKind.${k}`, locale)}</option>)}
                  </SelectField>
                  {partNumber(r)}
                </DialogPair>
              )}
            </DialogFields>
          </li>
        ))}
      </ol>
      {rows.length < NEW_DOC_MAX_LINES ? (
        <Button type="button" variant="secondary" fullWidth leftIcon={<PlusIcon />} onClick={add}>
          {t("doc.anotherLine", locale)}
        </Button>
      ) : null}
      {vatRateBps === 0 ? null : (
        <Checkbox name={inclusiveName} checked={inclusive} onChange={(e) => onInclusive(e.target.checked)} label={t("doc.newLinesInclVat", locale)} />
      )}
    </div>
  );
}

/** What it comes to, live, above the button that saves it. `was` is what stands on the document now. */
export function LinesTotal({ label, cents, was, locale }: { label: string; cents: number; was?: number; locale: Lang }) {
  return (
    <dl className="grid grid-cols-[1fr,auto] items-baseline gap-y-1 rounded-xl bg-surface-sunken px-3.5 py-3 text-sm" aria-live="polite">
      {was != null ? (
        <>
          <dt className="text-ink-muted">{t("revise.wasTotal", locale)}</dt>
          <dd className="text-right tabular-nums text-ink-muted line-through">{rands(was)}</dd>
        </>
      ) : null}
      <dt className="font-medium text-ink">{label}</dt>
      <dd className="text-right text-base font-semibold tabular-nums text-ink">{rands(cents)}</dd>
    </dl>
  );
}
