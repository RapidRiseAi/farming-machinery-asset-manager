"use client";

import { Promotions, PromotionSummary } from "./promotions";
import { CallGuide } from "./call-guide";
import { startCall } from "@/lib/dfy-quotes/call";
import {
  PriceFields,
  PriceEditor,
  ServicePrices,
  defaultPrice,
} from "./service-prices";
import {
  priceNewQuote,
  withPrice,
  setLinePrice,
  readPrices,
  fullPrices,
  type PriceBook,
  type PriceList,
} from "@/lib/dfy-quotes/prices";
import Link from "next/link";
import {
  useEffect,
  useActionState,
  useId,
  useMemo,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { downloadLabels } from "@/lib/interaction-labels";
import {
  AUDIENCES,
  BASIS,
  CATEGORIES,
  FREQUENCIES,
  frequencyFactor,
  calculateQuote,
  parseQuote,
  blankQuote,
  type QuoteDraft,
  type QuoteLine,
  type QuoteCalculation,
} from "@/lib/dfy-quotes/model";
import { SERVICES } from "@/lib/dfy-quotes/catalogue";
import {
  serviceLine,
  quotePreset,
  quoteWarnings,
  type Preset,
} from "@/lib/dfy-quotes/presets";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  DialogForm,
  DialogFields,
  DialogActions,
  useDialogForm,
} from "@/components/ui/dialog-form";
import { Disclosure } from "@/components/ui/disclosure";
import { Tabs } from "@/components/ui/tabs";
import { SubmitButton } from "@/components/ui/submit-button";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { DownloadLink } from "@/components/ui/download-link";
import { Fact, FactList } from "@/components/ui/facts";
import { saveDfyQuote, saveDfyPrices } from "./actions";

import {
  decimal,
  lineDetail,
  labourLabel,
  distanceLabel,
  totals,
  taxLabel,
} from "@/lib/dfy-quotes/presentation";
import { typedNumber } from "@/lib/typed-number";
/** What is no figure stops the form ("Check the values"): the model refuses NaN. */
const getNumber = (f: FormData, k: string) => typedNumber(f.get(k)) ?? Number.NaN;
const getText = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

function NumberField({
  name,
  label,
  value,
  max = 100_000,
  step = "any",
  min = 0,
}: {
  name: string;
  label: string;
  value: number;
  max?: number;
  step?: string;
  min?: number;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} required>
      <Input
        id={id}
        name={name}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        required
        defaultValue={value}
      />
    </Field>
  );
}
function TextField({
  name,
  label,
  value,
  multiline = false,
  max = 4000,
  type = "text",
}: {
  name: string;
  label: string;
  value: string;
  multiline?: boolean;
  max?: number;
  type?: string;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      {multiline ? (
        <Textarea
          id={id}
          name={name}
          defaultValue={value}
          maxLength={max}
          rows={3}
        />
      ) : (
        <Input
          id={id}
          name={name}
          type={type}
          defaultValue={value}
          maxLength={max}
        />
      )}
    </Field>
  );
}
function SelectField({
  name,
  label,
  value,
  options,
  onSelect,
}: {
  onSelect?: (v: string) => void;
  name: string;
  label: string;
  value: string;
  options: Array<[string, string]>;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <Select
        id={id}
        name={name}
        defaultValue={value}
        onChange={(e) => onSelect?.(e.target.value)}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </Select>
    </Field>
  );
}
function Editor({
  locale,
  onApply,
  children,
}: {
  locale: Lang;
  onApply: (f: FormData) => void;
  children: ReactNode;
}) {
  const { close } = useDialogForm(),
    [error, setError] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      onApply(new FormData(event.currentTarget));
      close();
    } catch {
      setError(true);
    }
  }
  return (
    <form onSubmit={submit}>
      <DialogFields>{children}</DialogFields>
      {error ? (
        <p role="alert" className="mt-4 text-status-overdue">
          {t("dfy.error", locale)}
        </p>
      ) : null}
      <DialogActions cancelLabel={t("dfy.cancel", locale)}>
        <SubmitButton>{t("dfy.done", locale)}</SubmitButton>
      </DialogActions>
    </form>
  );
}

