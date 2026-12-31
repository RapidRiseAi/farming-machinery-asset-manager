"use client";

import { useState, type ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Disclosure } from "@/components/ui/disclosure";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";

/**
 * Which column of the person's sheet is which of ours. We guess from the headings, and the preview under it shows what
 * came out, so this is one line that says how it went ("All 8 columns matched") and opens when somebody wants to look or
 * change one. It stands open by itself while something is missing: seven boxes nobody had to touch took two screens on
 * a phone, above the list they had come to check (29 Dec 2026, open request 48).
 *
 * Give it a `key` for each file chosen, so it judges each one afresh.
 */
export function ColumnMatch({ locale, headers, sample, mapping, skip, choices, missing, note, onPick }: {
  locale: Lang;
  /** Their headings, what stands under each in the first row, and what each was taken for. */
  headers: string[];
  sample: string[];
  mapping: string[];
  /** The value that means "leave this one out". */
  skip: string;
  /** What a column may be taken for. */
  choices: (header: string) => { value: string; label: string }[];
  /** What cannot be left out and is not matched yet, in words. */
  missing: string[];
  note?: ReactNode;
  onPick: (column: number, value: string) => void;
}) {
  // Read once: folding itself up the moment the last gap is filled would take the boxes away under somebody's hand.
  const [open] = useState(missing.length > 0);
  const left = headers.filter((h, i) => h.trim() && (mapping[i] ?? skip) === skip);
  const used = headers.length - left.length;
  const said = left.length === 0
    ? t("importSheet.allMatched", locale).replace("{n}", String(used))
    : t("importSheet.someMatched", locale).replace("{n}", String(used)).replace("{total}", String(headers.length)).replace("{left}", () => left.join(", "));

  return (
    <Disclosure
      defaultOpen={open}
      summary={
        <>
          {t("importSheet.columns", locale)}
          <span className="mt-0.5 block break-words text-sm font-normal tracking-normal text-ink-muted">{said}</span>
        </>
      }
    >
      <p className="text-sm text-ink-muted">{t("importSheet.columnsHint", locale)}</p>
      {missing.map((words) => <Flash key={words} tone="warning" inline message={words} className="mt-3" />)}
      <ul className="mt-2 divide-y divide-edge-soft">
        {headers.map((heading, i) => (
          <li key={`${heading}-${i}`} className="grid gap-x-4 gap-y-2 py-3 last:pb-0 sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-center">
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="break-words font-medium text-ink">{heading}</span>
              {sample[i]?.trim() ? <span className="min-w-0 break-words text-sm text-ink-muted">{sample[i]}</span> : null}
            </p>
            <Select aria-label={t("importSheet.columnIs", locale).replace("{column}", () => heading)} value={mapping[i] ?? skip} onChange={(e) => onPick(i, e.target.value)}>
              <option value={skip}>{t("importSheet.leaveOut", locale)}</option>
              {choices(heading).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </li>
        ))}
      </ul>
      {note ? <p className="mt-3 text-sm text-ink-muted">{note}</p> : null}
    </Disclosure>
  );
}
