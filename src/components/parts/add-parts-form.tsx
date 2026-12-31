"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { MAX_PART_ROWS, partKey } from "@/lib/parts-many";
import { createPartsMany } from "@/app/(app)/parts/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogActions } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { CloseIcon, PlusIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFieldsReturning } from "@/components/ui/fields-restored";

/**
 * Add part, one or many (28 Dec 2026, open request 46, the founder: "if you choose add part ... there should be the
 * option to add another, make sure it's fast and easy to use and to add more than one", and no separate "Add many
 * parts" text button). One card per part: its number, what it is, its category and price. "Add another part" puts a
 * new card under the last and the cursor in its part number; any card but the first can be taken out again. The
 * supplier and "price includes VAT" are asked once, for them all, as one supplier's invoice is how parts arrive. A
 * part number already in the catalogue, or listed twice, is named on its card and Save waits until it is fixed.
 */
type Row = { key: number; partNo: string; description?: string; category?: string; price?: string };

export function AddPartsForm({
  locale,
  existing,
  categories,
  suppliers,
}: {
  locale: Lang;
  existing: { part_no: string; description: string | null }[];
  categories: string[];
  suppliers: string[];
}) {
  const next = useRef(1);
  const [rows, setRows] = useState<Row[]>([{ key: 0, partNo: "" }]);
  const focusRow = useRef<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const known = useMemo(() => new Map(existing.map((p) => [partKey(p.part_no), p])), [existing]);

  // The card just added gets the cursor, so the next part number is typed straight away.
  useEffect(() => {
    if (focusRow.current == null) return;
    listRef.current?.querySelector<HTMLInputElement>(`#ap-no-${focusRow.current}`)?.focus();
    focusRow.current = null;
  }, [rows.length]);

  // After a refused save every card comes back with what was on it (ui/fields-restored.ts).
  useFieldsReturning(listRef, (sent) => {
    const [descriptions, kinds, prices] = ["description", "category", "typical_cost"].map(sent);
    const back = sent("part_no").map((partNo, i): Row => ({ key: i, partNo, description: descriptions[i], category: kinds[i], price: prices[i] }));
    if (back.length === 0) return;
    next.current = back.length;
    setRows(back);
  });

  const problems = rows.map((row, i) => {
    const k = partKey(row.partNo);
    if (!k) return null;
    const there = known.get(k);
    if (there) return t("parts.quickExists", locale).replace("{desc}", there.description ?? there.part_no);
    if (rows.slice(0, i).some((other) => partKey(other.partNo) === k)) return t("parts.manyTwice", locale);
    return null;
  });
  const filled = rows.filter((row) => row.partNo.trim() !== "").length;
  // Nothing typed yet: the browser points at the first part number. A part that is there already says so at its box.
  const blocked = problems.some(Boolean);

  const add = () => {
    if (rows.length >= MAX_PART_ROWS) return;
    const key = next.current++;
    focusRow.current = key;
    setRows((list) => [...list, { key, partNo: "" }]);
  };
  const remove = (key: number) => setRows((list) => (list.length > 1 ? list.filter((row) => row.key !== key) : list));

  return (
    <form action={createPartsMany} className="flex flex-col gap-3" data-add-parts="">
      <RequestIdInput action="parts:add-many" />
      <ol ref={listRef} className="flex flex-col gap-3">
        {rows.map((row, i) => (
          <li key={row.key} className="rounded-2xl border border-sand-200 bg-surface p-3" data-part-row="">
            <div className="mb-1 flex min-h-10 items-center justify-between gap-2">
              <span className="text-sm font-bold text-ink">{t("parts.manyRow", locale).replace("{n}", String(i + 1))}</span>
              {rows.length > 1 ? (
                <button
                  type="button"
                  onClick={() => remove(row.key)}
                  aria-label={t("parts.manyRemove", locale).replace("{n}", String(i + 1))}
                  className="focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-lg text-ink-muted hover:bg-sand-200 hover:text-ink active:translate-y-px"
                >
                  <CloseIcon aria-hidden />
                </button>
              ) : null}
            </div>
            {/* Short cards, so a list of parts fits: the number and what it is across, category and price side by side. */}
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2 sm:col-span-1">
              <Field label={t("parts.partNo", locale)} htmlFor={`ap-no-${row.key}`} required={i === 0} hint={problems[i] ?? undefined}>
                <Input
                  id={`ap-no-${row.key}`}
                  name="part_no"
                  required={i === 0}
                  autoFocus={i === 0}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={80}
                  value={row.partNo}
                  invalid={Boolean(problems[i])}
                  onChange={(e) => {
                    const value = e.target.value;
                    setRows((list) => list.map((r) => (r.key === row.key ? { ...r, partNo: value } : r)));
                  }}
                />
              </Field>
              </div>
              <div className="col-span-2 sm:col-span-1">
              <Field label={t("parts.description", locale)} htmlFor={`ap-desc-${row.key}`}>
                <Input id={`ap-desc-${row.key}`} name="description" autoComplete="off" maxLength={200} defaultValue={row.description} />
              </Field>
              </div>
              <Field label={t("parts.category", locale)} htmlFor={`ap-cat-${row.key}`}>
                <Input id={`ap-cat-${row.key}`} name="category" list="ap-cat-list" autoComplete="off" maxLength={80} placeholder={t("parts.categoryPlaceholder", locale)} defaultValue={row.category} />
              </Field>
              <Field label={t("parts.price", locale)} htmlFor={`ap-cost-${row.key}`}>
                <Input id={`ap-cost-${row.key}`} name="typical_cost" inputMode="decimal" autoComplete="off" defaultValue={row.price} />
              </Field>
            </div>
          </li>
        ))}
      </ol>
      {rows.length < MAX_PART_ROWS ? (
        <Button type="button" variant="secondary" fullWidth leftIcon={<PlusIcon />} onClick={add}>
          {t("parts.manyAnother", locale)}
        </Button>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={t("parts.supplier", locale)} htmlFor="ap-sup" hint={rows.length > 1 ? t("parts.manySupplierHint", locale) : undefined}>
          <Input id="ap-sup" name="supplier" list="ap-sup-list" autoComplete="off" maxLength={120} />
        </Field>
        <Checkbox name="incl_vat" value="1" label={t("parts.inclVat", locale)} className="self-end" />
      </div>
      <datalist id="ap-cat-list">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="ap-sup-list">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary" disabled={blocked}>
          {filled > 1 ? t("parts.manySave", locale).replace("{n}", String(filled)) : t("parts.manySaveOne", locale)}
        </SubmitButton>
      </DialogActions>
    </form>
  );
}
