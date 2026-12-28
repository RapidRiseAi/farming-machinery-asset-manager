import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { errorMessage } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { enumLabel, shortDate, dateTime } from "@/lib/format";
import { PLANS, BILLING_PERIODS } from "@/lib/entitlements";
import {
  billingProvider,
  billingConfigured,
  chargingEnabled,
  paystackKeyMode,
} from "@/lib/billing/config";

import {
  ATTEMPT_COLUMNS,
  ATTEMPT_LOOK,
  FARM_BILLING_COLUMNS,
  INVOICE_COLUMNS,
  INVOICE_LOOK,
  PAYMENT_COLUMNS,
  PRICE_COLUMNS,
  SETTINGS_COLUMNS,
  SUBSCRIPTION_COLUMNS,
  SUBSCRIPTION_LOOK,
  adminBillingRows,
  farmsWithoutSubscription,
  adminTotals,
  anyActivePrice,
  billingLook,
  offersKeepOpen,
  payableInvoice,
  reconcileQueue,
  retryOffer,
  savedNotice,
  type AttemptRow,
  type BillingSettingsRow,
  type FarmBillingRow,
  type InvoiceRow,
  type PaymentRow,
  type PriceRow,
  type SubscriptionRow,
} from "@/lib/billing/view";

/** One row of `public.cron_health()`, a scheduled route and how it has been behaving. */
type CronHealthRow = {
  route: string;
  last_started_at: string | null;
  last_finished_at: string | null;
  last_ok: boolean | null;
  hours_since: number | string | null;
  runs_7d: number;
  failures_7d: number;
  unfinished_7d: number;
};

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Thead, Tbody, Tr, Th, Td } from "@/components/ui/table";
import { StatusBadge, Badge } from "@/components/ui/badge";
import { Stat } from "@/components/ui/stat";
import { Flash } from "@/components/ui/flash";
import { SavedMessage } from "@/components/billing/saved-message";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { GetStarted } from "@/components/ui/empty-state";
import { SubmitButton } from "@/components/ui/submit-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { Fact, FactList } from "@/components/ui/facts";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button";
import { AdminIcon, CheckIcon, LockIcon, SearchIcon, WarningIcon } from "@/components/ui/icons";

// Written by Agent 2. Imported, never re-declared.
import {
  adminReconcileAttempt,
  adminRetryCharge,
  adminExtendAccess,
  adminRecordPayment,
  adminRaiseServiceInvoice,
  adminReversePayment,
  adminSetDiscount,
  adminSetPlan,
  adminStartSubscription,
  adminSetEftDetails,
} from "./actions";
import { TextareaField } from "@/components/ui/field";
import { UploadField } from "@/components/upload/upload-field";
import { RequestIdInput } from "@/components/ui/request-id-input";

export const dynamic = "force-dynamic";

/**
 * Rapid Rise's own view of who is paying, and of whether anything CAN be charged.
 *
 * == WHY THE KILL SWITCH IS THE FIRST CARD ====================================
 * Charging is guarded by two independent env values, `BILLING_PROVIDER=paystack` wires
 * the adapter, `BILLING_CHARGING_ENABLED=true` additionally permits a charge, and both
 * default OFF. An administrator pressing "try this payment again" is about to move real
 * money out of a farmer's account, so the state of both switches is stated in words at
 * the top of the screen rather than being something you infer from a button failing.
 *
 * They are read SERVER-SIDE, through `lib/billing/config.ts`, which reads
 * `process.env` lazily inside each call. Nothing about the key itself is rendered: the
 * most this page says is whether the configured key has a test or a live shape, which is
 * the one fact that changes what a demonstration costs.
 *
 * == WHAT IS DELIBERATELY NOT READABLE HERE ===================================
 * A Paystack authorization code, an authorization email, a hosted-checkout URL, an
 * access code, and every raw webhook payload. The first two are withheld by a COLUMN
 * grant in the database, so this page could not render them if it tried; the rest are
 * simply never selected (`ATTEMPT_COLUMNS` in `view.ts`), and `billing_webhook_events` is
 * service-role only, with no policy and no grant for `authenticated` at all. A billing
 * console is exactly the screen that ends up in a support screenshot.
 *
 * == TWO PLANS, SHOWN AS TWO ==================================================
 * `billing_subscriptions.plan` is what the farm BOUGHT; `farms.plan` is what the
 * entitlement gates actually honour. They part company only while a farm is downgraded
 * for non-payment. Collapsing them into one column would lose the record of what the
 * customer is owed on recovery, so the list shows both and names the difference.
 *
 * == THE DETAIL PANEL IS A QUERY PARAM, NOT A ROUTE ===========================
 * `?farm=<id>` selects a subscription and the panel renders beneath the list. One screen,
 * no nested layout, and the back link is an ordinary anchor rather than history state.
 */
