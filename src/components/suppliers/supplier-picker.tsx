"use client";

import { useRef, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { NEW_SUPPLIER, type SupplierOption } from "@/lib/suppliers";
import { SelectField, TextField } from "@/components/ui/field";
import { useFieldsReturning } from "@/components/ui/fields-restored";

/**
 * Who something is bought from: a supplier out of the book, or the name of somebody new. Read by `chosenSupplier`.
 *
 * Picking keeps one business from being written three ways, and so from owing money under three names. But the invoice is
 * from whoever the workshop bought from this morning, so a new name is one choice away and nobody has to file a supplier
 * first. With nobody in the book yet it is one box to type in.
 */
export function SupplierPicker({ suppliers, chosen, label, locale }: {
  suppliers: readonly SupplierOption[];
  /** Who it is now: a record (kept on offer when it is no longer in use), or only a name that was typed. */
  chosen?: { id: string | null; name: string };
  label: string;
  locale: Lang;
}) {
  const known = chosen?.id && !suppliers.some((s) => s.id === chosen.id) ? [{ id: chosen.id, name: chosen.name }, ...suppliers] : suppliers;
  const [id, setId] = useState(chosen ? (chosen.id ?? NEW_SUPPLIER) : "");
  const [typed, setTyped] = useState(chosen && !chosen.id ? chosen.name : "");
  const picks = known.length > 0;
  const box = useRef<HTMLDivElement>(null);
  useFieldsReturning(box, (sent) => setTyped(sent("supplier_name")[0] ?? ""));
  return (
    <div ref={box} className="contents">
      {picks ? (
        <SelectField name="supplier_id" label={label} value={id} onChange={(e) => setId(e.target.value)} required>
          <option value="" disabled>{t("supplier.pick", locale)}</option>
          {known.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value={NEW_SUPPLIER}>{t("supplier.pickNew", locale)}</option>
        </SelectField>
      ) : null}
      {!picks || id === NEW_SUPPLIER ? (
        <TextField
          name="supplier_name" label={picks ? t("supplier.newName", locale) : label} defaultValue={typed}
          required maxLength={200} autoComplete="off"
        />
      ) : null}
    </div>
  );
}
