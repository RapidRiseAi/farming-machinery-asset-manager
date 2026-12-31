import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { readAll } from "@/lib/supabase/read-all";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { num, shortDate, todayLocal } from "@/lib/format";
import { aiResult } from "@/lib/ai-usage/results";
import { mustAll } from "@/lib/supabase/must";
import { priceLine } from "@/lib/ai-usage/price-words";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { Fact, FactList } from "@/components/ui/facts";
import { LinkRow, ListHeading } from "@/components/ui/link-row";
import { ShowMore } from "@/components/ui/show-more";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Flash } from "@/components/ui/flash";
import { SubmitButton } from "@/components/ui/submit-button";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Select } from "@/components/ui/select";
import { acceptHeldPrice, resolveAiHealthEvent, setAiInvoicing, setAiMargin, setManualFxRate, setWhatsappBilling } from "./actions";
import { amountBox } from "@/lib/typed-number";
import { healthLine } from "@/lib/ai-usage/health-words";
import { keepWords } from "@/components/ui/keep-words";

export const dynamic = "force-dynamic";

/**
 * Rapid Rise's view of AI and voice (docs/AI_USAGE.md): what the providers charged this
 * month against what farms were billed, by farm; the margin and exchange rate behind every
 * bill; the prices in force; and anything the nightly job flagged: a provider failing,
 * Gateway credit low, or a price or rate it would not take without a person. Platform
 * admins only; the tables' row security says the same.
 */

type FarmRow = { farm_id: string; name: string; cost_usd: number; billed_cents: number; calls: number; failed: number; is_test?: boolean };
type MonthSummary = { platform_cost_usd: number; billed_cents: number; farms: FarmRow[] };
type HealthRow = { id: string; kind: string; subject: string; detail: Record<string, unknown>; created_at: string };
type PriceRow = { model: string; unit: string; usd_per_unit: number; source: string; effective_from: string };

