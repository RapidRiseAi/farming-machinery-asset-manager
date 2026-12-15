import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import type { QuoteCalculation, QuoteDraft } from "./model";

// Stable across browsers with different ICU data.
export const decimal = (n: number) =>
  String(Number(n.toFixed(3))).replace(".", ",");
export function duration(minutes: number) {
  const s = Math.round(minutes * 60),
    h = Math.floor(s / 3600),
    m = Math.floor(s / 60) % 60;
  return (
    [
      h ? h + " h" : "",
      m || (h && s % 60) ? m + " min" : "",
      s % 60 ? (s % 60) + " s" : "",
    ]
      .filter(Boolean)
      .join(" ") || "0 min"
  );
}
export function distanceLabel(km: number) {
  return `${decimal(km)} km × R5/km`;
}
export function labourLabel(r: QuoteCalculation, once: boolean, locale: Lang) {
  const minutes = once ? r.setupMinutes : r.monthlyMinutes;
  const lines = r.lines.filter((l) => l.oneOff === once);
  return (
    duration(minutes) +
    (lines.some((l) => l.pricing)
      ? " · " + t("dfy.prices.itemRates", locale)
      : " × R500/h")
  );
}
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
    `${units}  ${decimal(l.units)}${l.repeats === 1 ? "" : " × " + decimal(l.repeats)}  ·  ${period}`,
    l.frequency === "working_day"
      ? `${q.workingDays} ${t("dfy.workingDays", locale)}`
      : "",
    `${decimal(l.minutes)} min ${t("dfy.each", locale)}`,
    l.humanPercent !== 100 ? `${decimal(l.humanPercent)}% Fleetwise` : "",
    l.limited
      ? `${duration(l.staffMinutes)} × R500/h`
      : l.pricing?.mode === "unit"
        ? `${duration(l.staffMinutes)} · ${rands(l.pricing.cents)} ${t("dfy.each", locale)}`
        : l.pricing?.mode === "total"
          ? `${duration(l.staffMinutes)} · ${t("dfy.prices.fixed", locale)}`
          : `${duration(l.staffMinutes)} × ${l.pricing ? rands(l.pricing.cents) : "R500"}/h`,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function taxLabel(q: QuoteDraft, locale: Lang) {
  return q.taxMode === "none"
    ? t("dfy.taxNone", locale)
    : `${t("dfy.taxInclusive", locale)} (${decimal(q.taxPercent)}%)`;
}
export function discountLabel(q: QuoteDraft, once: boolean, locale: Lang) {
  const percent = once ? q.setupDiscountPercent : q.discountPercent;
  const label = t(once ? "dfy.offer.once" : "dfy.offer.monthly", locale);
  return label + (percent ? " (" + decimal(percent) + "%)" : "");
}

// The call screen, customer preview and PDF share the same price schedule.
export function promotionRows(
  q: QuoteDraft,
  r: QuoteCalculation,
  locale: Lang,
) {
  const tr = (key: string) => t("dfy.offer." + key, locale);
  const rows: [string, number][] = [];
  if (r.discountCents) {
    const period = q.ongoingDiscount
      ? tr("every")
      : q.discountMonths === 1
        ? tr("first")
        : tr("period") + " " + q.discountMonths;
    rows.push(
      [discountLabel(q, false, locale), -r.discountCents],
      [t("dfy.monthly", locale) + " · " + period, r.introductory.grossCents],
    );
    if (!q.ongoingDiscount)
      rows.push([
        tr("from") + " " + (q.discountMonths + 1),
        r.standard.grossCents,
      ]);
  }
  if (r.setupDiscountCents)
    rows.push([discountLabel(q, true, locale), -r.setupDiscountCents]);
  if (rows.length > 0 && (!q.ongoingDiscount || r.setupDiscountCents)) {
    rows.push([
      tr(q.ongoingDiscount ? "firstSaving" : "saving"),
      r.discountCents * (q.ongoingDiscount ? 1 : q.discountMonths) +
        r.setupDiscountCents,
    ]);
  }
  return rows;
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
  if (r.monthlyLabourCents)
    rows.push([
      t("dfy.labour", locale) + " · " + labourLabel(r, false, locale),
      r.monthlyLabourCents,
    ]);
  if (q.monthlyKm)
    rows.push([
      t("dfy.monthlyTravel", locale) + " · " + distanceLabel(q.monthlyKm),
      r.monthlyTravelCents,
    ]);
  vat(r.standard);
  add("monthlyTotal", r.standard.grossCents);
  if (r.discountCents) {
    rows.push([discountLabel(q, false, locale), -r.discountCents]);
    vat(r.introductory);
    add(
      q.ongoingDiscount ? "offer.after" : "introTotal",
      r.introductory.grossCents,
    );
  }
  if (r.setupLabourCents)
    rows.push([
      t("dfy.setupLabour", locale) + " · " + labourLabel(r, true, locale),
      r.setupLabourCents,
    ]);
  if (q.setupKm)
    rows.push([
      t("dfy.setupTravel", locale) + " · " + distanceLabel(q.setupKm),
      r.setupTravelCents,
    ]);
  if (r.setupDiscountCents)
    rows.push([discountLabel(q, true, locale), -r.setupDiscountCents]);
  if (r.oneOff.grossCents) vat(r.oneOff);
  add("oneOff", r.oneOff.grossCents);
  add("firstMonth", r.firstMonthCents);
  return rows;
}
