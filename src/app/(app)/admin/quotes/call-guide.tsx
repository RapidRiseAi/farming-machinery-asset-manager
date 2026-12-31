"use client";
import { useId, useRef, useState, type ReactNode } from "react";
import { PromotionSummary } from "./promotions";
import { PriceEditor, defaultPrice } from "./service-prices";
import {
  priceNewQuote,
  setLinePrice,
  type PriceList,
} from "@/lib/dfy-quotes/prices";
import { Button } from "@/components/ui/button";
import { Input, type InputProps } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { SERVICES } from "@/lib/dfy-quotes/catalogue";
import {
  calculateQuote,
  parseQuote,
  type QuoteDraft,
  type QuoteCalculation,
} from "@/lib/dfy-quotes/model";
import {
  labourLabel,
  distanceLabel,
  lineDetail,
  taxLabel,
} from "@/lib/dfy-quotes/presentation";
import {
  answer,
  choice,
  count,
  fields,
  groupFor,
  missing,
  questions,
  reviseCall,
  sections,
  startCall,
  updateCount,
  type Question,
} from "@/lib/dfy-quotes/call";
import { figureBox, typedNumber } from "@/lib/typed-number";
import { ArrowRightIcon } from "@/components/ui/icons";
import { keepWords } from "@/components/ui/keep-words";

/** A count of the call: the box holds what is typed ("45," on the way to "45,5"), the quote the number it makes. */
function CountBox({ value, onCount, ...box }: Omit<InputProps, "value" | "onChange"> & { value: number; onCount: (n: number) => void }) {
  const [text, setText] = useState("");
  return (
    <Input
      {...box}
      value={(typedNumber(text) ?? 0) === value && text ? text : value ? figureBox(value) : ""}
      onChange={(e) => {
        setText(e.target.value);
        onCount(typedNumber(e.target.value) ?? 0);
      }}
    />
  );
}

const options = {
  fleet: 0,
  setup: 3,
  paper: 4,
  maintenance: 3,
  jobs: 3,
  quotes: 3,
  drivers: 5,
  trips: 4,
  fuel: 3,
  stock: 3,
  finance: 4,
  report: 5,
  visit: 2,
};