export default async function AdminAiPage({ searchParams }: { searchParams: Promise<{ ai?: string }> }) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const result = aiResult(sp.ai);
  const supabase = await createClient();
  const month = `${todayLocal().slice(0, 7)}-01`;

  // The month is summed in the database (ai_admin_month), so it is whole however many
  // rows it has; this page never pulls ledger rows itself.
  const [settingsRes, fxRes, summaryRes, healthRes, pricesRes] = await Promise.all([
    // The platform's own AI pricing is not readable by signed-in users (20261013130000):
    // read with the service client, behind this page's rr_admin check above.
    createServiceClient().from("billing_settings").select("ai_margin_bps, ai_default_limit_cents, ai_trial_limit_cents, ai_billing_starts_on, ai_min_invoice_cents, whatsapp_billing_starts_on, supplier_tax_treatment").eq("singleton", true).maybeSingle(),
    supabase.from("fx_rates").select("day, usd_zar, source").order("day", { ascending: false }).limit(1).maybeSingle(),
    supabase.rpc("ai_admin_month", { p_month: month }),
    readAll(() => supabase.from("ai_health_events").select("id, kind, subject, detail, created_at").is("resolved_at", null).order("created_at", { ascending: false })),
    supabase.from("ai_prices").select("model, unit, usd_per_unit, source, effective_from").order("effective_from", { ascending: false }).limit(500),
  ]);
  // A read that failed showed a margin of 30% and "Not billed yet" as if they were set.
  mustAll([settingsRes, fxRes, healthRes, pricesRes], "admin-ai:reads");
  const marginBps = Number(settingsRes.data?.ai_margin_bps ?? 3000);
  const billingStarts = (settingsRes.data?.ai_billing_starts_on as string | null | undefined) ?? null;
  const minInvoiceCents = Number(settingsRes.data?.ai_min_invoice_cents ?? 5000);
  const whatsappStarts = (settingsRes.data?.whatsapp_billing_starts_on as string | null | undefined) ?? null;
  const supplierTax = String(settingsRes.data?.supplier_tax_treatment ?? "unconfirmed");
  const fx = fxRes.data ? Number(fxRes.data.usd_zar) : null;
  const summary = (summaryRes.data ?? { platform_cost_usd: 0, billed_cents: 0, farms: [] }) as MonthSummary;
  const farms = summary.farms ?? [];
  const health = (healthRes.data ?? []) as HealthRow[];

  // Latest price per model and unit.
  const prices = new Map<string, PriceRow>();
  for (const row of (pricesRes.data ?? []) as PriceRow[]) {
    const key = `${row.model} ${row.unit}`;
    if (!prices.has(key)) prices.set(key, row);
  }

  // Provider cost to the platform (ours and Rapid Rise support) against billed (platform only).
  const costUsd = Number(summary.platform_cost_usd);
  const billed = Number(summary.billed_cents);
  const costCents = fx ? costUsd * fx * 100 : null;

  const chat = [...prices.values()].filter((p) => !p.model.startsWith("whatsapp/"));
  const models = [...new Set(chat.map((p) => p.model))].map((model) => ({ model, rows: chat.filter((p) => p.model === model) }));
  const fromWords = (source: string) => t(`aiUsage.admin.from.${source}`, locale);
  // Asked for by a person before anything else on the page.
  const attention = health.length > 0 ? (
    <Card>
      <CardHeader><CardTitle>{t("aiUsage.admin.healthTitle", locale)}</CardTitle></CardHeader>
      <ul className="divide-y divide-edge-soft">
        {health.map((event) => (
          <li key={event.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-64">
              <p className="font-semibold text-ink">{t(`aiUsage.admin.kind.${event.kind}`, locale)}</p>
              <p className="mt-0.5 break-words text-sm text-ink">{healthLine(event.kind, event.detail, locale)}</p>
              <p className="mt-0.5 break-words text-xs text-ink-muted">{keepWords([event.subject, shortDate(event.created_at, locale)].filter(Boolean).join(" · "))}</p>
            </div>
            <div className="flex gap-2">
              {event.kind === "price_pending" ? (
                <form action={acceptHeldPrice}>
                  <input type="hidden" name="id" value={event.id} />
                  <SubmitButton size="sm">{t("aiUsage.admin.acceptPrice", locale)}</SubmitButton>
                </form>
              ) : null}
              <form action={resolveAiHealthEvent}>
                <input type="hidden" name="id" value={event.id} />
                <SubmitButton size="sm" variant="secondary">{t("aiUsage.admin.resolve", locale)}</SubmitButton>
              </form>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  ) : null;

  return (
    <PageContainer size="wide">
      <PageHeader title={t("aiUsage.admin.title", locale)} lead={t("aiUsage.admin.lead", locale)} locale={locale} />
      {result ? <Flash tone={result.tone} message={t(`aiUsage.result.${result.code}`, locale)} clearParams={["ai"]} /> : null}

      {attention}

      <section className="flex flex-col gap-3">
        <ListHeading>{t("aiUsage.admin.thisMonth", locale)}</ListHeading>
        <StatGrid columns={3}>
          <Stat
            size="md" label={t("aiUsage.admin.providerCost", locale)} value={costCents === null ? `$${num(costUsd, 2)}` : rands(Math.round(costCents))}
            delta={costCents === null ? undefined : `$${num(costUsd, 2)}`}
          />
          <Stat size="md" label={t("aiUsage.admin.billed", locale)} value={rands(Math.round(billed))} />
          <Stat size="md" label={t("aiUsage.admin.margin", locale)} value={costCents === null ? "-" : rands(Math.round(billed - costCents))} />
        </StatGrid>
        <p className="text-xs leading-5 text-ink-muted">{t("aiUsage.admin.costNote", locale)}</p>
      </section>

      <Card>
        <CardHeader><CardTitle>{t("aiUsage.admin.farmsTitle", locale)}</CardTitle></CardHeader>
        {summaryRes.error ? (
          <p className="text-sm text-ink-muted">{t("aiUsage.unavailable", locale)}</p>
        ) : farms.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("aiUsage.admin.noUse", locale)}</p>
        ) : (
          <ShowMore
            more={farms.length > 5} label={t("aiUsage.admin.showAllFarms", locale).replace("{n}", num(farms.length))}
            region={t("aiUsage.admin.farmsTitle", locale)} className="-mx-4 divide-y divide-edge-soft border-t border-edge-soft sm:-mx-5"
          >
            {farms.map((farm) => (
              <LinkRow
                key={farm.farm_id}
                href={`/admin/farms/${farm.farm_id}`}
                title={farm.name ?? farm.farm_id.slice(0, 8)}
                sub={Number(farm.failed) > 0
                  ? t("aiUsage.admin.callsLine", locale).replace("{n}", num(Number(farm.calls), 0)).replace("{failed}", num(Number(farm.failed), 0))
                  : t("aiUsage.admin.callsAll", locale).replace("{n}", num(Number(farm.calls), 0))}
                meta={t("aiUsage.admin.costsUs", locale).replace("{amount}", fx ? rands(Math.round(Number(farm.cost_usd) * fx * 100)) : `$${num(Number(farm.cost_usd), 2)}`)}
                figure={rands(Math.round(Number(farm.billed_cents)))}
                figureNote={t("aiUsage.admin.billedWord", locale)}
                badges={farm.is_test ? <Badge>{t("aiUsage.admin.testFarm", locale)}</Badge> : null}
              />
            ))}
          </ShowMore>
        )}
      </Card>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t("aiUsage.admin.settingsTitle", locale)}</CardTitle></CardHeader>
          <FactList>
            <Fact label={t("aiUsage.admin.marginSetting", locale)} value={`${num(marginBps / 100, 0)}%`} />
            <Fact
              label={t("aiUsage.admin.fxSetting", locale)} value={fx === null ? t("customFields.noValue", locale) : `R${num(fx, 2)}`} muted={fx === null}
              hint={fxRes.data ? `${shortDate(String(fxRes.data.day), locale)}, ${fromWords(String(fxRes.data.source))}` : undefined}
            />
          </FactList>
          <div className="mt-4 flex flex-wrap gap-2">
            <DialogForm trigger={t("aiUsage.admin.changeMargin", locale)} title={t("aiUsage.admin.marginSetting", locale)}
            description={t("aiUsage.admin.marginHelp", locale)} closeLabel={t("ui.close", locale)} triggerVariant="secondary" triggerSize="sm">
            <form action={setAiMargin}>
              <DialogFields>
                <Field label={t("aiUsage.admin.marginField", locale)} htmlFor="ai-margin" required>
                  <Input id="ai-margin" name="percent" inputMode="decimal" required defaultValue={marginBps / 100} />
                </Field>
              </DialogFields>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <SubmitButton>{t("common.save", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
            <DialogForm trigger={t("aiUsage.admin.setFx", locale)} title={t("aiUsage.admin.fxSetting", locale)}
            description={t("aiUsage.admin.fxHelp", locale)} closeLabel={t("ui.close", locale)} triggerVariant="secondary" triggerSize="sm">
            <form action={setManualFxRate}>
              <DialogFields>
                <Field label={t("aiUsage.admin.fxField", locale)} htmlFor="ai-fx" required>
                  <Input id="ai-fx" name="rate" inputMode="decimal" step="0.0001" required defaultValue={fx === null ? "" : String(fx)} />
                </Field>
              </DialogFields>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <SubmitButton>{t("common.save", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
          </div>
        </Card>

        <Card>
          <CardHeader><CardTitle>{t("aiUsage.admin.invoicingTitle", locale)}</CardTitle></CardHeader>
          <FactList>
            <Fact label={t("aiUsage.admin.invoicingStarts", locale)} value={billingStarts ? shortDate(billingStarts, locale) : t("aiUsage.admin.invoicingOff", locale)} muted={!billingStarts} />
            <Fact label={t("aiUsage.admin.invoicingMinimum", locale)} value={rands(minInvoiceCents)} />
          </FactList>
          <div className="mt-4 flex flex-wrap gap-2">
            <DialogForm trigger={t("aiUsage.admin.changeInvoicing", locale)} title={t("aiUsage.admin.invoicingTitle", locale)}
            description={t("aiUsage.admin.invoicingHelp", locale)} closeLabel={t("ui.close", locale)} triggerVariant="secondary" triggerSize="sm">
            <form action={setAiInvoicing}>
              <DialogFields>
                <Field label={t("aiUsage.admin.invoicingStartsField", locale)} htmlFor="ai-invoicing-starts">
                  <Input id="ai-invoicing-starts" name="starts" type="date" defaultValue={billingStarts ?? ""} />
                </Field>
                <Field label={t("aiUsage.admin.invoicingMinimumField", locale)} htmlFor="ai-invoicing-minimum" required>
                  <Input id="ai-invoicing-minimum" name="minimum" inputMode="decimal" required defaultValue={amountBox(minInvoiceCents)} />
                </Field>
              </DialogFields>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <SubmitButton>{t("common.save", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>{t("aiUsage.admin.whatsappTitle", locale)}</CardTitle></CardHeader>
        <FactList>
          <Fact label={t("aiUsage.admin.whatsappStarts", locale)} value={whatsappStarts ? shortDate(whatsappStarts, locale) : t("aiUsage.admin.invoicingOff", locale)} muted={!whatsappStarts} />
          <Fact label={t("aiUsage.admin.supplierTax", locale)} value={t(`aiUsage.admin.supplierTax_${supplierTax}`, locale)} />
          {(["utility", "service", "marketing", "authentication"] as const).map((category) => {
            const price = prices.get(`whatsapp/${category} message`);
            return (
              <Fact
                key={category} label={t(`aiUsage.admin.whatsappRate_${category}`, locale)} muted={!price}
                value={price ? `$${num(Number(price.usd_per_unit), 4)}` : t("customFields.noValue", locale)}
              />
            );
          })}
        </FactList>
        <p className="mt-3 text-xs leading-5 text-ink-muted">{t("aiUsage.admin.whatsappNote", locale)}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <DialogForm trigger={t("aiUsage.admin.whatsappChange", locale)} title={t("aiUsage.admin.whatsappTitle", locale)}
            description={t("aiUsage.admin.whatsappHelp", locale)} closeLabel={t("ui.close", locale)} triggerVariant="secondary" triggerSize="sm">
            <form action={setWhatsappBilling}>
              <DialogFields>
                <Field label={t("aiUsage.admin.whatsappStartsField", locale)} htmlFor="wa-starts">
                  <Input id="wa-starts" name="starts" type="date" defaultValue={whatsappStarts ?? ""} />
                </Field>
                {(["utility", "service", "marketing", "authentication"] as const).map((category) => (
                  <Field key={category} label={t(`aiUsage.admin.whatsappRate_${category}`, locale)} htmlFor={`wa-rate-${category}`}>
                    <Input id={`wa-rate-${category}`} name={`rate_${category}`} inputMode="decimal" step="0.000001" />
                  </Field>
                ))}
                <Field label={t("aiUsage.admin.supplierTax", locale)} htmlFor="wa-tax">
                  <Select id="wa-tax" name="tax" defaultValue={supplierTax}>
                    {(["unconfirmed", "no_vat_charged", "vat_charged_claimable", "vat_charged_not_claimable"] as const).map((v) => (
                      <option key={v} value={v}>{t(`aiUsage.admin.supplierTax_${v}`, locale)}</option>
                    ))}
                  </Select>
                </Field>
              </DialogFields>
              <DialogActions cancelLabel={t("common.cancel", locale)}>
                <SubmitButton>{t("common.save", locale)}</SubmitButton>
              </DialogActions>
            </form>
          </DialogForm>
        </div>
      </Card>

      <Disclosure summary={t("aiUsage.admin.pricesTitle", locale)} variant="card">
        <ul className="divide-y divide-edge-soft">
          {models.map(({ model, rows }) => (
            <li key={model} className="py-3 first:pt-0 last:pb-0">
              <p className="break-words font-semibold text-ink">{model}</p>
              {rows.map((p) => <p key={p.unit} className="mt-0.5 text-sm text-ink">{priceLine(p.unit, Number(p.usd_per_unit), locale)}</p>)}
              <p className="mt-0.5 text-xs text-ink-muted">{`${fromWords(rows[0]!.source)}, ${shortDate(rows[0]!.effective_from, locale)}`}</p>
            </li>
          ))}
        </ul>
      </Disclosure>
    </PageContainer>
  );
}
