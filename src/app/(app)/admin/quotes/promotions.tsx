"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogForm, useDialogForm } from "@/components/ui/dialog-form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import {
  calculateQuote,
  type QuoteDraft,
  type QuoteCalculation,
} from "@/lib/dfy-quotes/model";
import { promotionRows } from "@/lib/dfy-quotes/presentation";
import { amountBox, figureBox, typedNumber } from "@/lib/typed-number";

type Props = { q: QuoteDraft; locale: Lang; apply: (q: QuoteDraft) => void };
type Value = { fixed: boolean; value: string };
function initial(percent = 0, cents = 0): Value {
  return {
    fixed: !!cents,
    value: cents ? amountBox(cents) : percent ? figureBox(percent) : "",
  };
}
function read({ fixed, value }: Value) {
  if (!value.trim()) return 0;
  const n = typedNumber(value);
  if (n === null || n < 0 || n > (fixed ? 10000000 : 100)) return null;
  return fixed ? Math.round(n * 100) : n;
}
function clear(q: QuoteDraft): QuoteDraft {
  const clean = { ...q, discountPercent: 0, discountMonths: 0 };
  delete clean.promotionName;
  delete clean.discountCents;
  delete clean.setupDiscountCents;
  delete clean.setupDiscountPercent;
  delete clean.ongoingDiscount;
  return clean;
}

export function PromotionSummary({
  q,
  r,
  locale,
}: {
  q: QuoteDraft;
  r: QuoteCalculation;
  locale: Lang;
}) {
  const rows = promotionRows(q, r, locale);
  if (!rows.length) return null;
  return (
    <div className="my-3 space-y-1 rounded-xl bg-brand-tint p-3 text-sm text-brand-ink">
      <p className="break-words font-bold">
        {q.promotionName || t("dfy.offer.active", locale)}
      </p>
      {rows.map(([key, cents]) => (
        <div key={key} className="flex justify-between gap-2">
          <span>{key}</span>
          <strong className="tabular-nums">{rands(cents)}</strong>
        </div>
      ))}
    </div>
  );
}

