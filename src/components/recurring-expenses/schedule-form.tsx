"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { shortDate, todayLocal } from "@/lib/format";
import { CADENCES, advanceByCadence, type Cadence, type ExpenseSchedule } from "@/lib/recurring-expenses";
import { TextField, SelectField } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/checkbox";
import { SubmitButton } from "@/components/ui/submit-button";
import { DialogForm, DialogFields, DialogPair, DialogSection, DialogActions } from "@/components/ui/dialog-form";
import { PlusIcon } from "@/components/ui/icons";
import { ExpenseCategoryField, InvoiceAmount, InvoiceSplit, InvoiceVat, useInvoiceMoney, typedInvoice } from "@/components/expenses/invoice-parts";
import { createExpenseSchedule, updateExpenseSchedule } from "@/app/(app)/recurring-expenses/actions";
import { RequestIdInput } from "@/components/ui/request-id-input";

/**
 * A standing cost (rent, insurance, a debit order), in a dialog: what every one needs is up front, the VAT and the
 * optional extras are two folds, and the dates it will fall on are said before it is saved, so "monthly from the 31st"
 * shows what it means.
 *
 * Changing one asks the same things in the same words. It had a form of its own until 30 Dec 2026, which kept the old
 * VAT beside a new amount (R5 000 rent with the R675 of R4 500) and could not take VAT on a cost stored without it.
 */
export function ExpenseScheduleForm({ locale, vatRegistered, schedule }: { locale: Lang; vatRegistered: boolean; schedule?: ExpenseSchedule }) {
  return (
    <DialogForm
      trigger={schedule ? t("common.edit", locale) : t("recexp.addTitle", locale)}
      triggerIcon={schedule ? undefined : <PlusIcon />}
      triggerVariant={schedule ? "secondary" : "primary"}
      triggerSize={schedule ? "sm" : "md"}
      title={t(schedule ? "recexp.editTitle" : "recexp.addTitle", locale)}
      closeLabel={t("ui.close", locale)}
      size="lg"
    >
      <ScheduleFields locale={locale} vatRegistered={vatRegistered} schedule={schedule} />
    </DialogForm>
  );
}

function ScheduleFields({ locale, vatRegistered, schedule }: { locale: Lang; vatRegistered: boolean; schedule?: ExpenseSchedule }) {
  const invoice = useInvoiceMoney(schedule ? typedInvoice(schedule) : { percent: vatRegistered ? "15" : "0" });
  const [cadence, setCadence] = useState<Cadence>(schedule?.cadence ?? "monthly");
  const [start, setStart] = useState(schedule?.next_due_date ?? todayLocal());
  const then = /^\d{4}-\d{2}-\d{2}$/.test(start) ? advanceByCadence(start, cadence) : "";
  const after = then ? advanceByCadence(then, cadence) : "";

  return (
    <form action={schedule ? updateExpenseSchedule : createExpenseSchedule}>
      {schedule ? <input type="hidden" name="schedule_id" value={schedule.id} /> : <RequestIdInput action="recurring-expenses:create" />}
      <DialogFields>
        <TextField name="name" label={t("recexp.name", locale)} hint={schedule ? undefined : t("recexp.nameHint", locale)} defaultValue={schedule?.name} required />
        <TextField
          name="supplier_name" label={t("recexp.supplier", locale)} hint={schedule ? undefined : t("recexp.supplierHint", locale)}
          defaultValue={schedule?.supplier_name} required
        />
        <InvoiceAmount invoice={invoice} locale={locale} />
        <ExpenseCategoryField label={t("recexp.category", locale)} defaultValue={schedule?.category ?? "rent"} locale={locale} />
        <InvoiceSplit invoice={invoice} locale={locale} />

        <DialogPair>
          <SelectField name="cadence" label={t("recexp.howOften", locale)} value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)}>
            {CADENCES.map((c) => <option key={c} value={c}>{t(`cadence.${c}`, locale)}</option>)}
          </SelectField>
          <TextField
            name="next_due_date" type="date" label={t(schedule ? "recexp.nextDue" : "recexp.firstOn", locale)}
            value={start} onChange={(e) => setStart(e.target.value)}
          />
        </DialogPair>
        {then ? (
          <p className="text-sm text-ink-muted sm:col-span-2" aria-live="polite">
            {t("recurring.thenDates", locale).replace("{a}", shortDate(then, locale)).replace("{b}", shortDate(after, locale))}
          </p>
        ) : null}

        <div className="sm:col-span-2">
          <Checkbox name="auto_paid" defaultChecked={schedule?.auto_paid} label={t("recexp.autoPaid", locale)} hint={t("recexp.autoPaidHint", locale)} />
        </div>

        <InvoiceVat
          invoice={invoice} registered={vatRegistered} claimable={schedule?.vat_claimable} vatNumber={schedule?.supplier_vat_number ?? undefined} locale={locale}
        />

        <DialogSection title={t("expenses.moreDetail", locale)}>
          <TextField name="reference" label={t("recexp.reference", locale)} hint={t("recexp.referenceHint", locale)} defaultValue={schedule?.reference ?? ""} />
          <TextField name="ends_on" type="date" label={t("recexp.endsOn", locale)} hint={t("recexp.endsOnHint", locale)} defaultValue={schedule?.ends_on ?? ""} />
          <div className="sm:col-span-2">
            <TextField name="description" label={t("recexp.description", locale)} hint={t("recexp.descriptionHint", locale)} defaultValue={schedule?.description ?? ""} />
          </div>
        </DialogSection>
      </DialogFields>

      <DialogActions cancelLabel={t("common.cancel", locale)}>
        <SubmitButton>{t(schedule ? "common.save" : "recexp.save", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}
