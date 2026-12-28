"use client";

import { useMemo, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge } from "@/components/ui/badge";
import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
import {
  validateCsv, templateCsv, MAX_IMPORT_ROWS, IMPORT_COLUMNS, SKIP_COLUMN, fieldColumn,
  guessMapping, applyMapping, readHeaders, parseCsv, countDataRows, type ParseResult, type ExistingMachines,
} from "./csv";
import { importMachines } from "../actions";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { DocumentsIcon, DownloadIcon } from "@/components/ui/icons";

export function ImportClient({ locale, existing }: { locale: Lang; existing: ExistingMachines }) {
  const [raw, setRaw] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [sample, setSample] = useState<string[]>([]);
  const [mapping, setMapping] = useState<string[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);

  /*
    Column mapping happens here, in the browser, and the CANONICAL sheet is what gets
    validated and posted, so `validateCsv` and `importMachines` still see exactly the
    shape they always did. Headers used to be matched against a fixed set, so a real
    farm's spreadsheet (Afrikaans headings, a different order, an extra column the
    office added) failed wholesale.
  */
  const canonical = useMemo(
    () => (raw && mapping.length ? applyMapping(raw, mapping) : ""),
    [raw, mapping],
  );
  const result: ParseResult | null = useMemo(
    () => (canonical ? validateCsv(canonical, existing) : null),
    [canonical, existing],
  );
  const dataRows = useMemo(() => (raw ? countDataRows(raw) : 0), [raw]);
  const mappedName = mapping.includes("name");
  const unmatched = mapping.filter((m) => m === SKIP_COLUMN).length;

  const download = () => {
    const blob = new Blob([templateCsv()], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "fleetwise-machines-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const found = readHeaders(text);
    const grid = parseCsv(text);
    setFileName(file.name);
    setRaw(text);
    setHeaders(found);
    setSample(grid[1] ?? []);
    setMapping(guessMapping(found));
  };

  const setColumn = (i: number, col: string) =>
    setMapping((m) => {
      const next = [...m];
      // A canonical column can only come from one source column, picking it here
      // releases it wherever it was.
      if (col !== SKIP_COLUMN) {
        for (let j = 0; j < next.length; j++) if (j !== i && next[j] === col) next[j] = SKIP_COLUMN;
      }
      next[i] = col;
      return next;
    });

  const tooMany = result && result.rows.length > MAX_IMPORT_ROWS;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <ol className="flex flex-col divide-y divide-edge-soft">
          {[
            {
              title: t("machines.importStep1", locale),
              hint: t("machines.importStep1Hint", locale),
              action: (
                <Button type="button" variant="secondary" leftIcon={<DownloadIcon />} onClick={download} className="max-sm:w-full">
                  {t("machines.downloadTemplate", locale)}
                </Button>
              ),
            },
            {
              title: t("machines.importStep2", locale),
              hint: fileName ?? t("machines.importStep2Hint", locale),
              action: (
                <label className={buttonVariants({ variant: headers.length > 0 ? "secondary" : "primary", className: "cursor-pointer focus-within:ring-2 focus-within:ring-brand-600 max-sm:w-full" })}>
                  <DocumentsIcon className="text-lg" aria-hidden />
                  {headers.length > 0 ? t("machines.useDifferentFile", locale) : t("machines.chooseFile", locale)}
                  <input type="file" accept=".csv,text/csv" className="sr-only" onChange={onFile} />
                </label>
              ),
            },
          ].map((step, i) => (
            <li key={i} className="flex flex-wrap items-center gap-3 py-4 first:pt-0 last:pb-0">
              <span aria-hidden className="grid size-8 shrink-0 place-items-center self-start rounded-full bg-brand-tint text-sm font-bold text-brand-ink">{i + 1}</span>
              <div className="min-w-0 flex-1 basis-56">
                <h2 className="font-semibold text-ink">{step.title}</h2>
                <p className="mt-0.5 break-words text-sm text-ink-muted">{step.hint}</p>
              </div>
              {step.action}
            </li>
          ))}
        </ol>
      </Card>

      {/* Step: your columns, matched to ours. */}
      {headers.length > 0 ? (
        <Card>
          <CardHeader className="mb-1">
            <CardTitle>{t("machines.mapTitle", locale)}</CardTitle>
          </CardHeader>
          <p className="text-sm text-ink-muted">{t("machines.mapHint", locale)}</p>
          <p className="mt-1 text-sm text-ink-muted">
            {t("machines.mapFileSummary", locale)
              .replace("{file}", () => fileName ?? "")
              .replace("{n}", String(dataRows))}
          </p>

          {!mappedName ? (
            <p className="mt-3 rounded-lg bg-callout-warn-bg px-3 py-2.5 text-sm font-medium text-status-due" role="alert">
              {t("machines.mapNoName", locale)}
            </p>
          ) : null}

          <ul className="mt-4 flex flex-col divide-y divide-edge-soft">
            {headers.map((h, i) => (
              <li key={`${h}-${i}`} className="flex flex-wrap items-end gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-sand-900">{h}</p>
                  <p className="truncate text-sm text-sand-500">
                    {sample[i]?.trim() ? sample[i] : <span className="text-sand-400">-</span>}
                  </p>
                </div>
                <label className="w-full sm:w-56">
                  <span className="sr-only">
                    {t("machines.mapOurColumn", locale)}, {h}
                  </span>
                  <Select value={mapping[i] ?? SKIP_COLUMN} onChange={(e) => setColumn(i, e.target.value)}>
                    <option value={SKIP_COLUMN}>{t("machines.mapLeaveOut", locale)}</option>
                    {/* One of the business's own fields (B5): kept under its own heading. */}
                    {fieldColumn(h) ? <option value={fieldColumn(h)!}>{fieldColumn(h)}</option> : null}
                    {IMPORT_COLUMNS.map((c) => (
                      <option key={c} value={c}>
                        {t(`machines.${c === "serial_no" ? "serialNo" : c === "reg_no" ? "regNo" : c === "meter_type" ? "meterType" : c === "current_reading" ? "reading" : c === "reading_date" ? "readingDate" : c}`, locale)}
                      </option>
                    ))}
                  </Select>
                </label>
              </li>
            ))}
          </ul>

          {unmatched > 0 ? (
            <p className="mt-2 text-sm text-sand-500">
              {t("machines.mapUnmatched", locale).replace("{n}", String(unmatched))}
            </p>
          ) : null}
        </Card>
      ) : null}

      {result && result.headerError ? (
        <div
          className="rounded-xl border border-callout-danger-edge bg-callout-danger-bg px-4 py-3.5 text-sm text-callout-danger-ink"
          role="alert"
        >
          <p className="text-base font-semibold text-danger-800">
            {result.headerError === "empty"
              ? t("machines.err.headerEmptyTitle", locale)
              : t("machines.err.headerNoNameTitle", locale)}
          </p>
          <p className="mt-1 leading-relaxed">
            {result.headerError === "empty"
              ? t("machines.err.headerEmptyBody", locale)
              : t("machines.err.headerNoNameBody", locale)}
          </p>
          {result.headerError === "missing_name_column" && result.headerFound.length > 0 ? (
            <p className="mt-2 leading-relaxed">
              {t("machines.err.headerFound", locale).replace(
                "{cols}",
                result.headerFound.join(", "),
              )}
            </p>
          ) : null}
          <p className="mt-2 leading-relaxed">
            {result.headerError === "empty"
              ? t("machines.err.headerEmptyFix", locale)
              : t("machines.err.headerNoNameFix", locale)}
          </p>
        </div>
      ) : null}

      {result && !result.headerError ? (
        <Card flush>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <h2 className="font-semibold text-sand-900">{t("machines.previewTitle", locale)}</h2>
            <span className="flex items-center gap-2 text-sm">
              <Badge tone="ok">{t("machines.rowsValid", locale).replace("{n}", String(result.validCount))}</Badge>
              {result.invalidCount > 0 ? (
                <Badge tone="danger">{t("machines.rowsInvalid", locale).replace("{n}", String(result.invalidCount))}</Badge>
              ) : null}
            </span>
          </div>
          {/* Import adds machines and never updates them: say so before anybody presses. */}
          <p className="px-4 pb-3 text-sm text-sand-600">{t("machines.importAddsOnly", locale)}</p>
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("machines.rowNo", locale)}</Th>
                <Th>{t("machines.name", locale)}</Th>
                <Th>{t("machines.type", locale)}</Th>
                <Th>{t("machines.result", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {result.rows.map((r) => (
                <Tr key={r.line}>
                  <Td label={t("machines.rowNo", locale)} className="tabular-nums text-sand-500">{r.line}</Td>
                  <Td label={t("machines.name", locale)} className="font-medium">{r.cells.name || <span className="text-sand-400">-</span>}</Td>
                  <Td label={t("machines.type", locale)} className="text-sand-600">{r.cells.type || "-"}</Td>
                  <Td label={t("machines.result", locale)}>
                    {r.valid ? (
                      <span className="flex flex-wrap items-center gap-1">
                        <Badge tone="ok">{t("machines.willImport", locale)}</Badge>
                        {r.warnings.map((w) => (
                          <Badge key={w} tone="warning">{t(`machines.err.${w}`, locale)}</Badge>
                        ))}
                      </span>
                    ) : (
                      <span className="flex flex-wrap items-center gap-1">
                        {r.errors.map((er) => (
                          <Badge key={er} tone="danger">{t(`machines.err.${er}`, locale)}</Badge>
                        ))}
                      </span>
                    )}
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </Card>
      ) : null}

      {result && !result.headerError ? (
        <form action={importMachines} className="flex flex-col gap-2">
          <RequestIdInput action="machines:import" />
          <input type="hidden" name="csv" value={canonical} />
          {tooMany ? (
            <p className="text-sm text-status-overdue">
              {t("machines.tooManyRows", locale).replace("{n}", String(MAX_IMPORT_ROWS))}
            </p>
          ) : null}
          <SubmitButton variant="primary" disabled={result.validCount === 0 || !!tooMany}>
            {result.validCount > 0
              ? t("machines.importValid", locale).replace("{n}", String(result.validCount))
              : t("machines.nothingValid", locale)}
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
