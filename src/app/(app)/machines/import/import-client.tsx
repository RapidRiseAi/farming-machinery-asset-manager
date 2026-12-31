"use client";

import { useMemo, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  validateCsv, MAX_IMPORT_ROWS, IMPORT_COLUMNS, SKIP_COLUMN, fieldColumn,
  guessMapping, applyMapping, readHeaders, type ParseResult, type ExistingMachines,
} from "./csv";
import { importMachines } from "../actions";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { DownloadIcon } from "@/components/ui/icons";
import { MachineTypeIcon } from "@/components/ui/machine-icons";
import { LinkRow } from "@/components/ui/link-row";
import { ChooseSheet, ImportSteps } from "@/components/imports/import-steps";
import { ColumnMatch } from "@/components/imports/column-match";
import { ImportPreview, RowReasons } from "@/components/imports/import-preview";
import { chosenSheet } from "@/lib/sheet-chosen";
import { parseCsv } from "@/lib/csv";
import { columnLabel } from "@/lib/import-template";
import { meterReading, meterUnit } from "@/lib/format";
import { statusLabel, typeLabel } from "@/lib/machine-options";
import { DownloadLink } from "@/components/ui/download-link";
import { downloadLabels } from "@/lib/interaction-labels";
import { Flash } from "@/components/ui/flash";
import { keepWords } from "@/components/ui/keep-words";

/** What a row we filled in or found odd is worth saying: what the row already shows (its unit, "in use") is not. */
const WORTH_SAYING = new Set(["name_on_farm", "duplicate_name", "reading_date_unused"]);

export function ImportClient({ locale, existing }: { locale: Lang; existing: ExistingMachines }) {
  const [raw, setRaw] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [sample, setSample] = useState<string[]>([]);
  const [mapping, setMapping] = useState<string[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  const [unread, setUnread] = useState(false);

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

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const text = await chosenSheet(file);
    setUnread(text === null);
    if (text === null) return;
    const found = readHeaders(text);
    setFileName(file.name);
    setRaw(text);
    setHeaders(found);
    setSample(parseCsv(text)[1] ?? []);
    setMapping(guessMapping(found));
    setChosen((n) => n + 1);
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

  // One of the business's own fields (B5) is kept under its own heading.
  const ours = IMPORT_COLUMNS.map((c) => ({ value: c as string, label: columnLabel(c, locale) }));
  const choices = (heading: string) => {
    const own = fieldColumn(heading);
    return own ? [{ value: own, label: own }, ...ours] : ours;
  };
  const named = mapping.includes("name");
  const tooMany = result && result.rows.length > MAX_IMPORT_ROWS;

  return (
    <div className="flex flex-col gap-4">
      <ImportSteps
        steps={[
          {
            title: t("machines.importStep1", locale),
            hint: t("machines.importStep1Hint", locale),
            action: (
              <DownloadLink href="/api/imports/template.xlsx?for=vehicles" labels={downloadLabels(locale)} className={buttonVariants({ variant: "secondary", className: "max-sm:w-full" })}>
                <DownloadIcon className="text-lg" aria-hidden />
                {t("machines.downloadTemplate", locale)}
              </DownloadLink>
            ),
          },
          {
            title: t("machines.importStep2", locale),
            hint: fileName ?? t("machines.importStep2Hint", locale),
            action: <ChooseSheet chosen={headers.length > 0} label={t(headers.length > 0 ? "importSheet.another" : "machines.chooseFile", locale)} onFile={onFile} />,
          },
        ]}
      />

      {unread ? <Flash tone="error" inline message={t("errors.sheetUnreadable", locale)} /> : null}

      {headers.length > 0 ? (
        <ColumnMatch
          key={chosen}
          locale={locale}
          headers={headers}
          sample={sample}
          mapping={mapping}
          skip={SKIP_COLUMN}
          choices={choices}
          missing={named ? [] : [t("machines.mapNoName", locale)]}
          onPick={setColumn}
        />
      ) : null}

      {/* A sheet with no name column says so in the columns above; only an empty one needs words of its own. */}
      {result?.headerError === "empty" ? (
        <Flash tone="error" inline message={`${t("machines.err.headerEmptyBody", locale)} ${t("machines.err.headerEmptyFix", locale)}`} />
      ) : null}

      {result && !result.headerError && result.rows.length > 0 ? (
        <ImportPreview
          key={`rows-${chosen}`}
          locale={locale}
          title={t("machines.previewTitle", locale)}
          // Import adds vehicles and never updates them: say so before anybody presses.
          lead={t("machines.importAddsOnly", locale)}
          rows={result.rows}
          ready={(r) => {
            const m = r.machine!;
            const facts = [
              typeLabel(m.type, locale),
              [m.make, m.model, m.year].filter(Boolean).join(" "),
              m.reg_no,
              // Its unit stands beside its reading; a vehicle without one still says what will be counted.
              m.current_reading == null && m.meter_type !== "none" ? t("machines.counts", locale).replace("{unit}", meterUnit(m.meter_type, locale)) : null,
            ].filter(Boolean).join(" · ");
            const notes = r.warnings.filter((w) => WORTH_SAYING.has(w)).map((w) => t(`machines.err.${w}`, locale));
            return (
              <LinkRow
                key={r.line}
                lead={<span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-tint text-xl text-brand-ink"><MachineTypeIcon type={m.type} /></span>}
                title={m.name}
                figure={m.current_reading == null ? undefined : meterReading(m.current_reading, m.meter_type, locale)}
                sub={facts}
                badges={m.status === "active" ? undefined : <Badge tone="neutral">{statusLabel(m.status, locale)}</Badge>}
                meta={notes.length ? notes.join(" ") : undefined}
              />
            );
          }}
          wrong={(r) => (
            <LinkRow
              key={r.line}
              title={r.cells.name || t("importSheet.row", locale).replace("{n}", String(r.line))}
              sub={
                <>
                  {keepWords([r.cells.name ? t("importSheet.row", locale).replace("{n}", String(r.line)) : null, r.cells.type].filter(Boolean).join(" · "))}
                  <RowReasons reasons={r.errors.map((e) => t(`machines.err.${e}`, locale))} />
                </>
              }
            />
          )}
        />
      ) : null}

      {result && !result.headerError && result.rows.length > 0 ? (
        <form action={importMachines} className="flex flex-col gap-3">
          <RequestIdInput action="machines:import" />
          <input type="hidden" name="csv" value={canonical} />
          {tooMany ? <Flash tone="error" inline message={t("machines.tooManyRows", locale).replace("{n}", String(MAX_IMPORT_ROWS))} /> : null}
          <SubmitButton variant="primary" disabled={result.validCount === 0 || !!tooMany} className="sm:self-start">
            {result.validCount > 0
              ? t("machines.importValid", locale).replace("{n}", String(result.validCount))
              : t("machines.nothingValid", locale)}
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