function OfferForm({ q, locale, apply }: Props) {
  const tr = (k: string) => t("dfy.offer." + k, locale);
  const { close } = useDialogForm();
  const [name, setName] = useState(q.promotionName ?? "");
  const [monthly, setMonthly] = useState(() =>
    initial(q.discountPercent, q.discountCents),
  );
  const [once, setOnce] = useState(() =>
    initial(q.setupDiscountPercent, q.setupDiscountCents),
  );
  const [ongoing, setOngoing] = useState(!!q.ongoingDiscount);
  const [months, setMonths] = useState(String(q.discountMonths || 1));
  const m = read(monthly),
    o = read(once),
    duration = Number(months);
  const valid =
    m !== null &&
    o !== null &&
    (!m ||
      ongoing ||
      (Number.isInteger(duration) && duration >= 1 && duration <= 36));
  const next: QuoteDraft = valid
    ? {
        ...clear(q),
        promotionName: name.trim() || undefined,
        discountPercent: monthly.fixed ? 0 : m,
        discountCents: monthly.fixed ? m : undefined,
        discountMonths: m && !ongoing ? duration : 0,
        ongoingDiscount: !!m && ongoing,
        setupDiscountPercent: once.fixed ? undefined : o,
        setupDiscountCents: once.fixed ? o : undefined,
      }
    : clear(q);
  const preview = calculateQuote(next);
  const noLabour = !!(
    (m && !preview.monthlyLabourCents) ||
    (o && !preview.setupLabourCents)
  );
  const capped =
    (next.discountCents ?? 0) > preview.discountCents ||
    (next.setupDiscountCents ?? 0) > preview.setupDiscountCents;
  function amount(
    id: "monthly" | "once",
    input: Value,
    set: (v: Value) => void,
    labour: number,
  ) {
    const label = tr(id);
    return (
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-semibold">{label}</p>
        <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-2">
          <Select
            name={id + "Type"}
            aria-label={label + " · " + tr("unit")}
            value={input.fixed ? "fixed" : "percent"}
            onChange={(e) =>
              set({ fixed: e.target.value === "fixed", value: "" })
            }
          >
            <option value="percent">{tr("percent")}</option>
            <option value="fixed">{tr("fixed")}</option>
          </Select>
          <Input
            name={id + "Discount"}
            inputMode="decimal"
            placeholder="0"
            aria-label={label}
            value={input.value}
            invalid={read(input) === null}
            onChange={(e) => set({ ...input, value: e.target.value })}
          />
        </div>
        <p className="text-xs text-ink-muted">
          {tr("available")} · {rands(labour)}
        </p>
      </div>
    );
  }
  function save(value: QuoteDraft) {
    apply(value);
    close();
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={!preview.monthlyLabourCents}
          onClick={() => {
            setName(name || tr("launch"));
            setMonthly(initial(10));
            setMonths("3");
            setOngoing(false);
          }}
        >
          {tr("preset")}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={!preview.setupLabourCents}
          onClick={() => setOnce(initial(100))}
        >
          {tr("waive")}
        </Button>
      </div>
      <label className="block text-sm font-semibold">
        {tr("name")}
        <Input
          className="mt-1"
          name="promotionName"
          maxLength={64}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {amount("monthly", monthly, setMonthly, preview.monthlyLabourCents)}
        {amount("once", once, setOnce, preview.setupLabourCents)}
      </div>
      {!!m && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm font-semibold">
            {tr("duration")}
            <Select
              className="mt-1"
              name="discountDuration"
              value={ongoing ? "ongoing" : "limited"}
              onChange={(e) => setOngoing(e.target.value === "ongoing")}
            >
              <option value="limited">{tr("limited")}</option>
              <option value="ongoing">{tr("ongoing")}</option>
            </Select>
          </label>
          {!ongoing && (
            <label className="text-sm font-semibold">
              {tr("months")}
              <Input
                name="discountMonths"
                className="mt-1"
                type="number"
                inputMode="numeric"
                min={1}
                max={36}
                step={1}
                value={months}
                onChange={(e) => setMonths(e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      <p className="text-sm text-ink-muted">{t("dfy.promotionHelp", locale)}</p>
      {(!valid || noLabour || capped) && (
        <p role="alert" className="text-sm font-semibold text-callout-warn-ink">
          {tr(!valid ? "bad" : noLabour ? "none" : "cap")}
        </p>
      )}
      {valid && (
        <div aria-live="polite">
          <PromotionSummary q={next} r={preview} locale={locale} />
          <div className="flex justify-between gap-2 font-bold">
            <span>{t("dfy.firstMonth", locale)}</span>
            <span>{rands(preview.firstMonthCents)}</span>
          </div>
        </div>
      )}
      <div className="sticky bottom-0 -mx-5 flex flex-wrap justify-end gap-2 border-t border-sand-100 bg-surface px-5 py-3">
        {(!!q.discountPercent ||
          !!q.discountCents ||
          !!q.setupDiscountPercent ||
          !!q.setupDiscountCents) && (
          <Button variant="ghost" onClick={() => save(clear(q))}>
            {tr("remove")}
          </Button>
        )}
        <Button variant="secondary" onClick={close}>
          {t("dfy.cancel", locale)}
        </Button>
        <Button
          disabled={
            !valid ||
            noLabour ||
            !(preview.discountCents || preview.setupDiscountCents)
          }
          onClick={() => save(next)}
        >
          {tr("apply")}
        </Button>
      </div>
    </div>
  );
}
export function Promotions(props: Props) {
  const title = t("dfy.offer.title", props.locale);
  return (
    <DialogForm
      trigger={title}
      triggerSize="sm"
      triggerVariant="secondary"
      title={title}
      closeLabel={t("dfy.close", props.locale)}
    >
      <OfferForm {...props} />
    </DialogForm>
  );
}
