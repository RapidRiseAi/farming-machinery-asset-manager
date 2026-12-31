import type { ReactNode } from "react";
import { addReading } from "@/app/(app)/machines/[id]/reading-actions";
import { OfflineForm } from "@/components/offline/offline-form";
import type { ButtonSize, ButtonVariant } from "@/components/ui/button";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { lastReadingLine, meterUnit, todayLocal } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";

/**
 * The box takes no less than the last reading. A last reading finer than the box's own steps of 0.1 would make every
 * honest answer "not a valid value" in the browser, so then the server alone judges.
 */
export function lowestReading(reading: number | null): number {
  if (reading == null) return 0;
  const tenths = Math.round(reading * 10);
  return Math.abs(reading * 10 - tenths) < 1e-6 ? tenths / 10 : 0;
}

/**
 * Write down the hours or the kilometres: the thing drivers do most, one form wherever it is offered (29 Dec 2026).
 * The vehicle list and the vehicle's own page each drew it, and a driver's home sent him to another page to find it.
 * The same offline-capable form everywhere, so a reading taken out of signal is kept on the phone.
 */
export function LogReadingDialog({
  machine,
  locale,
  id,
  returnTo,
  operators = [],
  driver = "",
  trigger,
  triggerIcon,
  variant = "secondary",
  size = "md",
  fullWidth,
}: {
  machine: {
    id: string;
    farm_id: string;
    name: string;
    meter_type: string | null;
    current_reading: number | null;
    current_reading_date: string | null;
  };
  locale: Lang;
  /** Tells this form's boxes from the same form's elsewhere on the page. */
  id: string;
  /** Where the person is: they stay there. Left out, the vehicle's own page. */
  returnTo?: string;
  /** Who may have driven it, where the page asks. */
  operators?: { id: string; name: string }[];
  driver?: string;
  /** The button's own words; "Log km" or "Log hours" when left out. */
  trigger?: ReactNode;
  triggerIcon?: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}) {
  const label = t(machine.meter_type === "km" ? "machines.logKm" : "machines.logHours", locale);
  const today = todayLocal();
  return (
    <DialogForm
      trigger={trigger ?? label}
      triggerIcon={triggerIcon}
      triggerVariant={variant}
      triggerSize={size}
      triggerFullWidth={fullWidth}
      title={label}
      description={machine.name}
      closeLabel={t("ui.close", locale)}
      size="md"
    >
      <OfflineForm action={addReading} type="log_reading" scope="app" locale={locale}>
        <RequestIdInput action="readings:add" />
        <input type="hidden" name="machine_id" value={machine.id} />
        <input type="hidden" name="farm_id" value={machine.farm_id} />
        {returnTo ? <input type="hidden" name="return_to" value={returnTo} /> : null}
        <DialogFields columns={1}>
          <Field
            label={`${t("machine.newReading", locale)} (${meterUnit(machine.meter_type ?? "hours", locale)})`}
            htmlFor={`${id}-reading`}
            hint={lastReadingLine(machine.current_reading, machine.meter_type, machine.current_reading_date, locale) ?? undefined}
            required
          >
            <Input
              id={`${id}-reading`}
              name="reading"
              type="number"
              inputMode="decimal"
              step="0.1"
              min={lowestReading(machine.current_reading)}
              required
            />
          </Field>
          <Field label={t("machine.date", locale)} htmlFor={`${id}-reading-date`}>
            <Input id={`${id}-reading-date`} name="reading_date" type="date" defaultValue={today} max={today} />
          </Field>
          {operators.length > 0 ? (
            <Field label={t("machine.driver", locale)} htmlFor={`${id}-driver`}>
              <Select id={`${id}-driver`} name="driver_user_id" defaultValue={driver}>
                <option value="">{t("machines.noOperator", locale)}</option>
                {operators.map((op) => (
                  <option key={op.id} value={op.id}>{op.name}</option>
                ))}
              </Select>
            </Field>
          ) : null}
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("machine.log", locale)}</SubmitButton>
        </DialogActions>
      </OfflineForm>
    </DialogForm>
  );
}