function QuantityFields({ line, locale }: { line: QuoteLine; locale: Lang }) {
  const [manual, setManual] = useState(line.basis === "manual");
  return (
    <>
      <SelectField
        name="basis"
        label={t("dfy.basis", locale)}
        value={line.basis}
        onSelect={(v) => setManual(v === "manual")}
        options={BASIS.map((k) => [k, t(`dfy.basisOptions.${k}`, locale)])}
      />
      {manual ? (
        <NumberField
          name="quantity"
          label={t("dfy.quantity", locale)}
          value={line.quantity}
        />
      ) : (
        <input type="hidden" name="quantity" value={line.quantity} />
      )}
    </>
  );
}
function CustomFields({
  locale,
  q,
  apply,
}: {
  locale: Lang;
  q: QuoteDraft;
  apply: (next: QuoteDraft) => void;
}) {
  const [title, setTitle] = useState(""),
    [scope, setScope] = useState(""),
    [qty, setQty] = useState("1");
  const [frequency, setFrequency] = useState<QuoteLine["frequency"]>("monthly");
  const quantity = typedNumber(qty) ?? 0;
  const valid = quantity > 0 && quantity <= 100000;
  return (
    <div className="space-y-3">
      <label className="block text-sm font-semibold">
        {t("dfy.titleField", locale)}
        <Input
          name="customTitle"
          className="mt-1"
          placeholder={t("dfy.call.example", locale)}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={160}
        />
      </label>
      <label className="block text-sm font-semibold">
        {t("dfy.call.scope", locale)}
        <Textarea
          className="mt-1"
          name="customScope"
          rows={2}
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          maxLength={1500}
        />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold">
          {t("dfy.call.qty", locale)}
          <Input
            className="mt-1"
            name="customQuantity"
            inputMode="decimal"
            value={qty}
            invalid={!valid}
            onChange={(e) => setQty(e.target.value)}
          />
        </label>
        <SelectField
          name="customFrequency"
          label={t("dfy.frequency", locale)}
          value={frequency}
          onSelect={(v) => setFrequency(v as QuoteLine["frequency"])}
          options={FREQUENCIES.map((k) => [
            k,
            t("dfy.frequencies." + k, locale),
          ])}
        />
      </div>
      {!valid && (
        <p role="alert" className="text-sm text-status-overdue">
          {t("dfy.call.customError", locale)}
        </p>
      )}
      <PriceFields
        adding
        ready={!!title.trim() && valid}
        locale={locale}
        initial={{ minutes: 15 }}
        reset={{ minutes: 15 }}
        line={{
          id: "custom",
          humanPercent: 100,
          oneOff: frequency === "once",
          occurrences: valid
            ? quantity * frequencyFactor(frequency, q.workingDays)
            : 0,
        }}
        apply={(price) =>
          apply({
            ...q,
            lines: [
              ...q.lines,
              {
                id: crypto.randomUUID(),
                service: "custom",
                category: "systems",
                title,
                scope,
                basis: "manual",
                quantity,
                frequency,
                repeats: 1,
                humanPercent: 100,
                ...price,
              },
            ],
          })
        }
      />
    </div>
  );
}
function LineEditor({
  line,
  locale,
  onChange,
}: {
  line: QuoteLine;
  locale: Lang;
  onChange: (line: QuoteLine) => void;
}) {
  return (
    <DialogForm
      trigger={t("dfy.edit", locale)}
      triggerVariant="secondary"
      triggerSize="sm"
      title={line.title}
      closeLabel={t("dfy.close", locale)}
      description={t("dfy.lineHelp", locale)}
    >
      <Editor
        locale={locale}
        onApply={(f) =>
          onChange({
            ...line,
            title: getText(f, "title"),
            scope: getText(f, "scope"),
            basis: getText(f, "basis") as QuoteLine["basis"],
            quantity: getNumber(f, "quantity"),
            frequency: getText(f, "frequency") as QuoteLine["frequency"],
            repeats: getNumber(f, "repeats"),
            minutes: getNumber(f, "minutes"),
            humanPercent: getNumber(f, "humanPercent"),
          })
        }
      >
        <TextField
          name="title"
          label={t("dfy.titleField", locale)}
          value={line.title}
          max={160}
        />
        <QuantityFields line={line} locale={locale} />
        <SelectField
          name="frequency"
          label={t("dfy.frequency", locale)}
          value={line.frequency}
          options={FREQUENCIES.map((k) => [
            k,
            t(`dfy.frequencies.${k}`, locale),
          ])}
        />
        <NumberField
          name="repeats"
          label={t("dfy.repeats", locale)}
          value={line.repeats}
          max={1000}
        />
        <NumberField
          name="minutes"
          label={t("dfy.minutes", locale)}
          value={line.minutes}
          max={10080}
        />

        <NumberField
          name="humanPercent"
          label={t("dfy.humanPercent", locale)}
          value={line.humanPercent}
          max={100}
        />
        <div className="sm:col-span-2">
          <TextField
            name="scope"
            label={t("dfy.scope", locale)}
            value={line.scope}
            multiline
            max={1500}
          />
          <p className="mt-3 text-sm text-sand-600">
            {t("dfy.humanHelp", locale)}
          </p>
        </div>
      </Editor>
    </DialogForm>
  );
}

