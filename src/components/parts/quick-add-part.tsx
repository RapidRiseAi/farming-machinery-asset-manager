"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { createPartQuick, type QuickAddState } from "@/app/(app)/parts/actions";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { SubmitButton } from "@/components/ui/submit-button";
import { useDialogForm } from "@/components/ui/dialog-form";

const INITIAL: QuickAddState = { ok: false, error: null, saved: null, count: 0 };
const key = (v: string) => v.replace(/\s+/g, "").toLowerCase();

/**
 * Adding a part, fast (founder, 12 December 2026: "adding parts to the system takes too much time").
 * Lives inside a DialogForm. The part number is checked against the catalogue as it is typed; the
 * category and supplier offer what the business already uses; "Save and add another" saves, clears
 * and puts the cursor back on the part number, so ten filters off one invoice are ten quick rows.
 */
export function QuickAddPart({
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
  const [state, formAction] = useActionState(createPartQuick, INITIAL);
  const [partNo, setPartNo] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const intentRef = useRef<"again" | "close">("again");
  const dialog = useDialogForm();
  const byKey = useMemo(() => new Map(existing.map((p) => [key(p.part_no), p])), [existing]);
  const duplicate = partNo.trim() ? byKey.get(key(partNo)) : undefined;

  useEffect(() => {
    if (!state.ok || !state.saved) return;
    if (intentRef.current === "close") {
      dialog.close();
      return;
    }
    formRef.current?.reset();
    setPartNo("");
    formRef.current?.querySelector<HTMLInputElement>("#qa-no")?.focus();
    // A new save is a new count: run on each one.
  }, [state.count]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-4" data-quick-add-part="">
      {state.ok && state.saved ? (
        <p role="status" className="rounded-lg border border-callout-ok-edge bg-callout-ok-bg px-3 py-2 text-sm text-callout-ok-ink">
          {t("parts.quickSaved", locale).replace("{part}", state.saved).replace("{n}", String(state.count))}
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className="rounded-lg border border-callout-danger-edge bg-callout-danger-bg px-3 py-2 text-sm text-callout-danger-ink">
          {t(state.error === "part-duplicate" ? "parts.quickDuplicate" : state.error === "part-no-required" ? "parts.quickNeedNo" : "parts.quickFailed", locale)}
        </p>
      ) : null}
      <Field label={t("parts.partNo", locale)} htmlFor="qa-no" required
        hint={duplicate ? t("parts.quickExists", locale).replace("{desc}", duplicate.description ?? duplicate.part_no) : undefined}>
        <Input id="qa-no" name="part_no" required autoFocus autoComplete="off" spellCheck={false}
          value={partNo} onChange={(e) => setPartNo(e.target.value)} invalid={Boolean(duplicate)} />
      </Field>
      <Field label={t("parts.description", locale)} htmlFor="qa-desc">
        <Input id="qa-desc" name="description" autoComplete="off" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("parts.category", locale)} htmlFor="qa-cat">
          <Input id="qa-cat" name="category" list="qa-cat-list" autoComplete="off" placeholder={t("parts.categoryPlaceholder", locale)} />
          <datalist id="qa-cat-list">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label={t("parts.supplier", locale)} htmlFor="qa-sup">
          <Input id="qa-sup" name="supplier" list="qa-sup-list" autoComplete="off" />
          <datalist id="qa-sup-list">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("parts.typicalCost", locale)} htmlFor="qa-cost">
          <Input id="qa-cost" name="typical_cost" inputMode="decimal" />
        </Field>
        <Checkbox name="incl_vat" value="1" label={t("parts.inclVat", locale)} className="self-end" />
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <SubmitButton variant="secondary" disabled={Boolean(duplicate)} onClick={() => { intentRef.current = "close"; }}>
          {t("parts.quickSaveClose", locale)}
        </SubmitButton>
        <SubmitButton variant="primary" disabled={Boolean(duplicate)} onClick={() => { intentRef.current = "again"; }}>
          {t("parts.quickSaveAgain", locale)}
        </SubmitButton>
      </div>
    </form>
  );
}
