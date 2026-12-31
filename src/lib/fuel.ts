/**
 * Fuel consumption helpers shared by the fuel page, machine detail and reports, so the
 * UI numbers match the SQL engine (app.machine_fuel_consumption / app.enqueue_fuel_anomalies
 * in migration 20261229130000). Interval ("brim-to-brim") method: order a machine's metered
 * draws by meter reading and, for each consecutive pair with a positive meter delta, attribute
 * the LATER draw's litres to that interval, with whatever was taken in between without a
 * reading: leaving those out counted their distance and not their fuel, so use read too low
 * (29 Dec 2026). Lifetime consumption = Σ interval litres ÷ Σ meter delta, L/hr for hours
 * meters, L/100km for km meters (Scope §23).
 */
import { companyOf } from "@/lib/i18n";
import { t, type Lang } from "@/lib/i18n";
import { num } from "@/lib/num";
import { SETTING_NUMBERS } from "@/lib/settings";

/** Qualifying diesel activities (SARS-style dropdown, Scope §9). */
export const FUEL_ACTIVITIES = [
  "ploughing",
  "planting",
  "spraying",
  "harvesting",
  "transport",
  "irrigation",
  "generator",
  "loading",
  "other",
] as const;

/** The draw form's value for an explicit "Whole farm (no machine)" choice. */
export const FUEL_FARM_LEVEL = "farm";
export const activityLabel = (key: string, locale: Lang) => t(`fuel.activity.${key}`, locale);

/** "1 427 L", on one line: U+00A0 before the unit, as `num` groups with one. */
export const fuelLitres = (n: number | string | null | undefined, locale: Lang) => `${num(Number(n ?? 0), 0)}\u00a0${t("fuel.litresShort", locale)}`;

export type FuelIssueRow = {
  id: string;
  date: string;
  litres: number | null;
  meter_reading: number | null;
  cost_cents: number | null;
};

export type FuelInterval = {
  date: string;
  meter: number;
  litres: number;
  delta: number;
  /** consumption for this interval in the display unit: L/hr (hours) or L/100km (km). */
  value: number;
};

export type FuelConsumption = {
  meterType: string;
  litres: number; // total litres across intervals
  meterSpan: number; // total meter delta across intervals
  intervals: number;
  /** raw consumption: L per meter unit (L/hr for hours, L/km for km); null if no span. */
  consumption: number | null;
  /** display consumption: L/hr for hours, L/100km for km; null if not metered / no span. */
  display: number | null;
  trend: FuelInterval[];
};

