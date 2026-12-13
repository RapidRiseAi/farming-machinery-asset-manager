import { t, type Lang } from "@/lib/i18n";
import type { QuoteCalculation, QuoteDraft } from "./model";

// Stable across browsers with different ICU data.
export const decimal = (n: number) =>
  String(Number(n.toFixed(3))).replace(".", ",");
export function lineDetail(
  l: QuoteCalculation["lines"][number],
  q: QuoteDraft,
  locale: Lang,
) {
  const units =
    l.basis === "manual"
      ? t("dfy.units", locale)
      : t(`dfy.basisOptions.${l.basis}`, locale);
  const period = t(`dfy.frequencies.${l.frequency}`, locale);
  return [
    `${units}   ${decimal(l.units)} × ${decimal(l.repeats)}   ·   ${period}`,
    l.frequency === "working_day"
      ? `${q.workingDays} ${t("dfy.workingDays", locale)}`
      : "",
    `${decimal(l.minutes)} min × ${l.people} ${t("dfy.staff", locale)}`,
    l.humanPercent !== 100 ? `${decimal(l.humanPercent)}% Fleetwise` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function taxLabel(q: QuoteDraft, locale: Lang) {
  return q.taxMode === "none"
    ? t("dfy.taxNone", locale)
    : `${t(q.taxMode === "inclusive" ? "dfy.taxInclusive" : "dfy.taxExclusive", locale)} (${decimal(q.taxPercent)}%)`;
}
export function totals(q: QuoteDraft, r: QuoteCalculation, locale: Lang) {
  const rows: [string, number][] = [];
  const add = (k: string, amount: number) => {
    rows.push([t("dfy." + k, locale), amount]);
  };
  const vat = (v: QuoteCalculation["standard"]) => {
    if (q.taxMode !== "none") {
      add("subtotal", v.netCents);
      add("vat", v.vatCents);
    }
  };
  if (r.monthlyLabourCents) add("labour", r.monthlyLabourCents);
  if (r.monthlyExtrasCents) add("extras", r.monthlyExtrasCents);
  if (r.allowanceCents)
    rows.push([
      `${t("dfy.allowanceLine", locale)} (${decimal(q.allowancePercent)}%)`,
      r.allowanceCents,
    ]);
  vat(r.standard);
  add("monthlyTotal", r.standard.grossCents);
  if (q.discountPercent) {
    rows.push([
      `${t("dfy.discountLine", locale)} (${decimal(q.discountPercent)}% × ${q.discountMonths} ${t("dfy.months", locale)})`,
      -r.discountCents,
    ]);
    vat(r.introductory);
    add("introTotal", r.introductory.grossCents);
  }
  if (r.oneOff.grossCents) vat(r.oneOff);
  add("oneOff", r.oneOff.grossCents);
  add("firstMonth", r.firstMonthCents);
  return rows;
}
