// Dependency-free, server-rendered consumption sparkline (no client JS). Renders a row of
// vertical bars from interval consumption values. A fill well above the usual is marked by
// SHAPE as well as colour: its bar turns status-overdue and carries a small triangle on top,
// and the chart's accessible name says the numbers of the latest one. Callers put the
// word ("Last fill high") beside it, from the same `latestInterval` rule in lib/fuel.
// Shared by the fuel page and machine detail. Spans throughout, so it may stand inside a
// row that is a link.
import { highFillOf, latestInterval, trendBars, type FuelInterval, type HighFill } from "@/lib/fuel";
import { num, shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { cn } from "@/components/ui/cn";

/** The latest fills shown: more would be thinner than a finger can tell apart. */
const BARS = 16;

export function FuelTrend({
  trend,
  unit,
  title,
  locale,
  when = highFillOf(null),
  className,
}: {
  trend: FuelInterval[];
  unit: string;
  title: string;
  /** With a locale, dates are formatted and the accessible name states the numbers. */
  locale?: Lang;
  /** The business's own idea of far above the usual (`highFillOf(settings)`). */
  when?: HighFill;
  /** Its height, with room above for the triangle. */
  className?: string;
}) {
  if (trend.length === 0) return null;
  const latest = latestInterval(trend, when);
  const fmt = (v: number) => `${num(v, 2)} ${unit}`;
  const label =
    locale && latest
      ? `${title}. ${
          latest.usual != null
            ? t(latest.high ? "fuel.trendAriaHigh" : "fuel.trendAria", locale)
                .replace("{last}", fmt(latest.last))
                .replace("{usual}", fmt(latest.usual))
            : t("fuel.trendAriaOne", locale).replace("{last}", fmt(latest.last))
        }`
      : title;
  const bars = trendBars(trend, when).slice(-BARS);
  const shown = trend.slice(-BARS);

  return (
    <span role="img" aria-label={label} className={cn("flex items-end gap-1 pt-3", className ?? "h-16")}>
      {shown.map((d, i) => (
        <span
          key={`${d.date}-${i}`}
          className={cn("relative block min-w-[3px] flex-1 rounded-t-sm", bars[i].high ? "bg-status-overdue" : "bg-brand-400")}
          style={{ height: `${bars[i].pct}%` }}
          title={`${locale ? shortDate(d.date, locale) : d.date}: ${fmt(d.value)}`}
        >
          {bars[i].high ? (
            <svg
              viewBox="0 0 10 10"
              aria-hidden
              className="absolute -top-3 left-1/2 h-2.5 w-2.5 -translate-x-1/2 text-status-overdue"
              fill="currentColor"
            >
              <path d="M5 1 9.3 8.6H0.7z" />
            </svg>
          ) : null}
        </span>
      ))}
    </span>
  );
}
