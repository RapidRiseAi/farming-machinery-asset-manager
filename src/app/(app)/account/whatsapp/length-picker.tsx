"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";

/** The ready-made lengths, in hours. 0 = no end. The database accepts 1 to 8760 hours or 0. */
export const PRESET_HOURS = [12, 24, 168, 720] as const;
export const MAX_HOURS = 8760;

export type Length = { hours: number | null; acceptRisk: boolean };

/**
 * How long WhatsApp may answer (20261216150000): a ready-made length, a custom one in hours or days,
 * or no end, which is only ever chosen by ticking that it is at one's own risk. `maxHours` is the
 * longest allowed (the business's limit for its team); `allowNoEnd` lets "no end" be offered.
 * `standard` offers a first choice that means "the business default" (hours null), for the owner's
 * team limit.
 */
export function LengthPicker({
  id,
  locale,
  label,
  hint,
  value,
  onChange,
  maxHours,
  allowNoEnd,
  noEndLabel,
  riskLabel,
  standard,
  disabled,
}: {
  id: string;
  locale: Lang;
  label: string;
  hint?: string;
  value: Length;
  onChange: (next: Length) => void;
  maxHours: number;
  allowNoEnd: boolean;
  noEndLabel: string;
  riskLabel: string;
  standard?: string;
  disabled?: boolean;
}) {
  const presets = PRESET_HOURS.filter((h) => h <= maxHours);
  const initialMode =
    value.hours === null ? "standard" : value.hours === 0 ? "none" : (presets as readonly number[]).includes(value.hours) ? String(value.hours) : "custom";
  const [mode, setMode] = useState<string>(standard || value.hours !== null ? initialMode : String(presets.at(-1) ?? 12));
  const [amount, setAmount] = useState<string>(value.hours && initialMode === "custom" ? String(value.hours % 24 === 0 ? value.hours / 24 : value.hours) : "");
  const [unit, setUnit] = useState<"hours" | "days">(value.hours && value.hours % 24 === 0 ? "days" : "hours");

  function customHours(nextAmount: string, nextUnit: "hours" | "days"): number | null {
    const n = Number(nextAmount);
    if (!Number.isFinite(n) || n <= 0) return null;
    const hours = Math.round(nextUnit === "days" ? n * 24 : n);
    return Math.min(Math.max(hours, 1), maxHours);
  }

  return (
    <div className="flex flex-col gap-2">
      <Field label={label} htmlFor={id} hint={hint}>
        <Select
          id={id}
          value={mode}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.value;
            setMode(next);
            if (next === "standard") onChange({ hours: null, acceptRisk: false });
            else if (next === "none") onChange({ hours: 0, acceptRisk: false });
            else if (next === "custom") onChange({ hours: customHours(amount, unit), acceptRisk: false });
            else onChange({ hours: Number(next), acceptRisk: false });
          }}
        >
          {standard ? <option value="standard">{standard}</option> : null}
          {presets.map((h) => (
            <option key={h} value={h}>{t(`whatsapp.for${h}h`, locale)}</option>
          ))}
          <option value="custom">{t("whatsapp.forCustom", locale)}</option>
          {allowNoEnd ? <option value="none">{noEndLabel}</option> : null}
        </Select>
      </Field>
      {mode === "custom" ? (
        <div className="flex items-end gap-2">
          <Field label={t("whatsapp.customAmount", locale)} htmlFor={`${id}-amount`} className="min-w-0 flex-1">
            <Input
              id={`${id}-amount`}
              type="number"
              inputMode="numeric"
              min={1}
              value={amount}
              disabled={disabled}
              onChange={(e) => {
                setAmount(e.target.value);
                onChange({ hours: customHours(e.target.value, unit), acceptRisk: false });
              }}
            />
          </Field>
          <Field label={t("whatsapp.customUnit", locale)} htmlFor={`${id}-unit`} className="min-w-0 flex-1">
            <Select
              id={`${id}-unit`}
              value={unit}
              disabled={disabled}
              onChange={(e) => {
                const next = e.target.value === "days" ? "days" : "hours";
                setUnit(next);
                onChange({ hours: customHours(amount, next), acceptRisk: false });
              }}
            >
              <option value="hours">{t("whatsapp.unitHours", locale)}</option>
              <option value="days">{t("whatsapp.unitDays", locale)}</option>
            </Select>
          </Field>
        </div>
      ) : null}
      {mode === "custom" && maxHours < MAX_HOURS ? (
        <p className="text-sm text-sand-600">{t("whatsapp.customMax", locale).replace("{max}", describeHours(maxHours, locale))}</p>
      ) : null}
      {mode === "none" ? (
        <div className="rounded-xl border border-callout-warn-edge bg-callout-warn-bg p-3">
          <Checkbox
            name={`${id}-risk`}
            checked={value.acceptRisk}
            disabled={disabled}
            onChange={(e) => onChange({ hours: 0, acceptRisk: e.target.checked })}
            label={riskLabel}
          />
        </div>
      ) : null}
    </div>
  );
}

/** "12 hours", "3 days", "1 week", "1 month", or "no end", in the person's language. */
export function describeHours(hours: number | null | undefined, locale: Lang): string {
  if (hours === 0) return t("whatsapp.noEndShort", locale);
  if (!hours) return t("whatsapp.for720h", locale);
  if ((PRESET_HOURS as readonly number[]).includes(hours)) return t(`whatsapp.for${hours}h`, locale);
  if (hours % 24 === 0) return t("whatsapp.nDays", locale).replace("{n}", String(hours / 24));
  return t("whatsapp.nHours", locale).replace("{n}", String(hours));
}