/** Compute interval + lifetime consumption from a machine's fuel issues. */
export function computeConsumption(issues: FuelIssueRow[], meterType: string): FuelConsumption {
  const taken = issues.filter((i) => i.litres != null && Number(i.litres) > 0);
  // Litres taken without a reading up to the end of each day (`loose` in the SQL).
  const looseBy = new Map<string, number>();
  let loose = 0;
  for (const i of [...taken].sort((a, b) => a.date.localeCompare(b.date))) {
    if (i.meter_reading == null) loose += Number(i.litres);
    looseBy.set(i.date, loose);
  }
  const metered = taken
    .filter((i) => i.meter_reading != null)
    .map((i) => ({ id: i.id, date: i.date, meter: Number(i.meter_reading), litres: Number(i.litres) }))
    .sort((a, b) => a.meter - b.meter || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const km = meterType === "km";
  const trend: FuelInterval[] = [];
  let litres = 0;
  let meterSpan = 0;
  for (let i = 1; i < metered.length; i++) {
    const delta = metered[i].meter - metered[i - 1].meter;
    if (delta <= 0) continue;
    const between = (looseBy.get(metered[i].date) ?? 0) - (looseBy.get(metered[i - 1].date) ?? 0);
    const l = metered[i].litres + Math.max(0, between);
    litres += l;
    meterSpan += delta;
    const perUnit = l / delta;
    trend.push({ date: metered[i].date, meter: metered[i].meter, litres: l, delta, value: km ? perUnit * 100 : perUnit });
  }

  const consumption = meterSpan > 0 ? litres / meterSpan : null;
  const display =
    consumption == null || (meterType !== "hours" && meterType !== "km")
      ? null
      : km
        ? consumption * 100
        : consumption;

  return { meterType, litres, meterSpan, intervals: trend.length, consumption, display, trend };
}

/** When a fill is far above what a vehicle usually uses, in the business's own numbers: the ones the warning goes by. */
export type HighFill = { pct: number; minHistory: number };

export function highFillOf(settings: Record<string, unknown> | null | undefined): HighFill {
  const n = (key: "fuel_anomaly_pct" | "fuel_anomaly_min_history") => {
    const v = Number(settings?.[key]);
    return Number.isFinite(v) && v > 0 ? v : SETTING_NUMBERS[key];
  };
  return { pct: n("fuel_anomaly_pct"), minHistory: n("fuel_anomaly_min_history") };
}

/** All the litres over all the distance, in the unit the rates are shown in. */
function usualOf(trend: readonly FuelInterval[]): number | null {
  const span = trend.reduce((a, d) => a + d.delta, 0);
  return span > 0 ? trend.reduce((a, d) => a + d.value * d.delta, 0) / span : null;
}

export type LatestInterval = {
  /** The latest interval's consumption, display unit. */
  last: number;
  /** What it used before that: all the litres over all the distance, display unit; null with only one interval. */
  usual: number | null;
  /** True when `last` is above `usual` by the business's own percentage, with enough fills before it to say so. */
  high: boolean;
};

/**
 * Was the latest fill well above this machine's usual? One rule for the sparkline and
 * the word beside it, so the bar and the "Last fill high" pill can never disagree, and the
 * same rule as the warning the owner gets (`app.enqueue_fuel_anomalies`, 20261229130000).
 */
export function latestInterval(trend: readonly FuelInterval[], when: HighFill = highFillOf(null)): LatestInterval | null {
  if (trend.length === 0) return null;
  const last = trend[trend.length - 1].value;
  const earlier = trend.slice(0, -1);
  const usual = usualOf(earlier);
  return { last, usual, high: usual != null && earlier.length >= when.minHistory && last > usual * (1 + when.pct / 100) };
}

/** Three times the usual fills the chart: one fill of a hundred times as much would flatten all the others to nothing. */
const CHART_TOP = 3;

/**
 * The bars of the little chart, as percentages of its height, and which of them were high when they were filled: each
 * against what came before it, so the last bar says what `latestInterval` says.
 */
export function trendBars(trend: readonly FuelInterval[], when: HighFill = highFillOf(null)): { pct: number; high: boolean }[] {
  const max = Math.max(...trend.map((d) => d.value), 0);
  const top = Math.min(max, (usualOf(trend) ?? max) * CHART_TOP);
  let used = 0;
  let span = 0;
  return trend.map((d, i) => {
    const high = i >= when.minHistory && span > 0 && d.value > (used / span) * (1 + when.pct / 100);
    used += d.value * d.delta;
    span += d.delta;
    return { pct: top > 0 ? Math.max(4, Math.min(100, Math.round((d.value / top) * 100))) : 4, high };
  });
}

/** Format a consumption figure with its unit, e.g. "0.63 L/hr" or "18.5 L/100km". */
export function formatConsumption(c: FuelConsumption, locale: Lang): string {
  if (c.display == null) return "-";
  const unit = c.meterType === "km" ? t("fuel.perKm", locale) : t("fuel.perHr", locale);
  const v = c.display.toLocaleString("en-ZA", { maximumFractionDigits: 2 });
  return `${v} ${unit}`;
}

/** Ploughing means nothing to a bus company: only a farm, or an account not yet typed, sees those. */
const WORK_ON_LAND: readonly string[] = ["ploughing", "planting", "spraying", "harvesting", "irrigation"];

export function fuelActivitiesFor(lang: Lang): readonly (typeof FUEL_ACTIVITIES)[number][] {
  return companyOf(lang) === "farm" ? FUEL_ACTIVITIES : FUEL_ACTIVITIES.filter((a) => !WORK_ON_LAND.includes(a));
}
