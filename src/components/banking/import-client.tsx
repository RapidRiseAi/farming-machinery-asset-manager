"use client";

import { useMemo, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import {
  BANK_COLUMNS, SKIP_COLUMN, MAX_STATEMENT_ROWS,
  guessBankMapping, applyBankMapping, parseStatement, readHeaders, readSampleRow,
  type StatementParse,
} from "@/lib/banking";
import { Card } from "@/components/ui/card";
import { Fact, FactList } from "@/components/ui/facts";
import { TextField } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { LinkRow } from "@/components/ui/link-row";
import { SubmitButton } from "@/components/ui/submit-button";
import { ChooseSheet, ImportSteps } from "@/components/imports/import-steps";
import { ColumnMatch } from "@/components/imports/column-match";
import { ImportPreview, RowReasons } from "@/components/imports/import-preview";
import { importBankStatement } from "@/app/(app)/banking/actions";
import { chosenSheet } from "@/lib/sheet-chosen";
import { keepWords } from "@/components/ui/keep-words";

/**
 * Loading a statement, in the order a person does it: choose the file, look at what is
 * about to be stored, load it. The columns are matched from their headings, and one line
 * says how that went and opens to change it.
 *
 * A client component because the columns have to be corrected against something the person
 * can see: a wrong amount column here becomes a wrong payment against a real invoice, so
 * the two totals and the dates stand above the lines, to be held up against the statement.
 *
 * The MAPPED sheet is what gets posted, never the bank's own. The server therefore parses
 * one canonical shape and stays ignorant of which bank produced the file, which is the same
 * division the machines importer settled on.
 */
export function BankImportClient({ locale }: { locale: Lang }) {
  const [raw, setRaw] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [sample, setSample] = useState<string[]>([]);
  const [mapping, setMapping] = useState<string[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  const [unread, setUnread] = useState(false);

  const canonical = useMemo(
    () => (raw && mapping.length ? applyBankMapping(raw, mapping) : ""),
    [raw, mapping],
  );
  const result: StatementParse | null = useMemo(
    () => (canonical ? parseStatement(canonical) : null),
    [canonical],
  );

  const missing = [
    mapping.includes("date") ? null : t("bank.mapNoDate", locale),
    mapping.includes("amount") || mapping.includes("money_in") || mapping.includes("money_out") ? null : t("bank.mapNoAmount", locale),
  ].filter((words): words is string => words !== null);
  const tooMany = !!result && result.validCount > MAX_STATEMENT_ROWS;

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
    setSample(readSampleRow(text));
    setMapping(guessBankMapping(found));
    setChosen((n) => n + 1);
  };

  const setColumn = (i: number, col: string) =>
    setMapping((m) => {
      const next = [...m];
      // One of our columns can only come from one of theirs, picking it here releases it
      // wherever it was, so the person never has to undo a guess before making a choice.
      if (col !== SKIP_COLUMN) {
        for (let j = 0; j < next.length; j++) if (j !== i && next[j] === col) next[j] = SKIP_COLUMN;
      }
      next[i] = col;
      return next;
    });

  const ours = BANK_COLUMNS.map((c) => ({ value: c as string, label: t(`bank.col.${c}`, locale) }));

  return (
    <div className="flex flex-col gap-4">
      <ImportSteps
        steps={[
          { title: t("bank.importStep1", locale), hint: t("bank.importStep1Hint", locale) },
          {
            title: t("bank.importStep2", locale),
            hint: fileName ?? t("bank.importStep2Hint", locale),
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
          choices={() => ours}
          missing={missing}
          note={t("bank.mapBalanceNote", locale)}
          onPick={setColumn}
        />
      ) : null}

      {/* A sheet without a date or an amount says so in the columns above; only an empty one needs words of its own. */}
      {result?.headerError === "empty" ? <Flash tone="error" inline message={t("bank.err.empty", locale)} /> : null}

      {result && !result.headerError && result.rows.length > 0 ? (
        <ImportPreview
          key={`rows-${chosen}`}
          locale={locale}
          title={t("bank.previewTitle", locale)}
          rows={result.rows}
          // The two totals and the dates, to hold up against the statement's own last page before anything is stored:
          // the only check there is that does not rest on our having read it right.
          lead={
            <FactList>
              <Fact label={t("bank.totalIn", locale)} value={rands(result.inCents)} />
              <Fact label={t("bank.totalOut", locale)} value={rands(result.outCents)} />
              {result.firstDate && result.lastDate ? (
                <Fact wide label={t("bank.dates", locale)} value={result.firstDate === result.lastDate
                  ? shortDate(result.firstDate, locale)
                  : t("bank.datesFromTo", locale).replace("{from}", shortDate(result.firstDate, locale)).replace("{to}", shortDate(result.lastDate, locale))} />
              ) : null}
            </FactList>
          }
          ready={(r) => (
            <LinkRow
              key={r.line}
              title={r.cells.description || r.cells.reference || t("importSheet.row", locale).replace("{n}", String(r.line))}
              figure={<span className={r.row!.amount_cents > 0 ? "text-status-ok" : undefined}>{rands(r.row!.amount_cents)}</span>}
              sub={[shortDate(r.row!.txn_date, locale), r.cells.description ? r.cells.reference : ""].filter(Boolean).join(" · ")}
            />
          )}
          wrong={(r) => (
            <LinkRow
              key={r.line}
              title={r.cells.description || r.cells.reference || t("importSheet.row", locale).replace("{n}", String(r.line))}
              sub={
                <>
                  {keepWords([t("importSheet.row", locale).replace("{n}", String(r.line)), r.cells.date].filter(Boolean).join(" · "))}
                  <RowReasons reasons={r.errors.map((e) => t(`bank.err.${e}`, locale))} />
                </>
              }
            />
          )}
        />
      ) : null}

      {result && !result.headerError && result.rows.length > 0 ? (
        <form action={importBankStatement} className="flex flex-col gap-4">
          <input type="hidden" name="csv" value={canonical} />
          <input type="hidden" name="file_name" value={fileName ?? ""} />
          <Card>
            <TextField
              name="account_label"
              label={t("bank.accountLabel", locale)}
              hint={t("bank.accountLabelHint", locale)}
              defaultValue={fileName ?? ""}
              maxLength={80}
            />
          </Card>
          {tooMany ? <Flash tone="error" inline message={t("bank.err.too_many", locale).replace("{n}", String(MAX_STATEMENT_ROWS))} /> : null}
          <div className="flex flex-col gap-2">
            <SubmitButton variant="primary" disabled={result.validCount === 0 || tooMany} className="sm:self-start">
              {result.validCount > 0
                ? t("bank.importAction", locale).replace("{n}", String(result.validCount))
                : t("bank.nothingToImport", locale)}
            </SubmitButton>
            <p className="text-sm text-ink-muted">{t("bank.reimportSafe", locale)}</p>
          </div>
        </form>
      ) : null}
    </div>
  );
}