export default async function AdminBillingPage({
  searchParams,
}: {
  searchParams: Promise<{ farm?: string; error?: string; saved?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  // Where a manual payment's proof is uploaded before the form is sent (the upload pipeline).
  const proofSlot = crypto.randomUUID();
  const sp = await searchParams;
  const selectedFarmId = sp.farm && /^[0-9a-f-]{36}$/i.test(sp.farm) ? sp.farm : null;
  const savedHere = savedNotice(sp.saved);

  const supabase = await createClient();
  const listResults = await Promise.all([
    supabase.from("billing_settings").select(SETTINGS_COLUMNS).eq("singleton", true).maybeSingle(),
    supabase
      .from("billing_price_versions")
      .select(PRICE_COLUMNS)
      .order("version_label", { ascending: true }),
    supabase
      .from("billing_subscriptions")
      .select(SUBSCRIPTION_COLUMNS)
      .is("deleted_at", null)
      .order("created_at", { ascending: false }),
    supabase.from("farms").select(`${FARM_BILLING_COLUMNS}, is_test, suspended_for`).order("name", { ascending: true }),
  ]);
  // A failed read here showed "no subscriptions" and "no price list", and offered to start
  // a subscription for a farm that already pays.
  mustAll(listResults, "admin-billing:list");
  // The EFT details customers see on /activate (20261105100000). Read on its own so a
  // database without the column yet still renders the console.
  const eftInstructions = ((await supabase.from("billing_settings").select("eft_instructions")
    .eq("singleton", true).maybeSingle()).data?.eft_instructions as string | null | undefined) ?? null;
  const [{ data: settingsData }, { data: priceData }, { data: subData }, { data: farmData }] = listResults;
  // Larger customers asking for a quote at sign-up (decision 39, 20261115130000). Read through
  // Rapid Rise's own session (the table's policy is Rapid Rise only); a failed read leaves the
  // list out rather than the console.
  const quoteRequests = (soft(
    await supabase
      .from("capacity_quote_requests")
      .select("id, name, email, business_name, plan, billing_period, full_spaces, equipment, message, created_at")
      .eq("status", "new")
      .order("created_at", { ascending: false })
      .limit(20),
    "admin-billing:quote-requests",
  ) ?? []) as {
    id: string; name: string; email: string; business_name: string; plan: string; billing_period: string;
    full_spaces: number; equipment: number; message: string | null; created_at: string;
  }[];

  // Has the schedule actually been firing? The nightly pass can be inferred from the
  // notifications it writes; the billing pass writes NOTHING when nothing is due, so
  // until the ledger existed a cron that had fired every night and one that had never
  // fired produced identical evidence (20260912120000). SECURITY INVOKER the whole way
  // down, so a non-admin gets an empty list from RLS rather than from a check here.
  // must, not soft: a failed read rendered as "nothing has run yet", which is the very
  // doubt this card exists to settle.
  const cronData = must(await supabase.rpc("cron_health"), "admin-billing:cron-health");
  const cron = (cronData as CronHealthRow[] | null) ?? [];

  const settings = (settingsData as BillingSettingsRow | null) ?? null;
  const prices = (priceData as PriceRow[] | null) ?? [];
  const subs = (subData as SubscriptionRow[] | null) ?? [];
  const farms = (farmData as FarmBillingRow[] | null) ?? [];

  const rows = adminBillingRows(subs, farms);
  const unbilled = farmsWithoutSubscription(subs, farms);
  const totals = adminTotals(rows);
  const priced = anyActivePrice(prices);

  const selected = selectedFarmId ? rows.find((r) => r.sub.farm_id === selectedFarmId) ?? null : null;

  // Only fetch the detail when a farm is actually open, three more queries on every
  // list render would be paid by an administrator who has not asked for them yet.
  let invoices: InvoiceRow[] = [];
  let attempts: AttemptRow[] = [];
  let payments: PaymentRow[] = [];
  let catalogue: { code: string; name_en: string; name_af: string; unit_en: string; unit_af: string; unit_price_incl_cents: number | null }[] = [];
  if (selected) {
    const detailResults = await Promise.all([
      supabase
        .from("billing_invoices")
        .select(INVOICE_COLUMNS)
        .eq("farm_id", selected.sub.farm_id)
        .is("deleted_at", null)
        .order("period_start", { ascending: false })
        .limit(12),
      supabase
        .from("billing_payment_attempts")
        .select(ATTEMPT_COLUMNS)
        .eq("farm_id", selected.sub.farm_id)
        .order("requested_at", { ascending: false })
        .limit(12),
      supabase
        .from("billing_payments")
        .select(PAYMENT_COLUMNS)
        .eq("farm_id", selected.sub.farm_id)
        .is("deleted_at", null)
        .order("paid_at", { ascending: false })
        .limit(12),
    ]);
    // The retry offer is computed from these: a failed attempts read hid an unresolved
    // charge and offered to take the money again.
    mustAll(detailResults, "admin-billing:detail");
    const [{ data: i }, { data: a }, { data: p }] = detailResults;
    invoices = (i as InvoiceRow[] | null) ?? [];
    attempts = (a as AttemptRow[] | null) ?? [];
    payments = (p as PaymentRow[] | null) ?? [];
    // The once-off services Rapid Rise invoices (20261029110000). Prices may be empty
    // (pending): they are typed on the invoice.
    catalogue = (must(
      await supabase
        .from("billing_service_catalogue")
        .select("code, name_en, name_af, unit_en, unit_af, unit_price_incl_cents")
        .eq("active", true)
        // Priced per case only: the optional services with agreed rules are offered as orders
        // the owner accepts first (20261120100000), and QR kits are not offered until ready.
        .eq("pricing", "quoted")
        .order("sort")
        .limit(20),
      "admin-billing:catalogue",
    ) ?? []) as typeof catalogue;
  }

  const payable = payableInvoice(invoices);
  const offer = retryOffer(payable, attempts);
  const needsReconcile = reconcileQueue(attempts);

  const provider = billingProvider();
  const configured = billingConfigured();
  const charging = chargingEnabled();
  const keyMode = paystackKeyMode();
  const farmName = selected?.farm?.name ?? "-";

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminBilling.title", locale)}
        lead={t("adminBilling.lead", locale)}
        infoKey="adminBilling"
        locale={locale}
      />
      <Link href="/admin/billing/test" className={buttonVariants({ variant: "secondary", size: "sm", className: "mb-4" })}>
        {t("adminBilling.testTitle", locale)}
      </Link>

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      {/* One resolver, shared with the owner's screen. Six of this page's outcomes -
          a charge taken, an attempt verified and closed, a subscription started, used
          to fall through to "Saved changes", which is the least useful sentence available
          about money that has just moved. Presented the same way too: a confirmation
          clears itself, and anything still being checked stays. */}
      <SavedMessage notice={savedHere} locale={locale} />

      {/* == Quote requests above the online line ============================= */}
      {quoteRequests.length > 0 ? (
        <Card id="quote-requests">
          <CardHeader>
            <CardTitle>{t("adminBilling.quoteRequestsTitle", locale)}</CardTitle>
          </CardHeader>
          <p className="text-sm text-sand-700">{t("adminBilling.quoteRequestsLead", locale)}</p>
          <ul className="mt-3 flex flex-col divide-y divide-sand-200">
            {quoteRequests.map((q) => (
              <li key={q.id} className="py-3 text-sm first:pt-0 last:pb-0">
                <p className="font-semibold text-sand-900">{q.business_name}</p>
                <p className="text-sand-700">
                  {t("adminBilling.quoteRequestLine", locale)
                    .replace("{full}", String(q.full_spaces))
                    .replace("{equipment}", String(q.equipment))
                    .replace("{plan}", t(`plan.${q.plan}`, locale))
                    .replace("{period}", t(`billingPeriod.${q.billing_period}`, locale))}
                </p>
                <p className="text-sand-700">
                  {q.name} · <a className="font-medium text-brand-ink underline" href={`mailto:${q.email}`}>{q.email}</a> ·{" "}
                  {shortDate(q.created_at.slice(0, 10), locale)}
                </p>
                {q.message ? <p className="mt-1 text-sand-600">{q.message}</p> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {/* == Is the schedule still running? ==================================== */}
      <Card>
        <CardHeader>
          <CardTitle>{t("adminBilling.cronTitle", locale)}</CardTitle>
        </CardHeader>
        <p className="text-sm text-sand-700">{t("adminBilling.cronLead", locale)}</p>

        {cron.length === 0 ? (
          // Not an error state and not an empty table: before this ledger existed there
          // was nothing to read, and a brand-new deployment has not had a 03:00 yet.
          <p className="mt-3 rounded-lg bg-sand-50 px-3 py-2.5 text-sm text-sand-700">
            {t("adminBilling.cronNone", locale)}
          </p>
        ) : (
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("adminBilling.cronColRoute", locale)}</Th>
                <Th>{t("adminBilling.cronColLast", locale)}</Th>
                <Th className="text-right">{t("adminBilling.cronColRuns", locale)}</Th>
                <Th>{t("adminBilling.cronColState", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {cron.map((c) => {
                const hours = Number(c.hours_since ?? 0);
                // A daily job that last started more than 36 hours ago has missed one.
                // Not 24: Vercel fires a daily cron within its hour, so a run at 03:05
                // followed by one at 03:55 is 50 minutes of ordinary drift, and a
                // threshold that cried wolf on that would be switched off inside a week.
                const late = hours > 36;
                const hung = c.last_finished_at === null && hours > 1;
                return (
                  <Tr key={c.route}>
                    <Td label={t("adminBilling.cronColRoute", locale)} className="font-medium text-sand-900">{c.route}</Td>
                    <Td label={t("adminBilling.cronColLast", locale)} className="whitespace-nowrap text-sand-700">
                      {c.last_started_at ? dateTime(c.last_started_at, locale) : "-"}
                      <span className="block text-xs text-sand-500">
                        {t("adminBilling.cronHoursAgo", locale).replace(
                          "{hours}",
                          String(Math.round(hours)),
                        )}
                      </span>
                    </Td>
                    <Td label={t("adminBilling.cronColRuns", locale)} className="text-right tabular-nums">
                      {c.runs_7d}
                      {c.failures_7d > 0 ? (
                        <span className="block text-xs text-status-bad">
                          {t("adminBilling.cronFailures", locale).replace(
                            "{n}",
                            String(c.failures_7d),
                          )}
                        </span>
                      ) : null}
                    </Td>
                    <Td label={t("adminBilling.cronColState", locale)}>
                      {/* Three different sentences, because they need three different
                          responses: a job that has stopped, a job that hangs, and a job
                          whose last pass reported an error. */}
                      {hung ? (
                        <StatusBadge
                          label={t("adminBilling.cronHung", locale)}
                          tone="warning"
                          shape="triangle"
                        />
                      ) : late ? (
                        <StatusBadge
                          label={t("adminBilling.cronLate", locale)}
                          tone="danger"
                          shape="square"
                        />
                      ) : c.last_ok === false ? (
                        <StatusBadge
                          label={t("adminBilling.cronFailed", locale)}
                          tone="danger"
                          shape="square"
                        />
                      ) : (
                        <StatusBadge
                          label={t("adminBilling.cronOk", locale)}
                          tone="ok"
                          shape="check"
                        />
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        )}
      </Card>

      {/* == The safety switch, in words ======================================= */}
      <Card>
        <CardHeader>
          <CardTitle>{t("adminBilling.switchTitle", locale)}</CardTitle>
        </CardHeader>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <dt className="text-sand-600">{t("adminBilling.switchProvider", locale)}</dt>
          <dd className="font-medium text-sand-900 sm:text-right">
            {provider === "paystack"
              ? configured
                ? t("adminBilling.switchProviderPaystack", locale)
                : t("adminBilling.switchProviderConfigured", locale)
              : t("adminBilling.switchProviderNone", locale)}
          </dd>

          <dt className="text-sand-600">{t("adminBilling.switchCharging", locale)}</dt>
          <dd className="sm:text-right">
            <StatusBadge
              label={
                charging
                  ? t("adminBilling.switchChargingOn", locale)
                  : t("adminBilling.switchChargingOff", locale)
              }
              tone={charging ? "warning" : "neutral"}
              shape={charging ? "triangle" : "dash"}
              size="md"
            />
          </dd>

          <dt className="text-sand-600">{t("adminBilling.switchKey", locale)}</dt>
          <dd className="font-medium text-sand-900 sm:text-right">
            {keyMode === "live"
              ? t("adminBilling.switchKeyLive", locale)
              : keyMode === "test"
                ? t("adminBilling.switchKeyTest", locale)
                : keyMode === "unknown"
                  ? t("adminBilling.switchKeyUnknown", locale)
                  : t("adminBilling.switchKeyNone", locale)}
          </dd>
        </dl>
        <p className="mt-3 text-sm text-sand-600">{t("adminBilling.switchNote", locale)}</p>
      </Card>

      {/* == What happens when a card fails, in words =========================== */}
      {/*
        Every value here was already being fetched and rendered nowhere. The policy that
        decides when a paying customer loses access was invisible to the only person who
        can change it, which is how `prorate_annual_additions` and the card-expiry
        columns came to be stored and read by nothing.

        Read-only on purpose: a text field beside these invites an edit nobody reviewed.
        They are changed in SQL, and the audit trigger records who did it.
      */}
      {settings ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("adminBilling.dunningTitle", locale)}</CardTitle>
          </CardHeader>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <dt className="text-sand-600">{t("adminBilling.dunningRetries", locale)}</dt>
            <dd className="font-medium text-sand-900 sm:text-right">
              {settings.retry_offsets_days?.length
                ? t("adminBilling.dunningRetriesValue", locale)
                    .replace("{count}", String(settings.retry_offsets_days.length))
                    .replace("{days}", settings.retry_offsets_days.join(", "))
                : t("adminBilling.dunningRetriesNone", locale)}
            </dd>

            <dt className="text-sand-600">{t("adminBilling.dunningGrace", locale)}</dt>
            <dd className="font-medium text-sand-900 sm:text-right">
              {t("adminBilling.dunningGraceValue", locale).replace(
                "{days}",
                String(settings.grace_days),
              )}
            </dd>

            <dt className="text-sand-600">{t("adminBilling.dunningGraceRetry", locale)}</dt>
            <dd className="font-medium text-sand-900 sm:text-right">
              {settings.grace_retry_days > 0
                ? t("adminBilling.dunningGraceRetryValue", locale).replace(
                    "{days}",
                    String(settings.grace_retry_days),
                  )
                : t("adminBilling.dunningGraceRetryOff", locale)}
            </dd>

            <dt className="text-sand-600">{t("adminBilling.dunningDowngrade", locale)}</dt>
            <dd className="font-medium text-sand-900 sm:text-right">
              {t(`plan.${settings.downgrade_to_plan}`, locale)}
            </dd>
          </dl>
          <p className="mt-3 text-sm text-sand-600">{t("adminBilling.dunningNote", locale)}</p>
        </Card>
      ) : null}

      {/* == Farms that cannot pay yet, because nothing has put them on a plan == */}
      {unbilled.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("adminBilling.startTitle", locale)}</CardTitle>
          </CardHeader>
          <p className="text-sm text-sand-600">{t("adminBilling.startLead", locale)}</p>

          <ul className="mt-4 flex flex-col gap-4">
            {unbilled.map((farm) => (
              <li key={farm.id} className="rounded-lg border border-sand-300 p-3 sm:p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-sand-900">{farm.name}</span>
                  <span className="text-sm text-sand-600">
                    {t(`plan.${farm.plan}`, locale)} &middot; {t(`billingPeriod.${farm.billing_period}`, locale)} &middot;{" "}
                    {t("adminBilling.startVehicles", locale).replace(
                      "{count}",
                      String(farm.asset_count),
                    )}
                  </span>
                </div>

                <div className="mt-3">
                  <DialogForm
                    trigger={t("adminBilling.startAction", locale)}
                    triggerVariant="secondary"
                    triggerSize="sm"
                    title={t("adminBilling.startDialogTitle", locale)}
                    description={farm.name}
                    closeLabel={t("ui.close", locale)}
                  >
                    <form action={adminStartSubscription}>
                      <input type="hidden" name="farm_id" value={farm.id} />
                      <DialogFields>
                      <Field
                        label={t("adminBilling.changePlanField", locale)}
                        htmlFor={`start-plan-${farm.id}`}
                      >
                        <Select
                          id={`start-plan-${farm.id}`}
                          name="plan"
                          defaultValue={farm.plan}
                        >
                          {PLANS.map((p) => (
                            <option key={p} value={p}>
                              {t(`plan.${p}`, locale)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field
                        label={t("adminBilling.changePeriodField", locale)}
                        htmlFor={`start-period-${farm.id}`}
                      >
                        <Select
                          id={`start-period-${farm.id}`}
                          name="billing_period"
                          defaultValue={farm.billing_period}
                        >
                          {BILLING_PERIODS.map((b) => (
                            <option key={b} value={b}>
                              {t(`billingPeriod.${b}`, locale)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field
                        label={t("adminBilling.startTrialField", locale)}
                        htmlFor={`start-trial-${farm.id}`}
                        hint={t("adminBilling.startTrialHint", locale).replace(
                          "{days}",
                          String(settings?.trial_days ?? 0),
                        )}
                      >
                        <Input
                          id={`start-trial-${farm.id}`}
                          name="trial_days"
                          type="number"
                          min={0}
                          max={365}
                          inputMode="numeric"
                          placeholder={String(settings?.trial_days ?? 0)}
                        />
                      </Field>
                      </DialogFields>
                      <p className="mt-3 text-xs text-sand-500">{t("adminBilling.startNote", locale)}</p>
                      <DialogActions cancelLabel={t("common.cancel", locale)}>
                        <SubmitButton>{t("adminBilling.startAction", locale)}</SubmitButton>
                      </DialogActions>
                    </form>
                  </DialogForm>
                </div>
              </li>
            ))}
          </ul>

        </Card>
      ) : null}

      {/* == EFT details customers see on /activate (20261105100000) ============== */}
      <Card>
        <CardHeader
          action={
            <DialogForm
              trigger={t("common.edit", locale)}
              triggerVariant="secondary"
              triggerSize="sm"
              title={t("adminBilling.eftTitle", locale)}
              description={t("adminBilling.eftHint", locale)}
              closeLabel={t("ui.close", locale)}
              size="md"
            >
              <form action={adminSetEftDetails}>
                <DialogFields columns={1}>
                  <TextareaField
                    id="eft_instructions"
                    name="eft_instructions"
                    label={t("adminBilling.eftTitle", locale)}
                    defaultValue={eftInstructions ?? ""}
                    rows={5}
                    maxLength={1000}
                  />
                </DialogFields>
                <DialogActions cancelLabel={t("common.cancel", locale)}>
                  <SubmitButton>{t("common.save", locale)}</SubmitButton>
                </DialogActions>
              </form>
            </DialogForm>
          }
        >
          <CardTitle>{t("adminBilling.eftTitle", locale)}</CardTitle>
        </CardHeader>
        <p className="whitespace-pre-line text-sm text-sand-700">{eftInstructions || t("adminBilling.eftNone", locale)}</p>
      </Card>

      {/* == The price list. Empty on purpose, and it says so. ================= */}
      <Card flush>
        <div className="p-4 pb-0 sm:p-5 sm:pb-0">
          <CardTitle>{t("adminBilling.priceTitle", locale)}</CardTitle>
        </div>
        {!priced ? (
          <div className="p-4 sm:p-5">
            <div className="rounded-lg border border-callout-info-edge bg-callout-info-bg px-3.5 py-3">
              <p className="text-base font-semibold text-sand-900">
                {t("adminBilling.priceNoneTitle", locale)}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-sand-800">
                {t("adminBilling.priceNoneBody", locale)}
              </p>
            </div>
          </div>
        ) : null}
        {prices.length > 0 ? (
          <div className="mt-3">
            <Table stacked>
              <Thead>
                <Tr>
                  <Th>{t("adminBilling.colVersion", locale)}</Th>
                  <Th>{t("adminBilling.colPlan", locale)}</Th>
                  <Th>{t("adminBilling.colPeriod", locale)}</Th>
                  <Th className="text-right">{t("adminBilling.colPerVehicle", locale)}</Th>
                  <Th className="text-right">{t("adminBilling.colMonths", locale)}</Th>
                  <Th className="text-right">{t("adminBilling.colMinSlots", locale)}</Th>
                  <Th>{t("adminBilling.colPriceStatus", locale)}</Th>
                  <Th>{t("adminBilling.colWindow", locale)}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {prices.map((p) => (
                  <Tr key={p.id}>
                    <Td label={t("adminBilling.colVersion", locale)} className="font-medium text-sand-900">{p.version_label}</Td>
                    <Td label={t("adminBilling.colPlan", locale)} className="text-sand-600">{t(`plan.${p.plan}`, locale)}</Td>
                    <Td label={t("adminBilling.colPeriod", locale)} className="text-sand-600">{t(`billingPeriod.${p.billing_period}`, locale)}</Td>
                    <Td label={t("adminBilling.colPerVehicle", locale)} className="text-right tabular-nums">
                      {p.per_vehicle_monthly_incl_cents == null
                        ? t("adminBilling.priceOnApplication", locale)
                        : rands(p.per_vehicle_monthly_incl_cents)}
                    </Td>
                    <Td label={t("adminBilling.colMonths", locale)} className="text-right tabular-nums">{p.months_charged}</Td>
                    <Td label={t("adminBilling.colMinSlots", locale)} className="text-right tabular-nums">
                      {(p.min_billed_slots ?? 0) > 0 ? p.min_billed_slots : "-"}
                    </Td>
                    <Td label={t("adminBilling.colPriceStatus", locale)}>
                      {/* Its own enum (`billing_price_status`). This used to look the value up
                          in the INVOICE statuses and then print the raw value on both
                          branches of the comparison, so "active"/"retired" always reached
                          the screen untranslated. */}
                      <Badge tone={p.status === "active" ? "ok" : "neutral"}>
                        {enumLabel("billingPriceStatus", p.status, locale)}
                      </Badge>
                    </Td>
                    <Td label={t("adminBilling.colWindow", locale)} className="whitespace-nowrap text-sand-600">
                      {p.effective_from ? shortDate(p.effective_from, locale) : "-"}
                      {p.effective_to ? ` - ${shortDate(p.effective_to, locale)}` : ""}
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
            <p className="px-4 py-3 text-xs text-sand-500 sm:px-5">
              {t("adminBilling.priceInclusive", locale)}{" "}
              {settings?.vat_registered ? null : t("adminBilling.noVatNote", locale)}
            </p>
          </div>
        ) : null}
      </Card>

      {/* == Headline counts =================================================== */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label={t("adminBilling.statAll", locale)} value={totals.all} />
        {/* Paused until paid (20261029090000), worst first like the list below (release-2). */}
        <Stat
          label={t("adminBilling.statSuspended", locale)}
          value={totals.suspended}
          tone={totals.suspended > 0 ? "overdue" : "default"}
        />
        <Stat
          label={t("adminBilling.statFailing", locale)}
          value={totals.failing}
          tone={totals.failing > 0 ? "due" : "default"}
        />
        <Stat
          label={t("adminBilling.statDowngraded", locale)}
          value={totals.downgraded}
          tone={totals.downgraded > 0 ? "overdue" : "default"}
        />
        <Stat label={t("adminBilling.statTrialing", locale)} value={totals.trialing} />
      </div>

      {/* == Every farm, worst first =========================================== */}
      <Card flush>
        <div className="p-4 pb-0 sm:p-5 sm:pb-0">
          <CardTitle>{t("adminBilling.listTitle", locale)}</CardTitle>
        </div>
        {rows.length === 0 ? (
          <div className="p-4 sm:p-5">
            <GetStarted
              icon={<AdminIcon />}
              title={t("adminBilling.listEmptyTitle", locale)}
              hint={t("adminBilling.listEmptyBody", locale)}
            />
          </div>
        ) : (
          <Table stacked>
            <Thead>
              <Tr>
                <Th>{t("adminBilling.colFarm", locale)}</Th>
                <Th>{t("adminBilling.colCommercial", locale)}</Th>
                <Th>{t("adminBilling.colEffective", locale)}</Th>
                <Th>{t("adminBilling.colPeriod", locale)}</Th>
                <Th>{t("adminBilling.colStatus", locale)}</Th>
                <Th className="text-right">{t("adminBilling.colVehicles", locale)}</Th>
                <Th>{t("adminBilling.colNext", locale)}</Th>
                <Th className="text-right">{t("adminBilling.colFailures", locale)}</Th>
                <Th>{t("adminBilling.colLastFailure", locale)}</Th>
                <Th>{t("adminBilling.colAction", locale)}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {rows.map((r) => {
                const look = billingLook(SUBSCRIPTION_LOOK, r.sub.status);
                return (
                  <Tr key={r.sub.id}>
                    <Td label={t("adminBilling.colFarm", locale)} className="font-medium text-sand-900">
                      {r.farm?.name ?? "-"}
                      {r.farm?.is_test ? <Badge className="ml-2" title="A test business: left out of the totals">Test</Badge> : null}
                    </Td>
                    <Td label={t("adminBilling.colCommercial", locale)} className="text-sand-600">{t(`plan.${r.sub.plan}`, locale)}</Td>
                    <Td label={t("adminBilling.colEffective", locale)}>
                      {r.diverged ? (
                        <>
                          <span className="block font-medium text-status-overdue">
                            {t(`plan.${r.effectivePlan}`, locale)}
                          </span>
                          <span className="block text-xs text-sand-500">
                            {t("adminBilling.divergedNote", locale)}
                          </span>
                        </>
                      ) : (
                        <span className="text-sand-500">{t("adminBilling.sameAsBought", locale)}</span>
                      )}
                    </Td>
                    <Td label={t("adminBilling.colPeriod", locale)} className="text-sand-600">
                      {t(`billingPeriod.${r.sub.billing_period}`, locale)}
                    </Td>
                    <Td label={t("adminBilling.colStatus", locale)}>
                      <StatusBadge
                        label={enumLabel("billingSubStatus", r.sub.status, locale)}
                        tone={look.tone}
                        shape={look.shape}
                      />
                    </Td>
                    <Td label={t("adminBilling.colVehicles", locale)} className="text-right tabular-nums">{r.farm?.asset_count ?? 0}</Td>
                    <Td label={t("adminBilling.colNext", locale)} className="whitespace-nowrap text-sand-600">
                      {r.sub.next_billing_on ? shortDate(r.sub.next_billing_on, locale) : "-"}
                    </Td>
                    <Td label={t("adminBilling.colFailures", locale)}
                      className={`text-right tabular-nums ${
                        r.sub.failed_attempt_count > 0 ? "text-status-overdue" : "text-sand-600"
                      }`}
                    >
                      {r.sub.failed_attempt_count}
                    </Td>
                    <Td label={t("adminBilling.colLastFailure", locale)} className="text-sand-600">
                      {r.sub.last_failure_at ? (
                        <>
                          <span className="block whitespace-nowrap">
                            {shortDate(r.sub.last_failure_at, locale)}
                          </span>
                          {r.sub.last_failure_code ? (
                            <span className="block text-xs text-sand-500">
                              {r.sub.last_failure_code}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        "-"
                      )}
                    </Td>
                    <Td label={t("adminBilling.colAction", locale)}>
                      <Link
                        href={`/admin/billing?farm=${r.sub.farm_id}`}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        {t("adminBilling.open", locale)}
                      </Link>
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        )}
      </Card>

      {/* == One farm in detail ================================================ */}
      {!selected ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("adminBilling.chooseFarmTitle", locale)}</CardTitle>
          </CardHeader>
          <p className="text-sm text-sand-600">{t("adminBilling.chooseFarmBody", locale)}</p>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0">
              <h2 className="section-mark text-lg font-bold tracking-tight text-ink">
                {t("adminBilling.detailTitle", locale).replace("{farm}", farmName)}
              </h2>
              <p className="text-sm text-sand-600">{t("adminBilling.detailLead", locale)}</p>
            </div>
            <Link
              href="/admin/billing"
              className={`ml-auto ${buttonVariants({ variant: "secondary", size: "sm" })}`}
            >
              {t("adminBilling.backToList", locale)}
            </Link>
          </div>

          {/* An unresolved attempt blocks its bill entirely. Said first, because the
              correct next action is to look that reference up, not to charge again. */}
          {offer.kind === "blocked" ? (
            <Card className="border-callout-warn-edge bg-callout-warn-bg">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 shrink-0 text-xl text-callout-warn-ink" aria-hidden>
                  <WarningIcon />
                </span>
                <div className="min-w-0">
                  <p className="text-base font-semibold text-sand-900">
                    {t("adminBilling.blockedTitle", locale)}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-sand-800">
                    {t("adminBilling.blockedBody", locale)}
                  </p>
                </div>
              </div>
            </Card>
          ) : null}

          {/* Seven days' grace, then suspended until paid (20261029090100). Rapid Rise can
              keep a farm open past it, until a date and for a reason that is recorded. Not
              offered where the gate never reads it (app-8): a sign-up still to pay, a
              cancelled farm, the old downgrade. */}
          {offersKeepOpen(selected.sub.status, selected.farm) ? (
            <Card>
              <CardHeader
                action={
                  <DialogForm
                    trigger={t("adminBilling.extendOpen", locale)}
                    triggerVariant="secondary"
                    triggerSize="sm"
                    title={t("adminBilling.extendTitle", locale).replace("{farm}", farmName)}
                    description={t("adminBilling.extendLead", locale)}
                    closeLabel={t("ui.close", locale)}
                  >
                    <form action={adminExtendAccess}>
                      <input type="hidden" name="farm_id" value={selected.sub.farm_id} />
                      <DialogFields>
                        <Field label={t("adminBilling.extendUntil", locale)} htmlFor="extend-until">
                          <Input id="extend-until" name="until" type="date" required />
                        </Field>
                        <Field label={t("adminBilling.extendReason", locale)} htmlFor="extend-reason">
                          <Input id="extend-reason" name="reason" required maxLength={500} />
                        </Field>
                      </DialogFields>
                      <DialogActions cancelLabel={t("common.cancel", locale)}>
                        <SubmitButton>{t("adminBilling.extendSave", locale)}</SubmitButton>
                      </DialogActions>
                    </form>
                  </DialogForm>
                }
              >
                <CardTitle>{t("adminBilling.accessTitle", locale)}</CardTitle>
              </CardHeader>
            </Card>
          ) : null}

          {/* == Change what they are billed for =============================== */}
          <Card>
            <CardHeader
              action={
                <DialogForm
                  trigger={t("adminBilling.changeOpen", locale)}
                  triggerVariant="secondary"
                  triggerSize="sm"
                  title={t("adminBilling.changeTitle", locale)}
                  description={t("adminBilling.changeLead", locale)}
                  closeLabel={t("ui.close", locale)}
                >
                <form action={adminSetPlan}>
                  <input type="hidden" name="farmId" value={selected.sub.farm_id} />
                  <input type="hidden" name="subscription_id" value={selected.sub.id} />
                  <DialogFields>
                  <Field
                    label={t("adminBilling.changePlanField", locale)}
                    htmlFor="billing-plan"
                  >
                    <Select id="billing-plan" name="plan" defaultValue={selected.sub.plan}>
                      {PLANS.map((p) => (
                        <option key={p} value={p}>
                          {t(`plan.${p}`, locale)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label={t("adminBilling.changePeriodField", locale)}
                    htmlFor="billing-period"
                  >
                    <Select
                      id="billing-period"
                      name="billing_period"
                      defaultValue={selected.sub.billing_period}
                    >
                      {BILLING_PERIODS.map((b) => (
                        <option key={b} value={b}>
                          {t(`billingPeriod.${b}`, locale)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  </DialogFields>
                  <p className="mt-3 text-xs text-sand-500">{t("adminBilling.changeNote", locale)}</p>
                  <DialogActions cancelLabel={t("common.cancel", locale)}>
                    <SubmitButton>{t("adminBilling.changeSave", locale)}</SubmitButton>
                  </DialogActions>
                </form>
                </DialogForm>
              }
            >
              <CardTitle>{t("adminBilling.billedForTitle", locale)}</CardTitle>
            </CardHeader>
            <FactList className="mt-2">
              <Fact label={t("adminBilling.changePlanField", locale)} value={t(`plan.${selected.sub.plan}`, locale)} />
              <Fact
                label={t("adminBilling.changePeriodField", locale)}
                value={t(`billingPeriod.${selected.sub.billing_period}`, locale)}
              />
            </FactList>
          </Card>

          {/* == The kitchen-table deal ======================================== */}
          <Card>
            <CardHeader
              action={
                <DialogForm
                  trigger={t("adminBilling.discountOpen", locale)}
                  triggerVariant="secondary"
                  triggerSize="sm"
                  title={t("adminBilling.discountTitle", locale)}
                  description={farmName}
                  closeLabel={t("ui.close", locale)}
                >
                <form action={adminSetDiscount}>
                  <input type="hidden" name="subscription_id" value={selected.sub.id} />
                  <DialogFields>
                  <Field
                    label={t("adminBilling.discountPercentField", locale)}
                    htmlFor="discount-percent"
                    hint={t("adminBilling.discountPercentHint", locale)}
                  >
                    <Input
                      id="discount-percent"
                      name="percent"
                      inputMode="decimal"
                      defaultValue={
                        selected.sub.discount_percent_bps != null
                          ? String(selected.sub.discount_percent_bps / 100)
                          : ""
                      }
                    />
                  </Field>
                  <Field
                    label={t("adminBilling.discountRandsField", locale)}
                    htmlFor="discount-rands"
                    hint={t("adminBilling.discountRandsHint", locale)}
                  >
                    <Input
                      id="discount-rands"
                      name="rands"
                      inputMode="decimal"
                      defaultValue={
                        selected.sub.discount_fixed_cents != null
                          ? String(selected.sub.discount_fixed_cents / 100)
                          : ""
                      }
                    />
                  </Field>
                  <Field
                    label={t("adminBilling.discountLabelField", locale)}
                    htmlFor="discount-label"
                    hint={t("adminBilling.discountLabelHint", locale)}
                  >
                    <Input
                      id="discount-label"
                      name="label"
                      maxLength={60}
                      defaultValue={selected.sub.discount_label ?? ""}
                    />
                  </Field>
                  <Field
                    label={t("adminBilling.discountUntilField", locale)}
                    htmlFor="discount-until"
                    hint={t("adminBilling.discountUntilHint", locale)}
                  >
                    <Input
                      id="discount-until"
                      name="until"
                      type="date"
                      defaultValue={selected.sub.discount_until ?? ""}
                    />
                  </Field>
                  </DialogFields>
                  <p className="mt-3 text-xs text-sand-500">{t("adminBilling.discountNote", locale)}</p>
                  <DialogActions cancelLabel={t("common.cancel", locale)}>
                    <SubmitButton>{t("adminBilling.discountSave", locale)}</SubmitButton>
                  </DialogActions>
                </form>
                </DialogForm>
              }
            >
              <CardTitle>{t("adminBilling.discountTitle", locale)}</CardTitle>
            </CardHeader>
            <p className="text-sm text-sand-600">{t("adminBilling.discountLead", locale)}</p>

            {/* What they have now, in words, before the form that changes it. An empty
                form next to a farm that already has a deal reads as "no deal", and the
                first thing somebody would do about that is give them a second one. */}
            <p className="mt-3 rounded-lg border border-sand-200 bg-sand-50 px-3.5 py-2.5 text-sm text-sand-800">
              {selected.sub.discount_percent_bps != null || selected.sub.discount_fixed_cents != null
                ? t("adminBilling.discountNow", locale)
                    .replace(
                      "{amount}",
                      selected.sub.discount_percent_bps != null
                        ? `${(selected.sub.discount_percent_bps / 100).toFixed(2).replace(/\.?0+$/, "").replace(".", ",")}%`
                        : rands(selected.sub.discount_fixed_cents ?? 0),
                    )
                    .replace(
                      "{label}",
                      selected.sub.discount_label ?? selected.sub.discount_code ?? "-",
                    )
                    .replace(
                      "{until}",
                      selected.sub.discount_until
                        ? shortDate(selected.sub.discount_until, locale)
                        : t("adminBilling.discountForever", locale),
                    )
                : t("adminBilling.discountNone", locale)}
            </p>

          </Card>

          {/* == Bills ========================================================= */}
          <Card flush>
            <div className="p-4 pb-0 sm:p-5 sm:pb-0">
              <CardTitle>{t("adminBilling.invoicesTitle", locale)}</CardTitle>
            </div>
            {invoices.length === 0 ? (
              <p className="p-4 text-sm text-sand-500 sm:p-5">{t("adminBilling.noInvoices", locale)}</p>
            ) : (
              <Table stacked>
                <Thead>
                  <Tr>
                    <Th>{t("adminBilling.colRef", locale)}</Th>
                    <Th>{t("adminBilling.colIssued", locale)}</Th>
                    <Th className="text-right">{t("adminBilling.colTotal", locale)}</Th>
                    <Th className="text-right">{t("adminBilling.colPaidAmount", locale)}</Th>
                    <Th>{t("adminBilling.colStatus", locale)}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {invoices.map((inv) => {
                    const look = billingLook(INVOICE_LOOK, inv.status);
                    return (
                      <Tr key={inv.id}>
                        <Td label={t("adminBilling.colRef", locale)} className="font-medium text-sand-900">{inv.invoice_ref}</Td>
                        <Td label={t("adminBilling.colIssued", locale)} className="whitespace-nowrap text-sand-600">
                          {inv.issued_on ? shortDate(inv.issued_on, locale) : "-"}
                        </Td>
                        <Td label={t("adminBilling.colTotal", locale)} className="text-right tabular-nums">{rands(inv.total_incl_cents)}</Td>
                        <Td label={t("adminBilling.colPaidAmount", locale)} className="text-right tabular-nums">{rands(inv.amount_paid_cents)}</Td>
                        <Td label={t("adminBilling.colStatus", locale)}>
                          <StatusBadge
                            label={enumLabel("billingInvoiceStatus", inv.status, locale)}
                            tone={look.tone}
                            shape={look.shape}
                          />
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            )}

            {offer.kind === "offer" ? (
              <div className="p-4 sm:p-5">
                <ConfirmDialog
                  action={adminRetryCharge}
                  tone="danger"
                  triggerVariant="danger"
                  triggerLabel={t("adminBilling.retryTrigger", locale)}
                  triggerIcon={<CheckIcon />}
                  /* The title is "Charge {farm} now?" and this replaced {amount}, so an
                     administrator about to take money off a customer's card was asked
                     "Charge {farm} now?". The intro has no placeholders at all; its three
                     replaces did nothing. The farm and the bill are named in `facts`
                     below, which is where they belong. */
                  title={t("adminBilling.retryDialogTitle", locale).replace("{farm}", farmName)}
                  intro={t("adminBilling.retryIntro", locale)}
                  facts={[
                    { label: t("adminBilling.retryFactFarm", locale), value: farmName },
                    {
                      label: t("adminBilling.retryFactBill", locale),
                      value: offer.invoice.invoice_ref,
                    },
                    {
                      label: t("adminBilling.retryFactAmount", locale),
                      value: rands(offer.amountCents),
                    },
                  ]}
                  consequences={[
                    t("adminBilling.retryEffect1", locale),
                    t("adminBilling.retryEffect2", locale),
                  ]}
                  footnote={t("adminBilling.retryFootnote", locale)}
                  confirmLabel={t("adminBilling.retryYes", locale)}
                  cancelLabel={t("adminBilling.retryNo", locale)}
                  closeLabel={t("ui.close", locale)}
                >
                  <input type="hidden" name="farmId" value={selected.sub.farm_id} />
                  <input type="hidden" name="invoice_id" value={offer.invoice.id} />
                </ConfirmDialog>
              </div>
            ) : null}
          </Card>

          {/* == Attempts ====================================================== */}
          <Card flush>
            <div className="p-4 pb-0 sm:p-5 sm:pb-0">
              <CardTitle>{t("adminBilling.attemptsTitle", locale)}</CardTitle>
            </div>
            {attempts.length === 0 ? (
              <p className="p-4 text-sm text-sand-500 sm:p-5">{t("adminBilling.noAttempts", locale)}</p>
            ) : (
              <Table stacked>
                <Thead>
                  <Tr>
                    <Th>{t("adminBilling.colWhen", locale)}</Th>
                    <Th>{t("adminBilling.colKind", locale)}</Th>
                    <Th className="text-right">{t("adminBilling.colAmount", locale)}</Th>
                    <Th>{t("adminBilling.colOutcome", locale)}</Th>
                    <Th>{t("adminBilling.colReference", locale)}</Th>
                    <Th>{t("adminBilling.colResponse", locale)}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {attempts.map((a) => {
                    const look = billingLook(ATTEMPT_LOOK, a.status);
                    return (
                      <Tr key={a.id}>
                        <Td label={t("adminBilling.colWhen", locale)} className="whitespace-nowrap text-sand-600">
                          {dateTime(a.requested_at, locale)}
                        </Td>
                        <Td label={t("adminBilling.colKind", locale)} className="text-sand-600">
                          {enumLabel("billingAttemptKind", a.kind, locale)}
                        </Td>
                        <Td label={t("adminBilling.colAmount", locale)} className="text-right tabular-nums">{rands(a.amount_incl_cents)}</Td>
                        <Td label={t("adminBilling.colOutcome", locale)}>
                          <StatusBadge
                            label={enumLabel("billingAttemptStatus", a.status, locale)}
                            tone={look.tone}
                            shape={look.shape}
                          />
                        </Td>
                        <Td label={t("adminBilling.colReference", locale)} className="text-sand-600">{a.attempt_ref}</Td>
                        <Td label={t("adminBilling.colResponse", locale)} className="text-sand-600">
                          {a.gateway_response ?? a.failure_reason ?? "-"}
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            )}

            {needsReconcile.length > 0 ? (
              <div className="flex flex-col gap-2 p-4 sm:p-5">
                {needsReconcile.map((a) => (
                  <ConfirmDialog
                    key={a.id}
                    action={adminReconcileAttempt}
                    tone="brand"
                    triggerVariant="secondary"
                    triggerLabel={`${t("adminBilling.reconcileTrigger", locale)} · ${a.attempt_ref}`}
                    triggerIcon={<SearchIcon />}
                    title={t("adminBilling.reconcileDialogTitle", locale).replace(
                      "{ref}",
                      a.attempt_ref,
                    )}
                    intro={t("adminBilling.reconcileIntro", locale)}
                    facts={[
                      { label: t("adminBilling.reconcileFactRef", locale), value: a.attempt_ref },
                      {
                        label: t("adminBilling.reconcileFactAmount", locale),
                        value: rands(a.amount_incl_cents),
                      },
                      {
                        label: t("adminBilling.reconcileFactWhen", locale),
                        value: dateTime(a.requested_at, locale),
                      },
                    ]}
                    consequences={[
                      t("adminBilling.reconcileEffect1", locale),
                      t("adminBilling.reconcileEffect2", locale),
                    ]}
                    confirmLabel={t("adminBilling.reconcileYes", locale)}
                    cancelLabel={t("adminBilling.retryNo", locale)}
                    closeLabel={t("ui.close", locale)}
                  >
                    <input type="hidden" name="farmId" value={selected.sub.farm_id} />
                    <input type="hidden" name="attempt_id" value={a.id} />
                  </ConfirmDialog>
                ))}
              </div>
            ) : null}
          </Card>

          {/* == Once-off services (20261029110000) =============================== */}
          <Card>
            <CardHeader
              action={
                <DialogForm
                  trigger={t("adminBilling.serviceOpen", locale)}
                  triggerVariant="secondary"
                  triggerSize="sm"
                  title={t("adminBilling.serviceTitle", locale).replace("{farm}", farmName)}
                  description={t("adminBilling.serviceLead", locale)}
                  closeLabel={t("ui.close", locale)}
                  size="lg"
                >
                  <form action={adminRaiseServiceInvoice}>
                    <input type="hidden" name="farm_id" value={selected.sub.farm_id} />
                    {/* The same post twice raised two identical invoices (review round 5,
                        finding app-8): the request id makes a repeat land on the first. */}
                    <RequestIdInput action="admin-billing:service-invoice" />
                    {[...catalogue.slice(0, 5).map((c) => ({
                      code: c.code,
                      name: locale.startsWith("af") ? c.name_af : c.name_en,
                      unit: locale.startsWith("af") ? c.unit_af : c.unit_en,
                      price: c.unit_price_incl_cents,
                    })), { code: "", name: "", unit: "", price: null as number | null }].map((row, i) => (
                      <fieldset key={row.code || "other"} className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr_1fr]">
                        <input type="hidden" name={`line_${i}_code`} value={row.code} />
                        <Field label={row.code ? `${row.name} (${row.unit})` : t("adminBilling.serviceOther", locale)} htmlFor={`svc-desc-${i}`}>
                          <Input id={`svc-desc-${i}`} name={`line_${i}_description`} defaultValue={row.name} maxLength={200} />
                        </Field>
                        <Field label={t("adminBilling.serviceQty", locale)} htmlFor={`svc-qty-${i}`}>
                          <Input id={`svc-qty-${i}`} name={`line_${i}_qty`} inputMode="numeric" />
                        </Field>
                        <Field label={t("adminBilling.servicePrice", locale)} htmlFor={`svc-price-${i}`}>
                          <Input
                            id={`svc-price-${i}`}
                            name={`line_${i}_price`}
                            inputMode="decimal"
                            defaultValue={row.price != null ? (row.price / 100).toFixed(2) : ""}
                          />
                        </Field>
                      </fieldset>
                    ))}
                    <DialogFields columns={1}>
                      <Field label={t("adminBilling.serviceDue", locale)} htmlFor="svc-due">
                        <Input id="svc-due" name="due_on" type="date" />
                      </Field>
                    </DialogFields>
                    <p className="mt-2 text-xs text-sand-500">{t("adminBilling.serviceNote", locale)}</p>
                    <DialogActions cancelLabel={t("common.cancel", locale)}>
                      <SubmitButton>{t("adminBilling.serviceSave", locale)}</SubmitButton>
                    </DialogActions>
                  </form>
                </DialogForm>
              }
            >
              <CardTitle>{t("adminBilling.serviceCardTitle", locale)}</CardTitle>
            </CardHeader>
          </Card>

          {/* == Money received ================================================ */}
          <Card flush>
            <div className="flex flex-wrap items-center justify-between gap-2 p-4 pb-0 sm:p-5 sm:pb-0">
              <CardTitle>{t("adminBilling.paymentsTitle", locale)}</CardTitle>
              {/* Payments made outside the app (20261029100000): an EFT, cash, other.
                  Offered only for invoices still open, with what is outstanding. */}
              {invoices.some((inv) => inv.status === "open" && inv.total_incl_cents > inv.amount_paid_cents) ? (
                <DialogForm
                  trigger={t("adminBilling.recordOpen", locale)}
                  triggerVariant="secondary"
                  triggerSize="sm"
                  title={t("adminBilling.recordTitle", locale).replace("{farm}", farmName)}
                  description={t("adminBilling.recordLead", locale)}
                  closeLabel={t("ui.close", locale)}
                >
                  <form action={adminRecordPayment}>
                    <input type="hidden" name="farm_id" value={selected.sub.farm_id} />
                    <DialogFields>
                      <Field label={t("adminBilling.recordInvoice", locale)} htmlFor="record-invoice">
                        <Select id="record-invoice" name="invoice_id" required>
                          {invoices
                            .filter((inv) => inv.status === "open" && inv.total_incl_cents > inv.amount_paid_cents)
                            .map((inv) => (
                              <option key={inv.id} value={inv.id}>
                                {`${inv.invoice_ref}: ${rands(inv.total_incl_cents - inv.amount_paid_cents)}`}
                              </option>
                            ))}
                        </Select>
                      </Field>
                      <Field label={t("adminBilling.recordAmount", locale)} htmlFor="record-amount">
                        <Input id="record-amount" name="amount" inputMode="decimal" required placeholder="0.00" />
                      </Field>
                      <Field label={t("adminBilling.recordReceived", locale)} htmlFor="record-received">
                        <Input id="record-received" name="received_on" type="date" required />
                      </Field>
                      <Field label={t("adminBilling.recordMethod", locale)} htmlFor="record-method">
                        <Select id="record-method" name="method" defaultValue="eft">
                          <option value="eft">{t("adminBilling.methodEft", locale)}</option>
                          <option value="cash">{t("adminBilling.methodCash", locale)}</option>
                          <option value="other">{t("adminBilling.methodOther", locale)}</option>
                        </Select>
                      </Field>
                      <Field label={t("adminBilling.recordReference", locale)} htmlFor="record-reference">
                        <Input id="record-reference" name="reference" required maxLength={80} />
                      </Field>
                      <Field label={t("adminBilling.recordProof", locale)} htmlFor="record-proof">
                        {/* Straight to Storage (a PDF unchanged, up to 50 MB), service-only bucket. */}
                        <UploadField
                          locale={locale}
                          accept="document"
                          uploadLabel="proof"
                          finish="caller"
                          scope={`billing-proof:${selected.sub.farm_id}:${proofSlot}`}
                          target={{ kind: "billing_payment", id: proofSlot, farmId: selected.sub.farm_id }}
                        />
                      </Field>
                      <Field label={t("adminBilling.recordNote", locale)} htmlFor="record-note">
                        <Input id="record-note" name="note" maxLength={500} />
                      </Field>
                    </DialogFields>
                    <DialogActions cancelLabel={t("common.cancel", locale)}>
                      <SubmitButton>{t("adminBilling.recordSave", locale)}</SubmitButton>
                    </DialogActions>
                  </form>
                </DialogForm>
              ) : null}
            </div>
            {payments.length === 0 ? (
              <p className="p-4 text-sm text-sand-500 sm:p-5">{t("adminBilling.noPayments", locale)}</p>
            ) : (
              <Table stacked>
                <Thead>
                  <Tr>
                    <Th>{t("adminBilling.colWhen", locale)}</Th>
                    <Th className="text-right">{t("adminBilling.colAmount", locale)}</Th>
                    <Th>{t("adminBilling.colChannel", locale)}</Th>
                    <Th>{t("adminBilling.colReference", locale)}</Th>
                    <Th className="sr-only">{t("adminBilling.colActions", locale)}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {payments.map((p) => (
                    <Tr key={p.id}>
                      <Td label={t("adminBilling.colWhen", locale)} className="whitespace-nowrap text-sand-600">
                        {dateTime(p.paid_at, locale)}
                      </Td>
                      <Td label={t("adminBilling.colAmount", locale)} className="text-right tabular-nums">{rands(p.amount_incl_cents)}</Td>
                      <Td label={t("adminBilling.colChannel", locale)} className="text-sand-600">{p.channel ?? "-"}</Td>
                      <Td label={t("adminBilling.colReference", locale)} className="text-sand-600">{p.provider_reference ?? "-"}</Td>
                      <Td label={t("adminBilling.colActions", locale)}>
                        {p.provider === "manual" && p.amount_incl_cents > 0 ? (
                          <DialogForm
                            trigger={t("adminBilling.reverseOpen", locale)}
                            triggerVariant="ghost"
                            triggerSize="sm"
                            title={t("adminBilling.reverseTitle", locale)}
                            description={t("adminBilling.reverseLead", locale)}
                            closeLabel={t("ui.close", locale)}
                          >
                            <form action={adminReversePayment}>
                              <input type="hidden" name="farm_id" value={selected.sub.farm_id} />
                              <input type="hidden" name="payment_id" value={p.id} />
                              <DialogFields columns={1}>
                                <Field label={t("adminBilling.reverseReason", locale)} htmlFor={`reverse-${p.id}`}>
                                  <Input id={`reverse-${p.id}`} name="reason" required maxLength={500} />
                                </Field>
                              </DialogFields>
                              <DialogActions cancelLabel={t("common.cancel", locale)}>
                                <SubmitButton variant="danger">{t("adminBilling.reverseSave", locale)}</SubmitButton>
                              </DialogActions>
                            </form>
                          </DialogForm>
                        ) : null}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            )}
            <p className="flex items-start gap-2 px-4 py-3 text-xs text-sand-500 sm:px-5">
              <span className="mt-0.5 shrink-0 text-sm" aria-hidden>
                <LockIcon />
              </span>
              <span>{t("adminBilling.credentialNote", locale)}</span>
            </p>
          </Card>
        </>
      )}
    </PageContainer>
  );
}