function ServicePicker({
  locale,
  selected,
  prices,
  onAdd,
}: {
  locale: Lang;
  selected: Set<string>;
  prices: PriceList;
  onAdd: (id: string) => void;
}) {
  const [search, setSearch] = useState(""),
    [category, setCategory] = useState("");
  const id = useId(),
    catId = useId();
  const matches = SERVICES.filter(
    (s) =>
      s.id !== "travel" &&
      (!category || s.category === category) &&
      `${t(`dfy.services.${s.id}.title`, locale)} ${t(`dfy.services.${s.id}.scope`, locale)}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
  );
  return (
    <div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Field htmlFor={id} label={t("dfy.search", locale)}>
          <Input
            id={id}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <Field htmlFor={catId} label={t("dfy.servicesTitle", locale)}>
          <Select
            id={catId}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t("dfy.servicesTitle", locale)}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`dfy.categories.${c}`, locale)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <p className="mb-3 text-sm text-sand-600">
        {t("dfy.assumptions", locale)}
      </p>
      <ul className="max-h-[55vh] space-y-3 overflow-y-auto pr-2">
        {matches.map((s) => (
          <li key={s.id} className="rounded-xl border border-sand-200 p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">
                  {t(`dfy.services.${s.id}.title`, locale)}
                </p>
                <p className="mt-1 text-sm text-sand-600">
                  {t(`dfy.services.${s.id}.scope`, locale)}
                </p>
                <p className="mt-2 text-xs text-sand-600">
                  {defaultPrice(s.id, prices).minutes} min ·{" "}
                  {t(`dfy.basisOptions.${s.basis}`, locale)} ·{" "}
                  {t(`dfy.frequencies.${s.frequency}`, locale)}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={selected.has(s.id)}
                onClick={() => onAdd(s.id)}
              >
                {t(selected.has(s.id) ? "dfy.selected" : "dfy.add", locale)}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Summary({
  q,
  r,
  locale,
}: {
  q: QuoteDraft;
  r: QuoteCalculation;
  locale: Lang;
}) {
  return (
    <Card tone="brand">
      <p className="text-sm font-semibold text-brand-800">
        {t(r.discountCents ? "dfy.offer.before" : "dfy.monthlyTotal", locale)}
      </p>
      <p className="mt-1 break-words text-3xl font-bold tracking-tight text-sand-950">
        {rands(r.standard.grossCents)}
      </p>
      <p className="mt-2 text-sm text-sand-600">
        {labourLabel(r, false, locale)} = {rands(r.monthlyLabourCents)}
        <br />
        {distanceLabel(q.monthlyKm)} = {rands(r.monthlyTravelCents)}
      </p>
      <PromotionSummary q={q} r={r} locale={locale} />
      <div className="mt-5">
        <FactList>
          <Fact
            label={t("dfy.oneOff", locale)}
            value={
              r.setupMinutes
                ? `${rands(r.oneOff.grossCents)} · ${decimal(r.setupMinutes)} min`
                : rands(r.oneOff.grossCents)
            }
          />
          <Fact
            label={t("dfy.perAsset", locale)}
            value={
              r.perAssetCents === null
                ? t("dfy.noAssets", locale)
                : rands(r.perAssetCents)
            }
          />

          <Fact
            label={t("dfy.firstMonth", locale)}
            value={rands(r.firstMonthCents)}
          />
        </FactList>
      </div>
      <p className="mt-4 text-xs text-sand-600">
        {t(q.taxMode === "none" ? "dfy.taxNone" : "dfy.taxInclusive", locale)}
        {q.taxMode !== "none" ? ` (${q.taxPercent}%)` : ""}
      </p>
    </Card>
  );
}

export function Benefits({ locale }: { locale: Lang }) {
  return (
    <div>
      <p className="mb-5 text-sm text-sand-600">
        {t("dfy.benefitsHelp", locale)}
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        {AUDIENCES.map((a) => (
          <Card key={a}>
            <CardTitle>{t(`dfy.benefit.${a}.title`, locale)}</CardTitle>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm">
              <li>{t(`dfy.benefit.${a}.one`, locale)}</li>
              <li>{t(`dfy.benefit.${a}.two`, locale)}</li>
            </ul>
            <p className="mt-4 border-t border-sand-200 pt-3 text-sm text-sand-600">
              {t(`dfy.benefit.${a}.proof`, locale)}
            </p>
          </Card>
        ))}
      </div>
    </div>
  );
}

function QuotePreview({
  q,
  r,
  locale,
}: {
  q: QuoteDraft;
  r: QuoteCalculation;
  locale: Lang;
}) {
  return (
    <Card>
      <p className="text-sm font-bold tracking-widest text-brand-700">
        FLEETWISE
      </p>
      <h2 className="mt-2 text-xl font-semibold">
        {q.customer || t("dfy.customer", locale)}
      </h2>
      <p className="mt-1 whitespace-pre-wrap text-sm text-sand-600">
        {q.contact}
      </p>
      {q.reference ? <p className="mt-1 text-sm">{q.reference}</p> : null}
      {q.validUntil ? (
        <p className="mt-1 text-sm">
          {t("dfy.validUntil", locale)}: {q.validUntil}
        </p>
      ) : null}
      <p className="mt-5 text-sm">{t("dfy.appIncluded", locale)}</p>
      {q.requirements ? (
        <p className="mt-4 whitespace-pre-wrap text-sm">{q.requirements}</p>
      ) : null}
      <PromotionSummary q={q} r={r} locale={locale} />
      {[false, true].map((once) => (
        <div key={String(once)} className="mt-6">
          <h3 className="font-semibold">
            {t(once ? "dfy.oneOff" : "dfy.monthly", locale)}
          </h3>
          <ul className="mt-2 divide-y divide-sand-200">
            {r.lines
              .filter((l) => l.oneOff === once)
              .map((l) => (
                <li key={l.id} className="py-3">
                  <div className="flex justify-between gap-4">
                    <strong className="text-sm">{l.title}</strong>
                    <span className="shrink-0 text-sm">{rands(l.cents)}</span>
                  </div>
                  <p className="mt-1 text-sm text-sand-600">{l.scope}</p>
                  <p className="mt-1 text-xs text-sand-600">
                    {lineDetail(l, q, locale)}
                  </p>
                </li>
              ))}
          </ul>
        </div>
      ))}
      <p className="mt-3 text-sm">{t("dfy.travelPolicy", locale)}</p>
      <div className="mt-5">
        <FactList>
          {totals(q, r, locale).map(([label, amount], i) => (
            <Fact key={i} label={label} value={rands(amount)} />
          ))}
        </FactList>
      </div>
      <p className="mt-4 text-sm">{taxLabel(q, locale)}</p>
      <p className="mt-4 text-sm text-sand-600">{t("dfy.basisNote", locale)}</p>
      {q.serviceHours ? (
        <p className="mt-4 whitespace-pre-wrap text-sm">
          <strong>{t("dfy.serviceHours", locale)}: </strong>
          {q.serviceHours}
        </p>
      ) : null}
      {q.exclusions ? (
        <p className="mt-4 whitespace-pre-wrap text-sm">
          <strong>{t("dfy.exclusions", locale)}: </strong>
          {q.exclusions}
        </p>
      ) : null}
      <p className="mt-4 text-sm text-sand-600">
        {t("dfy.estimateNote", locale)}
      </p>
    </Card>
  );
}

export function QuoteBuilder({
  locale,
  initial,
  savedId,
  savedNotice = false,
  failed = false,
  portable,
  adminId,
  priceBook,
}: {
  locale: Lang;
  initial: QuoteDraft;
  savedId?: string;
  savedNotice?: boolean;
  failed?: boolean;
  portable?: (q: QuoteDraft) => ReactNode;
  adminId?: string;
  priceBook?: PriceBook;
}) {
  const [book, setBook] = useState(false);
  const [byQuestion, setByQuestion] = useState(true);
  const [prices, setPrices] = useState<PriceList>(priceBook?.prices ?? {});
  const [revision, setRevision] = useState(priceBook?.revision);
  const [priceNotice, setPriceNotice] = useState("");

  const [storageError, setStorageError] = useState(false);
  const key = "fleetwise.dfy.prices.v1." + (adminId ?? "offline");
  useEffect(() => {
    try {
      if (!priceBook) setPrices(readPrices(localStorage.getItem(key)));
      setByQuestion(localStorage.getItem(key + ".order") !== "category");
    } catch {
      setStorageError(true);
    }
  }, [key, priceBook]);
  async function savePrices(value: PriceList) {
    if (revision !== undefined) {
      setPriceNotice("");
      const result = await saveDfyPrices(
        revision,
        JSON.stringify(fullPrices(value)),
      );
      if (result.status === "error") throw Error("save_failed");
      setPrices(result.book.prices);
      setRevision(result.book.revision);
      setPriceNotice(result.status);
      if (result.status === "conflict") throw Error("conflict");
      return;
    }

    try {
      localStorage.setItem(key, JSON.stringify(value));
      setPrices(value);
      setStorageError(false);
    } catch {
      setStorageError(true);
      throw Error("storage");
    }
  }
  const openBook = (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        setBook(true);
        window.scrollTo(0, 0);
      }}
    >
      {t("dfy.prices.title", locale)}
    </Button>
  );
  const [q, setQ] = useState(() =>
      !savedId &&
      !initial.call &&
      !initial.lines.length &&
      !initial.monthlyKm &&
      !initial.setupKm &&
      !initial.customer
        ? startCall("blank", locale)
        : initial,
    ),
    [message, setMessage] = useState("");
  const [step, setStep] = useState(savedId || initial.customer ? 3 : 0);
  const [guided, setGuided] = useState(!!q.call);
  const inCall = guided && !!q.call;
  function switchMode() {
    setGuided(!guided);
    window.scrollTo(0, 0);
  }
  const [saveState, saveAction] = useActionState(saveDfyQuote, {
    error: false,
  });
  const r = useMemo(() => calculateQuote(q), [q]);
  const dirty = JSON.stringify(parseQuote(q)) !== JSON.stringify(initial),
    selected = new Set(q.lines.map((l) => l.service));
  function apply(next: QuoteDraft) {
    const checked = parseQuote(next);
    calculateQuote(checked);
    setQ(checked);
    setMessage("");
  }
  function preset(key: Preset | "blank") {
    if ((dirty || savedId) && !window.confirm(t("dfy.resetConfirm", locale)))
      return;
    const next = q.call
      ? startCall(key, locale)
      : key === "blank"
        ? blankQuote()
        : quotePreset(key, locale);
    apply({
      ...priceNewQuote(next, prices),
      customer: q.customer,
      contact: q.contact,
      reference: q.reference,
      validUntil: q.validUntil,
    });
  }
  function addService(id: string) {
    try {
      const service = SERVICES.find((s) => s.id === id);
      if (service)
        apply({
          ...q,
          lines: [
            ...q.lines,
            withPrice(
              serviceLine(service, locale, crypto.randomUUID()),
              prices,
            ),
          ],
        });
    } catch {
      setMessage(t("dfy.error", locale));
    }
  }
  const addCustom = (
    <DialogForm
      trigger={t("dfy.call.add", locale)}
      triggerSize="sm"
      triggerVariant="secondary"
      title={t("dfy.call.add", locale)}
      description={t("dfy.call.customHelp", locale)}
      closeLabel={t("dfy.close", locale)}
    >
      <CustomFields q={q} locale={locale} apply={apply} />
    </DialogForm>
  );
  function saveCheck(event: FormEvent<HTMLFormElement>) {
    if (!q.customer.trim()) {
      event.preventDefault();
      setMessage(t("dfy.saveError", locale));
    }
  }
  const warnings = quoteWarnings(q);
  if (q.previousPricing) warnings.push("legacyPricing");
  if (r.lines.some((l) => l.limited)) warnings.push("prices.limited");
  if (r.lines.some((l) => l.cents === 0)) warnings.push("zeroWarning");
  const editCustomer = (
    <DialogForm
      trigger={t("dfy.customerEdit", locale)}
      title={t("dfy.customerEdit", locale)}
      closeLabel={t("dfy.close", locale)}
      triggerVariant="secondary"
    >
      <Editor
        locale={locale}
        onApply={(f) =>
          apply({
            ...q,
            customer: getText(f, "customer"),
            contact: getText(f, "contact"),
            reference: getText(f, "reference"),
            validUntil: getText(f, "validUntil"),
            requirements: getText(f, "requirements"),
            exclusions: getText(f, "exclusions"),
            serviceHours: getText(f, "serviceHours"),
          })
        }
      >
        <TextField
          name="customer"
          label={t("dfy.customer", locale)}
          value={q.customer}
          max={160}
        />
        <TextField
          name="contact"
          label={t("dfy.contact", locale)}
          value={q.contact}
          max={200}
        />
        <TextField
          name="reference"
          label={t("dfy.reference", locale)}
          value={q.reference}
          max={80}
        />
        <TextField
          name="validUntil"
          label={t("dfy.validUntil", locale)}
          value={q.validUntil}
          type="date"
        />
        <TextField
          name="requirements"
          label={t("dfy.requirements", locale)}
          value={q.requirements}
          multiline
        />
        <TextField
          name="exclusions"
          label={t("dfy.exclusions", locale)}
          value={q.exclusions}
          multiline
        />
        <div className="sm:col-span-2">
          <TextField
            name="serviceHours"
            label={t("dfy.serviceHours", locale)}
            value={q.serviceHours}
            max={300}
          />
        </div>
      </Editor>
    </DialogForm>
  );
  const editFleet = (
    <DialogForm
      trigger={t("dfy.fleetEdit", locale)}
      title={t("dfy.fleetEdit", locale)}
      description={t("dfy.workloadHelp", locale)}
      closeLabel={t("dfy.close", locale)}
      triggerVariant="secondary"
    >
      <Editor
        locale={locale}
        onApply={(f) =>
          apply({
            ...q,
            assets: Object.fromEntries(
              Object.keys(q.assets).map((k) => [k, getNumber(f, k)]),
            ) as QuoteDraft["assets"],
            workload: Object.fromEntries(
              Object.keys(q.workload).map((k) => [k, getNumber(f, k)]),
            ) as QuoteDraft["workload"],
            workingDays: getNumber(f, "workingDays"),
          })
        }
      >
        {Object.entries(q.assets).map(([k, v]) => (
          <NumberField
            key={k}
            name={k}
            label={t(`dfy.basisOptions.${k}`, locale)}
            value={v}
            step="1"
          />
        ))}
        <h3 className="mt-2 font-semibold sm:col-span-2">
          {t("dfy.workload", locale)}
        </h3>
        {Object.entries(q.workload).map(([k, v]) => (
          <NumberField
            key={k}
            name={k}
            label={t(`dfy.basisOptions.${k}`, locale)}
            value={v}
            step="1"
          />
        ))}
        <NumberField
          name="workingDays"
          label={t("dfy.workingDays", locale)}
          value={q.workingDays}
          min={1}
          max={31}
          step="1"
        />
      </Editor>
    </DialogForm>
  );
  const promotions = <Promotions q={q} locale={locale} apply={apply} />;
  const commercial = (
    <DialogForm
      trigger={t("dfy.commercialEdit", locale)}
      title={t("dfy.commercialEdit", locale)}
      closeLabel={t("dfy.close", locale)}
      triggerVariant="secondary"
    >
      <Editor
        locale={locale}
        onApply={(f) =>
          apply({
            ...q,
            monthlyKm: getNumber(f, "monthlyKm"),
            setupKm: getNumber(f, "setupKm"),
            taxMode: getText(f, "taxMode") as QuoteDraft["taxMode"],
            taxPercent: getNumber(f, "taxPercent"),
          })
        }
      >
        <NumberField
          name="monthlyKm"
          label={t("dfy.call.counts.monthlyKm", locale)}
          value={q.monthlyKm}
          step="0.01"
        />
        <NumberField
          name="setupKm"
          label={t("dfy.setupKm", locale)}
          value={q.setupKm}
          step="0.01"
        />
        <p className="text-sm text-sand-600 sm:col-span-2">
          {t("dfy.travelPolicy", locale)}
        </p>
        <SelectField
          name="taxMode"
          label={t("dfy.taxMode", locale)}
          value={q.taxMode}
          options={[
            ["none", t("dfy.taxNone", locale)],

            ["inclusive", t("dfy.taxInclusive", locale)],
          ]}
        />
        <NumberField
          name="taxPercent"
          label={t("dfy.taxPercent", locale)}
          value={q.taxPercent}
          max={30}
        />
        <p className="text-sm text-sand-600 sm:col-span-2">
          {t("dfy.priceBasis", locale)}
        </p>
      </Editor>
    </DialogForm>
  );
  const serviceContent = (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <DialogForm
          trigger={t("dfy.addService", locale)}
          title={t("dfy.addService", locale)}
          closeLabel={t("dfy.close", locale)}
        >
          <ServicePicker
            locale={locale}
            selected={selected}
            prices={prices}
            onAdd={addService}
          />
        </DialogForm>
        {addCustom}
      </div>
      <p className="text-sm text-sand-600">{t("dfy.assumptions", locale)}</p>
      {warnings.map((w) => (
        <p
          role="status"
          key={w}
          className="rounded-xl border border-sand-300 bg-callout-warn-bg p-3 text-sm text-callout-warn-ink"
        >
          {t(`dfy.${w}`, locale)}
        </p>
      ))}
      {q.lines.length === 0 ? (
        <Card>
          <p>{t("dfy.noServices", locale)}</p>
        </Card>
      ) : (
        CATEGORIES.filter((cat) => q.lines.some((l) => l.category === cat)).map(
          (cat) => (
            <Card key={cat}>
              <CardTitle>{t(`dfy.categories.${cat}`, locale)}</CardTitle>
              <ul className="mt-3 divide-y divide-sand-200">
                {r.lines
                  .filter((l) => l.category === cat)
                  .map((l) => (
                    <li key={l.id} className="py-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-[1_1_250px]">
                          <p className="font-semibold">{l.title}</p>
                          <p className="mt-1 text-sm text-sand-600">
                            {lineDetail(l, q, locale)}
                          </p>
                          <p className="mt-2 text-sm font-medium">
                            {rands(l.cents)} · {decimal(l.staffMinutes / 60)}{" "}
                            {t("dfy.hours", locale)} ·{" "}
                            {t(l.oneOff ? "dfy.oneOff" : "dfy.monthly", locale)}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1">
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
                            apply={(p) => apply(setLinePrice(q, l.id, p))}
                          />
                          <LineEditor
                            line={l}
                            locale={locale}
                            onChange={(changed) =>
                              apply({
                                ...q,
                                lines: q.lines.map((row) =>
                                  row.id === l.id ? changed : row,
                                ),
                              })
                            }
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={q.lines.length >= 160}
                            onClick={() =>
                              apply({
                                ...q,
                                lines: [
                                  ...q.lines,
                                  { ...l, id: crypto.randomUUID() },
                                ],
                              })
                            }
                          >
                            {t("dfy.duplicate", locale)}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              apply({
                                ...q,
                                lines: q.lines.filter((row) => row.id !== l.id),
                              })
                            }
                            aria-label={`${t("dfy.remove", locale)}: ${l.title}`}
                          >
                            {t("dfy.remove", locale)}
                          </Button>
                        </div>
                      </div>
                      {l.service !== "foreman" && l.service !== "custom" ? (
                        <Disclosure
                          summary={t("dfy.internal", locale)}
                          variant="inline"
                        >
                          <p className="text-sm text-sand-600">
                            {t(`dfy.services.${l.service}.scope`, locale)}
                          </p>
                        </Disclosure>
                      ) : null}
                    </li>
                  ))}
              </ul>
            </Card>
          ),
        )
      )}
      <Card>
        <CardTitle>{t("dfy.travelTitle", locale)}</CardTitle>
        <p className="my-3 text-sm">{t("dfy.travelPolicy", locale)}</p>
        <p className="mb-3 text-sm">
          {distanceLabel(q.monthlyKm)} = {rands(r.monthlyTravelCents)}
        </p>
        {commercial}
      </Card>
    </div>
  );
  const submit = (
    <>
      <form action={saveAction} onSubmit={saveCheck}>
        <RequestIdInput action="admin:dfy-quote" />
        <input type="hidden" name="document" value={JSON.stringify(q)} />
        <input type="hidden" name="previous_id" value={savedId ?? ""} />
        <SubmitButton className="w-full">{t("dfy.save", locale)}</SubmitButton>
      </form>
      <p className="mt-3 text-sm text-sand-600">{t("dfy.pdfHelp", locale)}</p>
      {savedId && !dirty ? (
        <DownloadLink
          href={`/api/admin/quotes/${savedId}/pdf`}
          labels={downloadLabels(locale)}
          className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-4" })}
        >
          {t("dfy.pdf", locale)}
        </DownloadLink>
      ) : null}
    </>
  );
  return (
    <PageContainer>
      <PageHeader
        title={t(inCall ? "dfy.call.title" : "dfy.title", locale)}
        lead={t("dfy.rateHelp", locale)}
        locale={locale}
        back={{ href: "/admin/quotes", label: t("dfy.back", locale) }}
      />
      {failed || message || saveState.error ? (
        <p
          role="alert"
          className="mb-4 rounded-xl bg-callout-danger-bg p-4 text-callout-danger-ink"
        >
          {message || t("dfy.saveError", locale)}
        </p>
      ) : null}
      {savedNotice && !dirty ? (
        <p
          role="status"
          className="mb-4 rounded-xl bg-brand-50 p-4 text-brand-800"
        >
          {t("dfy.savedNotice", locale)}
        </p>
      ) : null}
      {book ? (
        <ServicePrices
          revision={revision}
          notice={priceNotice}
          locale={locale}
          prices={prices}
          byQuestion={byQuestion}
          changeOrder={(questionsFirst) => {
            setByQuestion(questionsFirst);
            try {
              localStorage.setItem(
                key + ".order",
                questionsFirst ? "question" : "category",
              );
            } catch {
              setStorageError(true);
            }
          }}
          storageError={storageError}
          save={savePrices}
          back={() => {
            setBook(false);
            window.scrollTo(0, 0);
          }}
        />
      ) : inCall ? (
        <CallGuide
          addCustom={addCustom}
          customActions={(row) => (
            <>
              <LineEditor
                locale={locale}
                line={row}
                onChange={(line) =>
                  apply({
                    ...q,
                    lines: q.lines.map((l) => (l.id === line.id ? line : l)),
                  })
                }
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  apply({ ...q, lines: q.lines.filter((l) => l.id !== row.id) })
                }
              >
                {t("dfy.remove", locale)}
              </Button>
            </>
          )}
          prices={prices}
          openBook={openBook}
          promotions={promotions}
          q={q}
          r={r}
          locale={locale}
          step={step}
          onStep={setStep}
          onChange={(next) => {
            setQ(next);
            setMessage("");
          }}
          advanced={switchMode}
          actions={submit}
          editor={
            <>
              {editCustomer}
              {commercial}
            </>
          }
          preview={<QuotePreview q={q} r={r} locale={locale} />}
          benefits={<Benefits locale={locale} />}
          warnings={warnings}
          portable={portable?.(q)}
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {q.call && (
              <Button onClick={switchMode}>{t("dfy.call.back", locale)}</Button>
            )}
            {openBook}
            {promotions}
            {portable?.(q)}
          </div>
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="contents xl:block xl:min-w-0 xl:space-y-5">
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle>{q.customer || t("dfy.new", locale)}</CardTitle>
                    <p className="mt-2 text-sm text-sand-600">
                      {r.assets} {t("dfy.assetCount", locale)} ·{" "}
                      {q.lines.length} {t("dfy.rows", locale)}
                    </p>
                  </div>
                  <span className="text-xs text-sand-600">
                    {t(
                      dirty || !savedId ? "dfy.unsaved" : "dfy.savedState",
                      locale,
                    )}
                  </span>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {editCustomer}
                  {editFleet}
                  {commercial}
                </div>
                <Disclosure
                  className="mt-4"
                  defaultOpen={!q.call && !savedId}
                  summary={t("dfy.choosePreset", locale)}
                >
                  <p className="mb-3 text-sm text-sand-600">
                    {t("dfy.presetHelp", locale)}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(["small", "lodge", "fleetPreset", "blank"] as const).map(
                      (p) => (
                        <Button
                          key={p}
                          variant="secondary"
                          onClick={() => preset(p)}
                        >
                          {t(`dfy.${p}`, locale)}
                        </Button>
                      ),
                    )}
                  </div>
                </Disclosure>
              </Card>
              <div className="min-w-0 order-last xl:order-none">
                <Tabs
                  tabs={[
                    {
                      key: "services",
                      label: t("dfy.servicesTitle", locale),
                      content: serviceContent,
                    },
                    {
                      key: "preview",
                      label: t("dfy.preview", locale),
                      content: <QuotePreview q={q} r={r} locale={locale} />,
                    },
                    {
                      key: "benefits",
                      label: t("dfy.benefits", locale),
                      content: <Benefits locale={locale} />,
                    },
                  ]}
                />
              </div>
            </div>
            <aside className="min-w-0 space-y-4 xl:sticky xl:top-20">
              <Summary q={q} r={r} locale={locale} />
              <Card>
                {submit}
                <Link
                  href="/admin/quotes"
                  className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-3" })}
                >
                  {t("dfy.saved", locale)}
                </Link>
              </Card>
              <p className="text-xs text-sand-600">
                {t("dfy.basisNote", locale)}
              </p>
            </aside>
          </div>
        </>
      )}
    </PageContainer>
  );
}
