"use client";

import { LIMITS } from "@/lib/limits";
import { useId, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands, parseRandsToCents } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import { ChevronDownIcon } from "@/components/ui/icons";
import { groupFor, questions } from "@/lib/dfy-quotes/call";
import { editableServices } from "@/lib/dfy-quotes/catalogue";
import {
  CATEGORIES,
  DFY_HOURLY_CENTS,
  labourAmount,
  type Pricing,
  type QuoteCalculation,
} from "@/lib/dfy-quotes/model";
import { decimal, duration } from "@/lib/dfy-quotes/presentation";
import {
  importPriceFile,
  priceFile,
  type PriceList,
  type ServicePrice,
} from "@/lib/dfy-quotes/prices";

type Mode = Pricing["mode"];
const randInput = (cents: number) => (cents / 100).toFixed(2);
function readAmount(value: string) {
  if (!/^R?\s*\d+(?:[.,]\d{1,2})?$/i.test(value.trim())) return null;
  return parseRandsToCents(value);
}
type FieldsProps = {
  locale: Lang;
  initial: ServicePrice;
  reset: ServicePrice;
  line?: Pick<
    QuoteCalculation["lines"][number],
    "id" | "occurrences" | "humanPercent" | "oneOff"
  >;
  adding?: boolean;
  ready?: boolean;
  apply: (value: ServicePrice) => void | Promise<void>;
};
export function PriceFields({
  locale,
  initial,
  reset,
  line,
  apply,
  adding,
  ready = true,
}: FieldsProps) {
  const tr = (key: string) => t("dfy.prices." + key, locale);
  const { close } = useDialogForm();
  const [minutes, setMinutes] = useState(String(initial.minutes));
  const [mode, setMode] = useState<Mode>(initial.pricing?.mode ?? "hour");
  const [amount, setAmount] = useState(
    randInput(initial.pricing?.cents ?? DFY_HOURLY_CENTS),
  );
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const mins = Number(minutes.replace(",", "."));
  const validTime =
    minutes.trim() !== "" &&
    Number.isFinite(mins) &&
    (adding ? mins > 0 : mins >= 0) &&
    mins <= (!line || line.id === "call-site_visit" ? 1440 : 10080);
  const time = validTime ? mins : 0;
  const occurrences = line?.occurrences ?? 1;
  const percent = line?.humanPercent ?? 100;
  const cents = readAmount(amount);
  const max =
    mode === "hour"
      ? DFY_HOURLY_CENTS
      : Math.floor(
          Number(
            (
              ((time * DFY_HOURLY_CENTS) / 60) *
              (mode === "total" ? (occurrences * percent) / 100 : 1)
            ).toFixed(7),
          ),
        );
  const validMoney = cents !== null && cents <= max && cents <= 1_000_000_000;
  const price = { mode, cents: cents ?? 0 };
  const full = labourAmount(time, occurrences, percent, price);
  const unit =
    mode === "hour"
      ? (time * price.cents) / 60
      : mode === "unit"
        ? price.cents
        : occurrences * percent > 0
          ? price.cents / ((occurrences * percent) / 100)
          : 0;
  const values = {
    hour: time ? (unit * 60) / time : 0,
    unit,
    total: full.amount,
  };
  const field = (key: Mode) => {
    const label = tr(key === "total" && line?.oneOff ? "oneTime" : key);
    return (
      <label className="block min-w-0 text-sm font-semibold" key={key}>
        {label}
        <Input
          aria-label={label}
          className={
            mode === key ? "mt-1 border-brand-600 bg-brand-tint" : "mt-1"
          }
          inputMode="decimal"
          autoComplete="off"
          value={mode === key ? amount : randInput(values[key])}
          onFocus={(e) => e.currentTarget.select()}
          invalid={mode === key && !validMoney}
          onChange={(e) => {
            setMode(key);
            setAmount(e.target.value);
            setFailed(false);
          }}
        />
      </label>
    );
  };
  async function save(value: ServicePrice) {
    if (pending || conflict) return;
    setPending(true);
    try {
      await apply(value);
      close();
    } catch (err) {
      setConflict(err instanceof Error && err.message === "conflict");
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted">
        {tr(line ? "lineHelp" : "bookHelp")}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block min-w-0 text-sm font-semibold">
          {tr("minutes")}
          <Input
            aria-label={tr("minutes")}
            className="mt-1"
            inputMode="decimal"
            value={minutes}
            invalid={!validTime}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              setMinutes(e.target.value);
              setFailed(false);
            }}
          />
        </label>
        {field("hour")}
        {field("unit")}
        {line && field("total")}
      </div>
      <div className="space-y-1 rounded-xl bg-brand-tint p-3 text-sm text-brand-ink">
        <p className="font-semibold">
          {tr("using")} {tr(mode === "total" ? "fixed" : mode)}
        </p>
        {validMoney && validTime && (
          <p>
            {line
              ? `${decimal(occurrences)} × ${decimal(time)} min${percent < 100 ? " × " + decimal(percent) + "%" : ""} · `
              : ""}
            {duration(full.staffMinutes)} ·{" "}
            {rands(Math.floor(Number(full.amount.toFixed(7))))}{" "}
            {line ? tr(line.oneOff ? "once" : "monthly") : tr("each")}
          </p>
        )}
        <p>
          {tr("max")} {rands(max)}{" "}
          {mode === "hour"
            ? "/h"
            : mode === "unit"
              ? tr("each")
              : tr("forLine")}
        </p>
      </div>
      {(!validTime || !validMoney || failed || conflict) && (
        <p role="alert" className="text-sm text-status-overdue">
          {conflict
            ? tr("conflict")
            : failed
              ? line
                ? t("dfy.error", locale)
                : tr("saveFailed")
              : tr(
                  !validTime
                    ? "badMinutes"
                    : cents === null
                      ? "badPrice"
                      : "over",
                )}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {!adding && (
          <Button
            disabled={pending || conflict}
            variant="ghost"
            onClick={() => save(reset)}
          >
            {tr("reset")}
          </Button>
        )}
        <Button variant="secondary" onClick={close}>
          {t("dfy.cancel", locale)}
        </Button>
        <Button
          disabled={pending || conflict || !ready || !validMoney || !validTime}
          onClick={() =>
            save({
              minutes: mins,
              pricing:
                mode === "hour" && cents === DFY_HOURLY_CENTS
                  ? undefined
                  : price,
            })
          }
        >
          {pending
            ? tr("saving")
            : adding
              ? t("dfy.call.add", locale)
              : tr(line ? "apply" : "save")}
        </Button>
      </div>
    </div>
  );
}
export function PriceEditor({
  title,
  ...props
}: FieldsProps & { title: string }) {
  const { locale } = props;
  return (
    <DialogForm
      trigger={t("dfy.prices.edit", locale)}
      triggerVariant="secondary"
      triggerSize="sm"
      title={title}
      closeLabel={t("dfy.close", locale)}
    >
      <PriceFields {...props} />
    </DialogForm>
  );
}
const entries = editableServices.map((service) => ({
  ...service,
  question: groupFor({ service: service.id, category: service.category }),
}));
export function defaultPrice(service: string, prices: PriceList): ServicePrice {
  return (
    prices[service] ?? {
      minutes: entries.find((s) => s.id === service)?.minutes ?? 0,
    }
  );
}
export function ServicePrices({
  revision,
  notice,
  byQuestion,
  changeOrder,
  locale,
  prices,
  save,
  back,
  storageError,
}: {
  locale: Lang;
  prices: PriceList;
  save: (value: PriceList) => Promise<void>;
  revision?: number;
  notice: string;
  back: () => void;
  storageError: boolean;
  byQuestion: boolean;
  changeOrder: (byQuestion: boolean) => void;
}) {
  const [filter, setFilter] = useState(""),
    [section, setSection] = useState(""),
    [collapsed, setCollapsed] = useState<string[]>([]);
  const [fileError, setFileError] = useState("");
  const [importing, setImporting] = useState(false);
  const id = useId();
  function download() {
    const url = URL.createObjectURL(
      new Blob([priceFile(prices)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "Fleetwise-service-prices.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function restore(file: File) {
    setFileError("");
    let next: PriceList;
    try {
      if (file.size > LIMITS.dfyPriceBookBytes.value) throw Error();
      next = importPriceFile(await file.text());
    } catch {
      setFileError("badFile");
      return;
    }
    const changed = entries.filter(
      (s) =>
        JSON.stringify(defaultPrice(s.id, next)) !==
        JSON.stringify(defaultPrice(s.id, prices)),
    ).length;
    if (!changed) {
      setFileError("same");
      return;
    }
    if (
      !window.confirm(
        tr(revision ? "importShared" : "importOffline") + " " + changed,
      )
    )
      return;
    setImporting(true);
    try {
      await save(next);
      setFileError("restored");
    } catch (e) {
      setFileError(
        e instanceof Error && e.message === "conflict"
          ? "conflict"
          : "saveFailed",
      );
    } finally {
      setImporting(false);
    }
  }

  const tr = (key: string) => t("dfy.prices." + key, locale);
  const title = (id: string) =>
    t(
      id === "foreman" ? "dfy.call.foreman" : "dfy.services." + id + ".title",
      locale,
    );

  const options = byQuestion
    ? questions.map((key, i) => ({
        key,
        label:
          tr("question") +
          " " +
          (i + 1) +
          " · " +
          t("dfy.call.questions." + key + ".short", locale),
        prompt: t("dfy.call.questions." + key + ".ask", locale),
      }))
    : CATEGORIES.map((key) => ({
        key,
        label: t("dfy.categories." + key, locale),
        prompt: "",
      }));
  const term = filter.trim().toLowerCase();
  const groups = options
    .filter((g) => !section || section === g.key)
    .map((g) => ({
      ...g,
      rows: entries.filter(
        (s) =>
          (byQuestion ? s.question : s.category) === g.key &&
          title(s.id).toLowerCase().includes(term),
      ),
    }))
    .filter((g) => g.rows.length);
  const allClosed = groups.every((g) => collapsed.includes(g.key));
  function renderRow(s: (typeof entries)[number]) {
    const initial = defaultPrice(s.id, prices);
    const amount = labourAmount(
      initial.minutes,
      1,
      100,
      initial.pricing,
    ).amount;
    const rate =
      initial.pricing?.mode === "unit"
        ? initial.minutes
          ? (amount * 60) / initial.minutes
          : 0
        : (initial.pricing?.cents ?? DFY_HOURLY_CENTS);
    return (
      <li
        key={s.id}
        className="flex flex-wrap items-center justify-between gap-3 py-4"
      >
        <div className="min-w-0 flex-[1_1_260px]">
          <p className="font-semibold">
            {title(s.id)}{" "}
            {prices[s.id] && (
              <span className="ml-2 text-xs text-brand-ink">{tr("saved")}</span>
            )}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            {s.id === "foreman"
              ? tr("supervisorScope")
              : t("dfy.services." + s.id + ".scope", locale)}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            {t("dfy.categories." + s.category, locale)} ·{" "}
            {t("dfy.basisOptions." + s.basis, locale)}
          </p>
        </div>
        <div className="text-sm">
          <strong>
            {rands(amount)} {tr("each")}
          </strong>
          <p className="text-ink-muted">
            {decimal(initial.minutes)} min · {rands(rate)}/h
          </p>
        </div>
        <PriceEditor
          locale={locale}
          title={title(s.id)}
          initial={initial}
          reset={{ minutes: s.minutes }}
          apply={(value) => {
            const next = { ...prices };
            if (value.minutes === s.minutes && !value.pricing)
              delete next[s.id];
            else next[s.id] = value;
            return save(next);
          }}
        />
      </li>
    );
  }
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h2 className="text-lg font-bold">{tr("title")}</h2>
          <p className="mt-2 text-sm text-ink-muted">
            {tr(revision ? "shared" : "scope")}
          </p>
        </div>
        <Button onClick={back}>{tr("back")}</Button>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={download}>
          {tr("export")}
        </Button>
        <input
          type="file"
          hidden
          id={id + "file"}
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void restore(file);
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={importing}
          onClick={() => document.getElementById(id + "file")?.click()}
        >
          {tr(importing ? "saving" : "import")}
        </Button>
        {revision && (
          <span role="status" className="text-sm font-semibold text-brand-ink">
            {tr("revision")} {revision} {notice === "saved" && tr("stored")}
          </span>
        )}
      </div>
      {(fileError || notice === "conflict") && (
        <p className="mb-3 text-sm font-semibold" role="status">
          {tr(fileError || "conflict")}
        </p>
      )}
      {storageError && !revision && (
        <p role="alert" className="mb-3 text-sm text-status-overdue">
          {tr("storageError")}
        </p>
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label={tr("order")}
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-sm font-semibold">{tr("order")}</span>
          {[true, false].map((mode) => (
            <Button
              key={String(mode)}
              size="sm"
              variant={mode === byQuestion ? "primary" : "secondary"}
              aria-pressed={mode === byQuestion}
              onClick={() => {
                if (mode === byQuestion) return;
                setSection("");
                setCollapsed([]);
                changeOrder(mode);
              }}
            >
              {tr(mode ? "byQuestion" : "byCategory")}
            </Button>
          ))}
        </div>
        {groups.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setCollapsed(allClosed ? [] : groups.map((g) => g.key))
            }
          >
            {tr(allClosed ? "expand" : "collapse")}
          </Button>
        )}
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">
          {t("dfy.search", locale)}
          <Input
            type="search"
            className="mt-1"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setCollapsed([]);
            }}
          />
        </label>
        <label className="text-sm font-semibold">
          {tr(byQuestion ? "show" : "category")}
          <Select
            className="mt-1"
            value={section}
            onChange={(e) => {
              setSection(e.target.value);
              setCollapsed([]);
            }}
          >
            <option value="">{tr(byQuestion ? "allQuestions" : "all")}</option>
            {options.map((g) => (
              <option key={g.key} value={g.key}>
                {g.label}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {!groups.length && <p role="status">{tr("noMatches")}</p>}
      {groups.map((g) => {
        const closed = collapsed.includes(g.key);
        const heading = id + g.key;
        return (
          <section
            key={g.key}
            aria-labelledby={heading}
            className="border-t border-edge-mid"
          >
            <h3>
              <button
                type="button"
                className="focus-ring flex w-full items-center justify-between gap-3 bg-brand-tint px-3 py-3 text-left text-brand-ink hover:bg-brand-100"
                aria-expanded={!closed}
                aria-controls={heading + "-rows"}
                onClick={() =>
                  setCollapsed((old) =>
                    closed ? old.filter((k) => k !== g.key) : [...old, g.key],
                  )
                }
              >
                <span className="min-w-0">
                  <span className="block font-semibold" id={heading}>
                    {g.label}
                  </span>
                  {g.prompt && !closed && (
                    <span className="mt-1 block text-sm">{g.prompt}</span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-sm font-semibold">
                  <span className="sr-only">{tr("items")} </span>
                  {g.rows.length}
                  <ChevronDownIcon className={closed ? "" : "rotate-180"} />
                </span>
              </button>
            </h3>
            <div id={heading + "-rows"} hidden={closed} className="px-3">
              {g.key === "fleet" && (
                <p className="pt-3 text-sm text-ink-muted">{tr("fleetHelp")}</p>
              )}
              {(g.key === "visit" || g.key === "visits") && (
                <p className="pt-3 text-sm text-ink-muted">
                  {t("dfy.travelPolicy", locale)}
                </p>
              )}
              <ul className="divide-y divide-sand-200">
                {g.rows.map(renderRow)}
              </ul>
            </div>
          </section>
        );
      })}
    </Card>
  );
}