const stages = ["start", "work", "support", "review"];
type Props = {
  prices: PriceList;
  openBook: ReactNode;
  promotions: ReactNode;
  addCustom: ReactNode;
  customActions: (line: QuoteDraft["lines"][number]) => ReactNode;
  q: QuoteDraft;
  r: QuoteCalculation;
  locale: Lang;
  onChange: (q: QuoteDraft) => void;
  advanced: () => void;
  step: number;
  onStep: (s: number) => void;
  actions: ReactNode;
  editor: ReactNode;
  preview: ReactNode;
  benefits: ReactNode;
  warnings: string[];
  portable?: ReactNode;
};
export function CallGuide({
  prices,
  openBook,
  promotions,
  addCustom,
  customActions,
  q,
  r,
  locale,
  onChange,
  advanced,
  step,
  onStep,
  actions,
  editor,
  preview,
  benefits,
  warnings,
  portable,
}: Props) {
  const [filter, setFilter] = useState("");
  const [error, setError] = useState(false);
  const id = useId(),
    top = useRef<HTMLDivElement>(null);
  const tr = (k: string) => t("dfy.call." + k, locale);
  const topic = (k: Question | "custom") =>
    k === "custom" ? tr("custom") : tr("questions." + k + ".short");
  const summary = r.standard.grossCents;
  const unresolved = questions.filter((k) => missing(q, k));
  const unanswered = unresolved.filter(
    (k) => k !== "fleet" && choice(q, k) < 0,
  );
  const required = unresolved.filter((k) => !unanswered.includes(k));
  const priced = summary > 0 || r.setupLabourCents + r.setupTravelCents > 0;
  function go(s: number, k?: Question) {
    onStep(s);
    requestAnimationFrame(() => {
      const target = k ? document.getElementById(id + k) : top.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    });
  }
  function jump(k: Question) {
    go(
      sections.findIndex((section) => section.some((item) => item === k)),
      k,
    );
  }
  function update(next: QuoteDraft) {
    try {
      const revised = reviseCall(q, next, locale, prices);
      parseQuote(revised);
      calculateQuote(revised);
      onChange(revised);
      setError(false);
    } catch {
      setError(true);
    }
  }
  function reset(p: "small" | "lodge" | "fleetPreset" | "blank") {
    if (
      (q.lines.length ||
        q.monthlyKm ||
        q.setupKm ||
        q.call?.notes ||
        r.assets ||
        q.call?.choices.some((v) => v >= 0) ||
        (p === "blank" && q.customer)) &&
      !window.confirm(tr("reset"))
    )
      return;
    setFilter("");
    const next = priceNewQuote(startCall(p, locale), prices);
    onChange(
      p === "blank"
        ? next
        : {
            ...next,
            customer: q.customer,
            contact: q.contact,
            reference: q.reference,
            validUntil: q.validUntil,
          },
    );
    setError(false);
    go(0);
  }
  const groups = [...questions, "custom"] as const;
  const group = (k: Question | "custom") =>
    r.lines.filter(
      (l) => (l.service === "custom" ? "custom" : groupFor(l)) === k,
    );
  function groupPrice(k: Question | "custom") {
    const rows = group(k);
    const sum = (once: boolean) =>
      rows.filter((l) => l.oneOff === once).reduce((s, l) => s + l.cents, 0) +
      (k === "visit" ? (once ? r.setupTravelCents : r.monthlyTravelCents) : 0);
    return [
      sum(false) ? rands(sum(false)) : "",
      sum(true) ? rands(sum(true)) + " " + tr("once").toLowerCase() : "",
    ]
      .filter(Boolean)
      .join(" + ");
  }
  const name = (
    <label className="block min-w-0 flex-1 text-sm font-semibold">
      {tr("name")}
      <Input
        autoComplete="off"
        name="callCustomer"
        className="mt-1"
        maxLength={160}
        value={q.customer}
        onChange={(e) => onChange({ ...q, customer: e.target.value })}
      />
    </label>
  );
  function ask(k: Question) {
    const v = choice(q, k),
      inputs = fields(k, v),
      rows = group(k);
    return (
      <section
        key={k}
        id={id + k}
        tabIndex={-1}
        className="scroll-mt-28 py-5 outline-none"
      >
        <div className="flex items-start gap-3">
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${missing(q, k) ? "bg-sand-100 text-ink-muted" : "bg-brand-600 text-white"}`}
          >
            {questions.indexOf(k) + 1}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap justify-between gap-1">
              <h2 id={id + k + "ask"} className="font-semibold leading-snug">
                {tr("questions." + k + ".ask")}
              </h2>
              <span className="text-sm font-semibold text-brand-ink">
                {groupPrice(k)}
              </span>
            </div>
            <p className="mt-1 text-sm text-ink-muted">
              {tr("questions." + k + ".hint")}
            </p>
            {k !== "fleet" && (
              <div
                role="group"
                aria-labelledby={id + k + "ask"}
                className="mt-3 flex flex-wrap gap-2"
              >
                {Array.from({ length: options[k] }, (_, i) => (
                  <Button
                    size="sm"
                    key={i}
                    variant={i === v ? "primary" : "secondary"}
                    aria-pressed={i === v}
                    className="whitespace-normal text-left"
                    onClick={() => update(answer(q, k, i))}
                  >
                    {tr("questions." + k + ".a" + i)}
                  </Button>
                ))}
              </div>
            )}
            {inputs.length > 0 && (
              <div
                className={`mt-3 grid grid-cols-2 gap-3 ${k === "fleet" ? "sm:grid-cols-3" : "sm:max-w-md"}`}
              >
                {inputs.map((field) => (
                  <label
                    key={field}
                    className="flex min-w-0 flex-col justify-between gap-1 text-sm text-ink-muted"
                  >
                    {tr("counts." + field)}
                    <CountBox
                      name={field}
                      type="number"
                      inputMode={field === "monthlyKm" ? "decimal" : "numeric"}
                      step={field === "monthlyKm" ? "0.01" : 1}
                      min={0}
                      max={field === "visit" ? 1440 : 100000}
                      placeholder="0"
                      value={count(q, field)}
                      onFocus={(e) => e.currentTarget.select()}
                      onCount={(n) => update(updateCount(q, field, n))}
                    />
                  </label>
                ))}
              </div>
            )}
            {v > 0 && missing(q, k) && (
              <p
                role="status"
                className="mt-2 text-sm font-semibold text-callout-warn-ink"
              >
                {tr("check")}
              </p>
            )}
            {k === "visit" && v === 1 && q.monthlyKm > 0 && (
              <p className="mt-2 text-sm font-semibold text-brand-ink">
                {distanceLabel(q.monthlyKm)} = {rands(r.monthlyTravelCents)}
              </p>
            )}
            {k === "visit" && v === 1 && !count(q, "monthlyKm") && (
              <p className="mt-2 text-sm text-ink-muted">{tr("visitZero")}</p>
            )}
            {rows.length > 0 && (
              <p className="mt-3 text-sm text-brand-ink">
                {keepWords(rows.map((l) => l.title).join(" · "))}
              </p>
            )}
          </div>
        </div>
      </section>
    );
  }
  const alert =
    "rounded-xl bg-callout-warn-bg p-3 text-sm text-callout-warn-ink";
  const matches = SERVICES.filter((s) =>
    t("dfy.services." + s.id + ".title", locale)
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  const review = (
    <div className="space-y-4">
      <Card>
        <h2 className="mb-3 text-lg font-bold">{tr("details")}</h2>
        {name}
        <div className="mt-3 flex flex-wrap gap-2">{editor}</div>
        <label className="mt-4 block text-sm font-semibold">
          {tr("notes")}
          <Textarea
            maxLength={2000}
            rows={2}
            className="mt-1"
            value={q.call?.notes ?? ""}
            onChange={(e) =>
              onChange({ ...q, call: { ...q.call!, notes: e.target.value } })
            }
          />
        </label>
      </Card>
      {unresolved.length > 0 && (
        <div className={alert}>
          <p className="font-bold">{tr("open")}</p>
          <p>{required.length ? tr("zero") : tr("excludedTip")}</p>
          <div className="my-2 flex flex-wrap gap-1">
            {unresolved.map((k) => (
              <Button
                key={k}
                size="sm"
                variant="secondary"
                onClick={() => jump(k)}
              >
                {topic(k)}
              </Button>
            ))}
          </div>
          {!!unanswered.length && (
            <Button
              size="sm"
              className="whitespace-normal"
              onClick={() =>
                update(unanswered.reduce((draft, k) => answer(draft, k, 0), q))
              }
            >
              {tr("fill")}
            </Button>
          )}
        </div>
      )}
      {warnings.map((w) => (
        <p key={w} className={alert}>
          {t("dfy." + w, locale)}
        </p>
      ))}
      {choice(q, "visit") === 1 && !count(q, "monthlyKm") && (
        <p className={alert}>{tr("visitZero")}</p>
      )}
      <Card>
        <h2 className="text-lg font-bold">{tr("included")}</h2>
        <p className="mt-1 text-sm text-ink-muted">{tr("reviewTip")}</p>
        {groups
          .filter((k) => group(k).length)
          .map((k) => (
            <div key={k} className="mt-4 border-t border-edge-mid pt-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-brand-ink">{topic(k)}</h3>
                {k === "custom" ? (
                  addCustom
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => jump(k)}>
                    {tr("editAnswer")}
                  </Button>
                )}
              </div>
              {group(k).map((l) => (
                <div
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
                >
                  <div className="min-w-0 flex-[1_1_205px] break-words">
                    {l.title}
                    {l.service === "custom" && l.scope && (
                      <p className="text-sm text-ink-muted">{l.scope}</p>
                    )}
                    <div className="text-xs text-ink-muted">
                      {lineDetail(l, q, locale)}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <strong>{rands(l.cents)}</strong>
                    <p className="text-xs text-ink-muted">
                      {l.oneOff ? tr("once") : tr("perMonth")}
                    </p>
                  </div>
                  {k === "custom" && customActions(l)}
                  <PriceEditor
                    title={l.title}
                    locale={locale}
                    line={l}
                    initial={l}
                    reset={
                      l.service === "custom"
                        ? { minutes: l.minutes }
                        : defaultPrice(l.service, prices)
                    }
                    apply={(p) => {
                      const changed = setLinePrice(q, l.id, p);
                      calculateQuote(changed);
                      onChange(changed);
                    }}
                  />
                </div>
              ))}
            </div>
          ))}
        {q.monthlyKm > 0 && (
          <p className="mt-3 text-sm">
            {t("dfy.monthlyTravel", locale)} · {distanceLabel(q.monthlyKm)} ={" "}
            {rands(r.monthlyTravelCents)}
          </p>
        )}
        {q.setupKm > 0 && (
          <p className="mt-3 text-sm">
            {t("dfy.setupTravel", locale)} · {distanceLabel(q.setupKm)} ={" "}
            {rands(r.setupTravelCents)}
          </p>
        )}
        <div className="mt-4">
          <Button
            variant="secondary"
            className="whitespace-normal"
            onClick={advanced}
          >
            {tr("edit")}
          </Button>
        </div>
        <Disclosure className="mt-4" summary={tr("show")}>
          <label className="mb-4 block text-sm font-semibold">
            {t("dfy.search", locale)}
            <Input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
          {questions
            .filter((k) =>
              matches.some(
                (s) => groupFor({ service: s.id, category: s.category }) === k,
              ),
            )
            .map((k) => (
              <div key={k} className="mb-4">
                <h3 className="font-semibold">{topic(k)}</h3>
                {matches
                  .filter(
                    (s) =>
                      groupFor({ service: s.id, category: s.category }) === k,
                  )
                  .map((s) => {
                    const enabled =
                      s.id === "travel"
                        ? q.monthlyKm + q.setupKm > 0
                        : q.lines.some((l) => l.service === s.id);
                    return (
                      <p
                        key={s.id}
                        className="flex justify-between gap-3 py-1 text-sm"
                      >
                        <span>
                          {t("dfy.services." + s.id + ".title", locale)}
                        </span>
                        <strong
                          className={
                            enabled ? "text-brand-ink" : "text-ink-muted"
                          }
                        >
                          {tr(enabled ? "yes" : "no")}
                        </strong>
                      </p>
                    );
                  })}
              </div>
            ))}
        </Disclosure>
      </Card>
      <Disclosure summary={tr("customerPreview")}>{preview}</Disclosure>
      <Disclosure summary={t("dfy.benefits", locale)}>{benefits}</Disclosure>
    </div>
  );
  const nav = (
    <div className="flex flex-wrap justify-between gap-2">
      {step > 0 ? (
        <Button variant="secondary" onClick={() => go(step - 1)}>
          {tr("previous")}
        </Button>
      ) : (
        <span />
      )}
      {step < 3 && (
        <Button onClick={() => go(step + 1)} rightIcon={<ArrowRightIcon />}>
          {tr(step === 2 ? "review" : "next")}
        </Button>
      )}
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-xl text-sm text-ink-muted">{tr("lead")}</p>
        <div className="flex flex-wrap gap-1">
          {addCustom}
          {promotions}
          {openBook}
          {portable}
          <Button size="sm" variant="ghost" onClick={advanced}>
            {tr("advanced")}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => reset("blank")}>
            {tr("restart")}
          </Button>
        </div>
      </div>
      <div ref={top} tabIndex={-1} className="scroll-mt-24 outline-none">
        <div className="mb-3 flex items-center justify-between text-sm text-ink-muted">
          <span>
            {13 - unresolved.length} {tr("answered")}
          </span>
          <span className="font-semibold text-brand-ink lg:hidden">
            {rands(r.introductory.grossCents)} / {tr("monthly").toLowerCase()}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stages.map((s, i) => (
            <Button
              className="whitespace-normal"
              variant={i === step ? "primary" : "secondary"}
              key={s}
              aria-current={i === step ? "step" : undefined}
              onClick={() => go(i)}
            >
              {i + 1}. {tr(s)}
            </Button>
          ))}
        </div>
      </div>
      {error && (
        <p role="alert" className={alert}>
          {t("dfy.error", locale)}
        </p>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_316px]">
        <div className="min-w-0 space-y-4">
          {step === 0 && (
            <Card>
              {name}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{tr("examples")}</span>
                {(["small", "lodge", "fleetPreset"] as const).map((p) => (
                  <Button
                    key={p}
                    size="sm"
                    variant="secondary"
                    onClick={() => reset(p)}
                  >
                    {t("dfy." + p, locale)}
                  </Button>
                ))}
              </div>
            </Card>
          )}
          {q.call?.example && (
            <p className="rounded-xl bg-brand-tint p-3 text-sm text-brand-ink">
              {tr("exampleNote")}
            </p>
          )}
          {step === 3 ? (
            review
          ) : (
            <Card className="pt-2">
              <p className="text-sm text-ink-muted">{tr("countHelp")}</p>
              <div className="divide-y divide-sand-200">
                {sections[step].map(ask)}
              </div>
            </Card>
          )}
          {nav}
        </div>
        <aside
          className={`min-w-0 space-y-3 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto ${step === 3 ? "order-first lg:order-last" : ""}`}
        >
          <Card className="border-brand-200">
            <p className="text-sm font-semibold text-brand-ink">
              {r.discountCents ? t("dfy.offer.before", locale) : tr("live")}
            </p>
            <p
              className="my-1 text-3xl font-bold tracking-tight text-brand-ink"
              aria-live="polite"
            >
              {rands(summary)}
            </p>
            <p className="text-sm text-ink-muted">
              {labourLabel(r, false, locale)} = {rands(r.monthlyLabourCents)}
              <br />
              {distanceLabel(q.monthlyKm)} = {rands(r.monthlyTravelCents)}
            </p>
            <PromotionSummary q={q} r={r} locale={locale} />
            <div className="my-4 space-y-2 border-y border-edge-mid py-3 text-sm">
              {[
                [tr("once"), rands(r.oneOff.grossCents)],

                [tr("first"), rands(r.firstMonthCents)],
                ...(r.perAssetCents !== null
                  ? [[t("dfy.perAsset", locale), rands(r.perAssetCents)]]
                  : []),
              ].map(([label, v]) => (
                <div key={label} className="flex justify-between gap-2">
                  <span>{label}</span>
                  <strong>{v}</strong>
                </div>
              ))}
            </div>
            <p className="mb-3 text-xs text-ink-muted">{taxLabel(q, locale)}</p>
            {step === 3 ? (
              <>
                {!q.customer.trim() || !priced ? (
                  <p className={alert}>{tr("emptyReview")}</p>
                ) : unresolved.length ? (
                  <Button
                    fullWidth
                    className="whitespace-normal"
                    onClick={() => jump(unresolved[0])}
                  >
                    {tr("open")} ({unresolved.length})
                  </Button>
                ) : (
                  actions
                )}
              </>
            ) : (
              <Button fullWidth onClick={() => go(3)} rightIcon={<ArrowRightIcon />}>
                {tr("review")}
              </Button>
            )}
            {step !== 3 && (
              <div className="mt-4 space-y-1">
                {!q.lines.length ? (
                  <p className="text-sm text-ink-muted">{tr("empty")}</p>
                ) : (
                  groups
                    .filter((k) => groupPrice(k))
                    .map((k) => (
                      <button
                        type="button"
                        className="flex w-full justify-between gap-2 rounded-lg px-1 py-2 text-left text-sm hover:bg-surface-hover"
                        onClick={() => (k === "custom" ? go(3) : jump(k))}
                        key={k}
                      >
                        <span>{topic(k)}</span>
                        <span>{groupPrice(k)}</span>
                      </button>
                    ))
                )}
              </div>
            )}
            <p className="mt-3 text-xs text-ink-muted">{tr("estimate")}</p>
          </Card>
        </aside>
      </div>
    </div>
  );
}
