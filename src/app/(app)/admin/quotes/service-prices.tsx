"use client";

import { useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands, parseRandsToCents } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import { SERVICES } from "@/lib/dfy-quotes/catalogue";
import {
  CATEGORIES,
  DFY_HOURLY_CENTS,
  labourAmount,
  type Pricing,
  type QuoteCalculation,
} from "@/lib/dfy-quotes/model";
import { decimal, duration } from "@/lib/dfy-quotes/presentation";
import { type PriceList, type ServicePrice } from "@/lib/dfy-quotes/prices";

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
  apply: (value: ServicePrice) => void;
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
  function save(value: ServicePrice) {
    try {
      apply(value);
      close();
    } catch {
      setFailed(true);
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
      {(!validTime || !validMoney || failed) && (
        <p role="alert" className="text-sm text-status-overdue">
          {failed
            ? t("dfy.error", locale)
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
          <Button variant="ghost" onClick={() => save(reset)}>
            {tr("reset")}
          </Button>
        )}
        <Button variant="secondary" onClick={close}>
          {t("dfy.cancel", locale)}
        </Button>
        <Button
          disabled={!ready || !validMoney || !validTime}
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
          {adding ? t("dfy.call.add", locale) : tr(line ? "apply" : "save")}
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
const pricedServices = SERVICES.filter((s) => s.id !== "travel");
const supervisor = {
  ...SERVICES.find((s) => s.id === "driver_call")!,
  id: "foreman",
  basis: "sites" as const,
  frequency: "weekly" as const,
};
const entries = [...pricedServices, supervisor];
export function defaultPrice(service: string, prices: PriceList): ServicePrice {
  return (
    prices[service] ?? {
      minutes: entries.find((s) => s.id === service)?.minutes ?? 0,
    }
  );
}
export function ServicePrices({
  locale,
  prices,
  save,
  back,
  storageError,
}: {
  locale: Lang;
  prices: PriceList;
  save: (value: PriceList) => void;
  back: () => void;
  storageError: boolean;
}) {
  const [filter, setFilter] = useState(""),
    [category, setCategory] = useState("");
  const tr = (key: string) => t("dfy.prices." + key, locale);
  const title = (id: string) =>
    t(
      id === "foreman" ? "dfy.call.foreman" : "dfy.services." + id + ".title",
      locale,
    );
  const rows = entries.filter(
    (s) =>
      (category === "" || category === s.category) &&
      title(s.id).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h2 className="text-lg font-bold">{tr("title")}</h2>
          <p className="mt-2 text-sm text-ink-muted">{tr("scope")}</p>
        </div>
        <Button onClick={back}>{tr("back")}</Button>
      </div>
      {storageError && (
        <p role="alert" className="mb-3 text-sm text-status-overdue">
          {tr("storageError")}
        </p>
      )}
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">
          {t("dfy.search", locale)}
          <Input
            type="search"
            className="mt-1"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <label className="text-sm font-semibold">
          {tr("category")}
          <Select
            className="mt-1"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{tr("all")}</option>
            {CATEGORIES.map((k) => (
              <option key={k} value={k}>
                {t("dfy.categories." + k, locale)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <p className="mb-3 text-sm text-ink-muted">
        {t("dfy.travelPolicy", locale)}
      </p>
      {!rows.length && <p>{tr("noMatches")}</p>}
      <ul className="divide-y divide-sand-200">
        {rows.map((s) => {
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
                    <span className="ml-2 text-xs text-brand-ink">
                      {tr("saved")}
                    </span>
                  )}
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
                  save(next);
                }}
              />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
