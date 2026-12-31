"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { PlusIcon } from "@/components/ui/icons";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { blankLine, LineCards, LinesTotal, linesTotalCents, type LineRow } from "./line-cards";

type Props = {
  /** What the lines go on, under the name the action reads: a draft, a standing invoice, or a purchase order. */
  owner: { name: "document_id" | "schedule_id" | "order_id"; id: string };
  action: (formData: FormData) => Promise<void>;
  /** The action's name for "once per tap" (`runOnce`). */
  requestAction: "documents:add-line" | "recurring:add-line" | "orders:add-line";
  /** Items on a purchase order have no kind, and their price may not be known yet. */
  what?: "billed" | "bought";
  vatRateBps: number;
  locale: Lang;
};

/** Lines for a draft, a standing invoice or an order, one or many in one save, from the place where they will stand. */
export function AddLines({ first, ...form }: Props & {
  /** Nothing on it yet: this is the next step, so it is the filled button. */
  first: boolean;
}) {
  const { locale } = form;
  return (
    <DialogForm
      trigger={t("doc.addLines", locale)}
      triggerIcon={<PlusIcon />}
      triggerVariant={first ? "primary" : "secondary"}
      triggerClassName={first ? undefined : "max-sm:w-full"}
      title={t("doc.addLines", locale)}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <AddLinesForm {...form} />
    </DialogForm>
  );
}

function AddLinesForm({ owner, action, requestAction, what, vatRateBps, locale }: Props) {
  const [rows, setRows] = useState<LineRow[]>([blankLine(0)]);
  const [inclusive, setInclusive] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-3">
      <RequestIdInput action={requestAction} />
      <input type="hidden" name={owner.name} value={owner.id} />
      <LineCards
        rows={rows} onChange={setRows} inclusive={inclusive} onInclusive={setInclusive} vatRateBps={vatRateBps}
        locale={locale} priceName="line_unit_price" inclusiveName="lines_incl_vat" idPrefix="al" what={what}
      />
      <LinesTotal label={t("doc.linesTotal", locale)} cents={linesTotalCents(rows, inclusive, vatRateBps)} locale={locale} />
      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton variant="primary">
          {rows.length > 1 ? t("doc.saveLines", locale).replace("{n}", String(rows.length)) : t("doc.saveLine", locale)}
        </SubmitButton>
      </DialogActions>
    </form>
  );
}
