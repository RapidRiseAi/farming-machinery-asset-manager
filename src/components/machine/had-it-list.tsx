import type { ReactNode } from "react";

import { fill } from "@/lib/fill";
import { shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { hadItStretches, type HadIt } from "@/lib/who-drove";
import { Disclosure } from "@/components/ui/disclosure";
import { keepWords } from "@/components/ui/keep-words";

/** Stretches shown before the fold, and days inside it: a list for looking back, not an archive. */
const STRETCHES = 5;
const DAYS = 60;

/**
 * Who had a vehicle, newest first: one line for each stretch of days it was with the same person, and every day of it
 * behind a fold (31 Dec 2026). A tractor with one driver showed that driver's name twelve times over.
 */
export function HadItList({ rows, readingText, locale }: { rows: HadIt[]; readingText: (reading: number) => ReactNode; locale: Lang }) {
  const stretches = hadItStretches(rows);
  return (
    <>
      <ul className="flex flex-col divide-y divide-edge-soft">
        {stretches.slice(0, STRETCHES).map((s) => (
          <Line
            key={s.key}
            name={s.name}
            what={s.days > 1
              ? [fill(t("books.range", locale), { from: shortDate(s.from, locale), to: shortDate(s.to, locale) }), fill(t("machine.hadItDays", locale), { n: String(s.days) })].join(" · ")
              : [shortDate(s.to, locale), s.how].filter(Boolean).join(" · ")}
            reading={s.closed != null ? readingText(s.closed) : null}
            // A replaced meter starts again lower: then the earlier figure would only confuse.
            from={s.opened != null && s.closed != null && s.opened < s.closed ? readingText(s.opened) : null}
            locale={locale}
          />
        ))}
      </ul>
      {rows.length > Math.min(stretches.length, STRETCHES) ? (
        <Disclosure variant="inline" className="mt-2" summary={t("machine.hadItEach", locale)}>
          <ul className="flex flex-col divide-y divide-edge-soft">
            {rows.slice(0, DAYS).map((r) => (
              <Line key={r.key} name={r.name} what={[shortDate(r.day, locale), r.how].filter(Boolean).join(" · ")}
                reading={r.reading != null ? readingText(r.reading) : null} from={null} locale={locale} />
            ))}
          </ul>
          {rows.length > DAYS ? <p className="pt-3 text-xs text-ink-muted">{fill(t("faults.historyLatest", locale), { n: String(DAYS) })}</p> : null}
        </Disclosure>
      ) : null}
    </>
  );
}

function Line({ name, what, reading, from, locale }: { name: string; what: string; reading: ReactNode; from: ReactNode; locale: Lang }) {
  const [before, after] = t("machine.hadItFrom", locale).split("{reading}");
  return (
    <li className="flex items-start justify-between gap-3 py-3 first:pt-1">
      <span className="min-w-0">
        <span className="block break-words font-medium text-ink">{name}</span>
        <span className="mt-0.5 block text-sm text-ink-muted">{keepWords(what)}</span>
      </span>
      {reading ? (
        <span className="shrink-0 text-right tabular-nums">
          <span className="block font-medium text-ink">{reading}</span>
          {from ? <span className="mt-0.5 block text-sm text-ink-muted">{before}{from}{after}</span> : null}
        </span>
      ) : null}
    </li>
  );
}
