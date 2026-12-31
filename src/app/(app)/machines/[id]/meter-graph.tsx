import { type Lang } from "@/lib/i18n";
import { meterReading, shortDate } from "@/lib/format";

type Reading = { reading: number; reading_date: string };

/**
 * The meter's readings over time: a line on the days they were taken (readings a day and a month apart used to stand
 * equally far from each other), with a round mark for each that says its day and figure under the mouse. The marks are
 * HTML over a stretched drawing, so they stay round at any width. No code in the browser.
 */
export function MeterGraph({ readings, unit, title, locale }: {
  readings: Reading[];
  /** The machine's meter_type ("hours" | "km"), not a display word. */
  unit: string;
  title: string;
  locale: Lang;
}) {
  const points = [...readings].sort((a, b) => a.reading_date.localeCompare(b.reading_date));
  if (points.length < 2) return null;
  const days = points.map((p) => Date.parse(p.reading_date));
  const figures = points.map((p) => p.reading);
  const low = Math.min(...figures), high = Math.max(...figures);
  const first = days[0], span = days[days.length - 1] - first;
  const x = (i: number) => (span > 0 ? ((days[i] - first) / span) * 100 : (i / (points.length - 1)) * 100);
  const y = (v: number) => (high > low ? (1 - (v - low) / (high - low)) * 100 : 50);
  const line = points.map((p, i) => `${x(i).toFixed(2)},${y(p.reading).toFixed(2)}`).join(" ");
  const said = (p: Reading) => `${shortDate(p.reading_date, locale)}: ${meterReading(p.reading, unit, locale)}`;

  return (
    <figure role="img" aria-label={`${title}. ${said(points[0])}. ${said(points[points.length - 1])}.`} className="w-full">
      <div className="mx-1.5 h-36 border-b border-sand-200 py-2">
        <div className="relative h-full">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
            <polygon points={`0,106 ${line} 100,106`} className="fill-brand-ink" opacity={0.12} />
            <polyline points={line} fill="none" className="stroke-brand-ink" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {points.map((p, i) => (
            <span key={i} title={said(p)} className="absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center" style={{ left: `${x(i)}%`, top: `${y(p.reading)}%` }}>
              <span className="size-2 rounded-full bg-brand-ink ring-2 ring-surface" />
            </span>
          ))}
        </div>
      </div>
      <figcaption className="mt-1.5 flex justify-between gap-x-3 text-xs text-sand-600">
        <span>{shortDate(points[0].reading_date, locale)}<span className="block font-medium tabular-nums text-ink">{meterReading(points[0].reading, unit, locale)}</span></span>
        <span className="text-right">{shortDate(points[points.length - 1].reading_date, locale)}<span className="block font-medium tabular-nums text-ink">{meterReading(points[points.length - 1].reading, unit, locale)}</span></span>
      </figcaption>
    </figure>
  );
}
