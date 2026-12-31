"use client";

import { useState, type ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { RowList } from "@/components/ui/link-row";

/** Rows shown before "Show all": enough to see that they came out right. */
const FIRST = 8;

/**
 * What a sheet will bring in, before anything is saved: how many, the rows with something to put right first and by
 * themselves, then the first few that are ready (29 Dec 2026, open request 48; a sheet of two hundred vehicles was two
 * hundred cards to scroll past before the button).
 */
export function ImportPreview<R extends { line: number; valid: boolean }>({ locale, title, rows, lead, ready, wrong }: {
  locale: Lang;
  title: string;
  rows: R[];
  /** What stands between the heading and the rows: a line of words, or the totals. */
  lead?: ReactNode;
  /** One row as it will be saved. */
  ready: (row: R) => ReactNode;
  /** One row that is left out, with why. */
  wrong: (row: R) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const good = rows.filter((r) => r.valid);
  const bad = rows.filter((r) => !r.valid);
  const shown = all ? good : good.slice(0, FIRST);
  return (
    <Card flush>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-5 sm:pt-5">
        <CardTitle>{title}</CardTitle>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={good.length > 0 ? "brand" : "neutral"}>{t("importSheet.ready", locale).replace("{n}", String(good.length))}</Badge>
          {bad.length > 0 ? <Badge tone="danger">{t("importSheet.toFix", locale).replace("{n}", String(bad.length))}</Badge> : null}
        </span>
      </div>
      {lead ? <div className="px-4 pt-2 text-sm text-ink-muted sm:px-5">{lead}</div> : null}
      {bad.length > 0 ? (
        <section className="mt-4 border-t border-edge-soft">
          <h3 className="px-4 pt-3 text-sm font-semibold text-status-overdue sm:px-5">{t("importSheet.fixInFile", locale)}</h3>
          <RowList bare>{bad.map(wrong)}</RowList>
        </section>
      ) : null}
      {good.length > 0 ? (
        <section className="mt-4 border-t border-edge-soft">
          {bad.length > 0 ? <h3 className="px-4 pt-3 text-sm font-semibold text-ink sm:px-5">{t("importSheet.readyToSave", locale)}</h3> : null}
          <RowList bare>{shown.map(ready)}</RowList>
          {good.length > shown.length ? (
            <div className="border-t border-edge-soft p-2">
              <Button type="button" variant="ghost" size="sm" fullWidth onClick={() => setAll(true)}>
                {t("importSheet.showAll", locale).replace("{n}", String(good.length))}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </Card>
  );
}

/** Why a row is left out, a line for each reason, under where to find it in the file. */
export function RowReasons({ reasons }: { reasons: string[] }) {
  return (
    <ul className="mt-1 flex flex-col gap-0.5 text-sm text-status-overdue">
      {reasons.map((reason) => <li key={reason}>{reason}</li>)}
    </ul>
  );
}
