import Link from "next/link";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { mustAll, soft } from "@/lib/supabase/must";
import { readAll } from "@/lib/supabase/read-all";
import { errorMessage } from "@/lib/errors";
import { isUuid } from "@/lib/ids";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { fill } from "@/lib/fill";
import { countLabel, enumLabel, num, shortDate, todayLocal, whenText } from "@/lib/format";
import { PLANS } from "@/lib/entitlements";
import { wordsFound } from "@/lib/search-words";
import { latestSubscriptions } from "@/lib/support/client-state";
import { jobName, jobStanding, type JobHealth, type JobStanding } from "@/lib/admin/jobs";
import { billingProvider, billingConfigured, chargingEnabled, paystackKeyMode } from "@/lib/billing/config";
import {
  FARM_BILLING_COLUMNS, PRICE_COLUMNS, SETTINGS_COLUMNS, SUBSCRIPTION_COLUMNS, SUBSCRIPTION_LOOK,
  activePrice, adminBillingRows, adminTotals, anyActivePrice, billingLook, farmsWithoutOwnBill, farmsWithoutSubscription, owedByFarm, savedNotice, spacePeriodCents,
  type AdminBillingRow, type BillingSettingsRow, type FarmBillingRow, type InvoiceRow, type Owed, type PriceRow, type SubscriptionRow,
} from "@/lib/billing/view";

import { ContactButtons } from "@/components/contact-buttons";
import { SavedMessage } from "@/components/billing/saved-message";
import { ActionMenu } from "@/components/ui/action-menu";
import { StatusBadge, type StatusLook } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogActions, DialogFields, DialogForm } from "@/components/ui/dialog-form";
import { DialogRow } from "@/components/ui/dialog-row";
import { Disclosure, DisclosureList } from "@/components/ui/disclosure";
import { EmailText } from "@/components/ui/email-text";
import { EmptyState, NoMatches } from "@/components/ui/empty-state";
import { Fact, FactList } from "@/components/ui/facts";
import { SelectField, TextareaField } from "@/components/ui/field";
import { FilterBar } from "@/components/ui/filter-bar";
import { Flash } from "@/components/ui/flash";
import { LinkRow, ListHeading, RowList } from "@/components/ui/link-row";
import { menuItemClass } from "@/components/ui/menu-item";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Stat, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit-button";
import { Table, Tbody, Td, Th, Thead, Tr } from "@/components/ui/table";
import { CardIcon } from "@/components/ui/icons";
import { adminSetEftDetails, adminUpdateQuoteRequest } from "./actions";
import { StartFields } from "./business-forms";
import { OneBusiness } from "./one-business";

export const dynamic = "force-dynamic";

const JOB_LOOK: Record<JobStanding, StatusLook> = {
  ok: { tone: "ok", shape: "check" },
  hung: { tone: "warning", shape: "triangle" },
  late: { tone: "danger", shape: "square" },
  failed: { tone: "danger", shape: "square" },
};

type QuoteRequest = {
  id: string; name: string; email: string; business_name: string; plan: string; billing_period: string;
  full_spaces: number; equipment: number; message: string | null; status: string; created_at: string;
};
const QUOTE_STATUSES = ["new", "contacted", "quoted", "closed"];

/**
 * Rapid Rise's own view of who is paying (rebuilt 31 Dec 2026, open request 48): what needs an answer, then every customer
 * with what they owe, and how billing is set up in folds at the end. `?farm=<id>` is one customer (`./one-business.tsx`).
 *
 * Until then the page opened with six cards about the machinery: the schedule, the switches, the rules, the price list in
 * a table of eight columns. The customers came after them, and no row said what anybody owed.
 *
 * == Whether anything CAN be charged stands in the header =====================
 * Charging is guarded by two env values that both default OFF: `BILLING_PROVIDER=paystack` wires the adapter and
 * `BILLING_CHARGING_ENABLED=true` permits a charge. They are read on the server (lib/billing/config.ts). Nothing about the
 * key itself is shown, only whether it has a test or a live shape, which is what changes what a demonstration costs.
 *
 * == A nightly job that stopped comes before everything =======================
 * The billing pass writes NOTHING when nothing is due, so a job that ran every night and one that never ran look the same
 * without its ledger (20260912120000). While both run it is one quiet line at the bottom.
 */
export default async function AdminBillingPage({
  searchParams,
}: {
  searchParams: Promise<{ farm?: string; error?: string; saved?: string; show?: string; q?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  if (isUuid(sp.farm ?? "")) return <OneBusiness farmId={sp.farm as string} error={sp.error} saved={sp.saved} locale={locale} />;

  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("billing_settings").select(SETTINGS_COLUMNS).eq("singleton", true).maybeSingle(),
    supabase.from("billing_price_versions").select(PRICE_COLUMNS).order("effective_from", { ascending: false }),
    readAll<SubscriptionRow>(() => supabase.from("billing_subscriptions").select(SUBSCRIPTION_COLUMNS).is("deleted_at", null).order("created_at", { ascending: false })),
    readAll<FarmBillingRow>(() => supabase.from("farms").select(`${FARM_BILLING_COLUMNS}, is_test, suspended_for`).order("name")),
    readAll<Bill>(() => supabase.from("billing_invoices").select("id, farm_id, status, total_incl_cents, amount_paid_cents, due_on").eq("status", "open").is("deleted_at", null).order("due_on")),
    // A bill with money paid back on it stands open again, and nobody owes it.
    readAll<{ invoice_id: string | null }>(() => supabase.from("billing_payments").select("id, invoice_id").lt("amount_incl_cents", 0).is("deleted_at", null)),
    supabase.rpc("cron_health"),
  ]);
  // A failed read here showed "no subscriptions" and "no price list", offered to start a subscription for a business that
  // already pays, and said of the nightly jobs that nothing had run yet.
  mustAll(results, "admin-billing:list");
  const settings = results[0].data as BillingSettingsRow | null;
  const prices = (results[1].data as PriceRow[] | null) ?? [];
  const subs = results[2].data ?? [];
  const farms = results[3].data ?? [];
  const jobs = (results[6].data as JobHealth[] | null) ?? [];

  const [eftRead, graceRead, quoteRead] = await Promise.all([
    supabase.from("billing_settings").select("eft_instructions").eq("singleton", true).maybeSingle(),
    // Rapid Rise's own number: no signed-in person may read it, so it is not in SETTINGS_COLUMNS.
    createServiceClient().from("billing_settings").select("access_grace_days").eq("singleton", true).maybeSingle(),
    // Larger customers who asked for a quote at sign-up (decision 39, 20261115130000), through Rapid Rise's own session:
    // the table's policy is theirs alone. A failed read leaves the list out, not the page.
    supabase.from("capacity_quote_requests").select("id, name, email, business_name, plan, billing_period, full_spaces, equipment, message, status, created_at")
      .order("created_at", { ascending: false }).limit(100),
  ]);
  const eft = (soft(eftRead, "admin-billing:eft") as { eft_instructions: string | null } | null)?.eft_instructions ?? null;
  const graceDays = (soft(graceRead, "admin-billing:grace") as { access_grace_days: number } | null)?.access_grace_days ?? null;
  const quotes = (soft(quoteRead, "admin-billing:quote-requests") as QuoteRequest[] | null) ?? [];
  const asking = quotes.filter((r) => r.status === "new" || r.status === "contacted");
  const answered = quotes.filter((r) => !asking.includes(r));

  const today = todayLocal();
  const owed = owedByFarm(results[4].data, new Set((results[5].data ?? []).map((p) => p.invoice_id ?? "")));
  const late = (farmId: string) => { const due = owed.get(farmId)?.due; return !!due && due < today; };
  const names = new Map(farms.map((f) => [f.id, f.name]));

  // Each business by its newest subscription, as the gate reads it; a late bill first, then the worst state.
  const all = adminBillingRows([...latestSubscriptions(subs).values()], farms)
    .sort((a, b) => Number(late(b.sub.farm_id)) - Number(late(a.sub.farm_id)));
  const totals = adminTotals(all);
  const owedNow = all.filter((r) => !r.farm?.is_test).reduce((sum, r) => sum + (owed.get(r.sub.farm_id)?.cents ?? 0), 0);
  const wanted = (sp.q ?? "").trim();
  const shown = wanted
    ? all.filter((r) => wordsFound(wanted, [r.farm?.name, t(`plan.${r.sub.plan}`, locale), enumLabel("billingSubStatus", r.sub.status, locale)]))
    : all;
  const real = shown.filter((r) => !r.farm?.is_test);
  const test = shown.filter((r) => r.farm?.is_test);
  const unbilled = wanted ? [] : farmsWithoutSubscription(subs, farms);
  const elsewhere = wanted ? [] : farmsWithoutOwnBill(subs, farms);

  const keyMode = paystackKeyMode();
  const cards = !chargingEnabled() ? "off" : keyMode === "test" ? "test" : "on";
  const trouble = jobs.filter((job) => jobStanding(job) !== "ok");

  const row = (r: AdminBillingRow) => <CustomerRow key={r.sub.id} row={r} owed={owed.get(r.sub.farm_id) ?? null} late={late(r.sub.farm_id)} locale={locale} />;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={t("adminBilling.title", locale)} lead={t("adminBilling.lead", locale)} infoKey="adminBilling" locale={locale}
        badge={
          <StatusBadge
            label={t(cards === "on" ? "adminBilling.cardsOn" : cards === "test" ? "adminBilling.cardsTest" : "adminBilling.cardsOff", locale)}
            tone={cards === "on" ? "ok" : cards === "test" ? "info" : "neutral"} shape={cards === "on" ? "check" : cards === "test" ? "half" : "dash"}
          />
        }
        menu={
          <ActionMenu title={t("adminBilling.title", locale)} label={t("common.actions", locale)} closeLabel={t("ui.close", locale)}>
            <Link href="/admin/billing/test" className={menuItemClass()}><CardIcon />{t("adminBilling.testTitle", locale)}</Link>
          </ActionMenu>
        }
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <SavedMessage notice={savedNotice(sp.saved)} locale={locale} />

      {trouble.length > 0 ? (
        <Card id="jobs" className="scroll-mt-20">
          <CardHeader><CardTitle>{t("adminBilling.cronTrouble", locale)}</CardTitle></CardHeader>
          <RowList bleed><JobRows jobs={trouble} locale={locale} /></RowList>
        </Card>
      ) : null}

      {/* An alert leads here (notifications/format.ts). */}
      {quotes.length > 0 && !wanted ? (
        <section id="quote-requests" className="flex scroll-mt-20 flex-col gap-3">
          <ListHeading count={asking.length}>{t("adminBilling.quoteRequestsTitle", locale)}</ListHeading>
          {asking.length > 0 ? (
            <>
              <p className="max-w-prose text-sm text-ink-muted">{t("adminBilling.quoteRequestsLead", locale)}</p>
              <RowList>{asking.map((r) => <QuoteRow key={r.id} request={r} locale={locale} />)}</RowList>
            </>
          ) : null}
          {/* Kept, so one that was closed by mistake can be put back. */}
          {answered.length > 0 ? (
            <Disclosure summary={t("adminBilling.quoteDone", locale)} meta={num(answered.length)}>
              <RowList bleed>{answered.map((r) => <QuoteRow key={r.id} request={r} locale={locale} />)}</RowList>
            </Disclosure>
          ) : null}
        </section>
      ) : null}

      {unbilled.length > 0 ? (
        <section className="flex flex-col gap-3">
          <ListHeading count={unbilled.length}>{t("adminBilling.startTitle", locale)}</ListHeading>
          <p className="max-w-prose text-sm text-ink-muted">{t("adminBilling.startLead", locale)}</p>
          <RowList>
            {unbilled.map((farm) => (
              <DialogRow
                key={farm.id} title={farm.name} closeLabel={t("ui.close", locale)}
                sub={[t(`plan.${farm.plan}`, locale), countLabel(farm.asset_count, "adminBilling.startOneVehicle", "adminBilling.startVehicles", locale)].join(" · ")}
                dialogTitle={t("adminBilling.startAction", locale)} description={farm.name}
              >
                <StartFields farm={farm} trialDays={settings?.trial_days ?? 0} locale={locale} />
              </DialogRow>
            ))}
          </RowList>
        </section>
      ) : null}

      {all.length === 0 ? (
        <EmptyState title={t("adminBilling.listEmptyTitle", locale)} hint={t("adminBilling.listEmptyBody", locale)} />
      ) : (
        <>
          {/* Four noughts say nothing the line under them does not. */}
          {totals.all > 0 ? <StatGrid>
            <Stat label={t("adminBilling.statOwed", locale)} value={rands(owedNow)} tone={owedNow > 0 ? "due" : "default"} />
            <Stat label={t("adminBilling.statSuspended", locale)} value={totals.suspended} tone={totals.suspended > 0 ? "overdue" : "default"} />
            <Stat label={t("adminBilling.statFailing", locale)} value={totals.failing} tone={totals.failing > 0 ? "due" : "default"} />
            <Stat label={t("adminBilling.statTrialing", locale)} value={totals.trialing} />
            {/* The state non-payment used to end in; no business comes into it any more. */}
            {totals.downgraded > 0 ? <Stat label={t("adminBilling.statDowngraded", locale)} value={totals.downgraded} tone="overdue" /> : null}
          </StatGrid> : null}
          <section className="flex flex-col gap-3">
            <ListHeading count={real.length}>{t("adminBilling.listTitle", locale)}</ListHeading>
            {all.length > 8 || wanted ? (
              <FilterBar
                path="/admin/billing" search={wanted ? new URLSearchParams({ q: wanted }).toString() : ""} groups={[]}
                filtersLabel={t("filters.filters", locale)} clearLabel={t("filters.clear", locale)}
                searchField={{ label: t("adminBilling.findCustomer", locale), clearLabel: t("common.clearSearch", locale) }}
              />
            ) : null}
            {shown.length === 0 ? (
              <NoMatches title={t("empty.noMatchTitle", locale)} hint={t("empty.noMatchHint", locale)} clearHref="/admin/billing" clearLabel={t("empty.clearFilters", locale)} />
            ) : real.length > 0 ? <RowList>{real.map(row)}</RowList>
              : <p className="text-sm text-ink-muted">{t(wanted ? "empty.noMatchTitle" : "adminBilling.listNoneReal", locale)}</p>}
          </section>
        </>
      )}

      {elsewhere.length > 0 ? (
        <section className="flex flex-col gap-3">
          <ListHeading count={elsewhere.length}>{t("adminBilling.elsewhereTitle", locale)}</ListHeading>
          <RowList>
            {elsewhere.map((farm) => {
              const main = farm.billed_through ? names.get(farm.billed_through) : null;
              return (
                <LinkRow
                  key={farm.id} href={`/admin/billing?farm=${farm.id}`} title={farm.name}
                  sub={farm.billed_through ? (main ? fill(t("adminBilling.throughLine", locale), { name: main }) : t("adminHome.billedThrough", locale)) : t("adminBilling.notCharged", locale)}
                />
              );
            })}
          </RowList>
        </section>
      ) : null}

      {test.length > 0 ? (
        <section className="flex flex-col gap-3">
          <ListHeading count={test.length}>{t("adminBilling.testGroup", locale)}</ListHeading>
          <p className="text-sm text-ink-muted">{t("adminBilling.testGroupLead", locale)}</p>
          <RowList>{test.map(row)}</RowList>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <ListHeading>{t("adminBilling.setupTitle", locale)}</ListHeading>
        <DisclosureList>
          <PriceList prices={prices} vatRegistered={settings?.vat_registered ?? false} locale={locale} />

          {/* What customers see beside their invoice number on the payment page (20261105100000). */}
          <Disclosure summary={t("adminBilling.eftTitle", locale)} meta={t(eft ? "adminBilling.eftSet" : "adminBilling.eftNotSet", locale)}>
            <p className="max-w-prose whitespace-pre-line text-sm text-ink">{eft || t("adminBilling.eftNone", locale)}</p>
            <div className="mt-4">
              <DialogForm
                trigger={t("common.edit", locale)} triggerVariant="secondary" triggerSize="sm" title={t("adminBilling.eftTitle", locale)}
                description={t("adminBilling.eftHint", locale)} closeLabel={t("ui.close", locale)} size="md"
              >
                <form action={adminSetEftDetails}>
                  <DialogFields columns={1}>
                    <TextareaField id="eft_instructions" name="eft_instructions" label={t("adminBilling.eftTitle", locale)} defaultValue={eft ?? ""} rows={5} maxLength={1000} />
                  </DialogFields>
                  <DialogActions cancelLabel={t("common.cancel", locale)}>
                    <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
                  </DialogActions>
                </form>
              </DialogForm>
            </div>
          </Disclosure>

          {/* Read only on purpose: a box beside these invites a change nobody reviewed. They are changed in the database,
              and the audit log keeps who did it. */}
          {settings ? (
            <Disclosure
              summary={t("adminBilling.dunningTitle", locale)}
              meta={graceDays != null ? fill(t("adminBilling.dunningMeta", locale), { days: num(graceDays) }) : undefined}
            >
              <FactList>
                <Fact
                  wide label={t("adminBilling.dunningDue", locale)}
                  value={(settings.payment_terms_days ?? 0) > 0 ? fill(t("adminBilling.dunningDueValue", locale), { days: num(settings.payment_terms_days ?? 0) }) : t("adminBilling.dunningDueNow", locale)}
                />
                <Fact
                  wide label={t("adminBilling.dunningRetries", locale)}
                  value={settings.retry_offsets_days?.length ? fill(t("adminBilling.dunningRetriesValue", locale), { days: settings.retry_offsets_days.join(", ") }) : t("adminBilling.dunningRetriesNone", locale)}
                />
                {graceDays != null ? (
                  <Fact wide label={t("adminBilling.dunningGrace", locale)} value={fill(t("adminBilling.dunningGraceValue", locale), { days: num(graceDays) })} />
                ) : null}
                <Fact wide label={t("adminBilling.dunningThen", locale)} value={t("adminBilling.dunningThenValue", locale)} />
              </FactList>
              <p className="mt-3 max-w-prose text-sm text-ink-muted">{t("adminBilling.dunningNote", locale)}</p>
              <Link href="/admin/retention" className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-4" })}>{t("adminBilling.dunningSchedule", locale)}</Link>
            </Disclosure>
          ) : null}

          <Disclosure
            summary={t("adminBilling.switchTitle", locale)}
            meta={t(cards === "on" ? "adminBilling.switchMetaOn" : cards === "test" ? "adminBilling.switchMetaTest" : "adminBilling.switchMetaOff", locale)}
          >
            <FactList>
              <Fact
                label={t("adminBilling.switchProvider", locale)}
                value={t(billingProvider() !== "paystack" ? "adminBilling.switchProviderNone" : billingConfigured() ? "adminBilling.switchProviderPaystack" : "adminBilling.switchProviderConfigured", locale)}
              />
              <Fact label={t("adminBilling.switchCharging", locale)} value={t(chargingEnabled() ? "adminBilling.switchChargingOn" : "adminBilling.switchChargingOff", locale)} />
              <Fact
                label={t("adminBilling.switchKey", locale)}
                value={t(keyMode === "live" ? "adminBilling.switchKeyLive" : keyMode === "test" ? "adminBilling.switchKeyTest" : keyMode === "unknown" ? "adminBilling.switchKeyUnknown" : "adminBilling.switchKeyNone", locale)}
              />
            </FactList>
            <p className="mt-3 max-w-prose text-sm text-ink-muted">{t("adminBilling.switchNote", locale)}</p>
          </Disclosure>

          {/* The address of a link here is the card at the top when something is wrong, and this fold when nothing is. */}
          <Disclosure
            id={trouble.length > 0 ? undefined : "jobs"} summary={t("adminBilling.cronTitle", locale)} defaultOpen={sp.show === "jobs" && trouble.length === 0}
            meta={trouble.length > 0 ? fill(t("adminHome.jobsFailing", locale), { n: num(trouble.length) }) : jobs.length > 0 ? t("adminBilling.cronOk", locale) : undefined}
          >
            {jobs.length > 0
              ? <RowList bleed><JobRows jobs={jobs} locale={locale} /></RowList>
              // A new deployment has not had a night yet.
              : <p className="text-sm text-ink-muted">{t("adminBilling.cronNone", locale)}</p>}
          </Disclosure>
        </DisclosureList>
      </section>
    </PageContainer>
  );
}

type Bill = Pick<InvoiceRow, "id" | "farm_id" | "status" | "total_incl_cents" | "amount_paid_cents" | "due_on">;

/** One customer: what they are on, what they owe, and the next day that matters. */
function CustomerRow({ row, owed, late, locale }: { row: AdminBillingRow; owed: Owed | null; late: boolean; locale: Lang }) {
  const { sub, farm } = row;
  const exempt = farm?.billing_exempt === true;
  const day = (on: string) => shortDate(on, locale);
  const say = (key: string, on: string | null) => (on ? fill(t(key, locale), { date: day(on) }) : null);
  const plan = row.diverged
    ? fill(t("adminBilling.divergedLine", locale), { bought: t(`plan.${sub.plan}`, locale), now: t(`plan.${row.effectivePlan}`, locale) })
    : t(`plan.${sub.plan}`, locale);
  const used = num(farm?.asset_count ?? 0);
  const declined = sub.failed_attempt_count > 0 && sub.last_failure_at
    ? fill(t(sub.failed_attempt_count === 1 ? "adminBilling.rowFailedOne" : "adminBilling.rowFailedMany", locale), { n: num(sub.failed_attempt_count), date: day(sub.last_failure_at) })
    : null;
  const when = owed ? say(late ? "adminBilling.rowWasDue" : "adminBilling.rowDue", owed.due)
    : sub.status === "cancelled" ? say("adminBilling.rowEnded", sub.ended_on ?? sub.current_period_end)
      : sub.status === "non_renewing" || sub.cancel_at_period_end ? say("adminBilling.rowEnds", sub.ended_on ?? sub.current_period_end)
        : exempt ? null
          : sub.status === "trialing" ? say("adminBilling.rowTrial", sub.trial_ends_on)
            : say("adminBilling.rowNext", sub.next_billing_on);
  const look = billingLook(SUBSCRIPTION_LOOK, sub.status);
  return (
    <LinkRow
      href={`/admin/billing?farm=${sub.farm_id}`} title={farm?.name ?? t("ui.none", locale)}
      sub={[
        plan, t(sub.billing_period === "annual" ? "signup.annual" : "signup.monthly", locale),
        sub.asset_quota != null ? fill(t("billing.spacesInUse", locale), { used, quota: num(sub.asset_quota) }) : countLabel(farm?.asset_count ?? 0, "adminBilling.startOneVehicle", "adminBilling.startVehicles", locale),
      ].join(" · ")}
      figure={owed ? <span className={late ? "text-status-overdue" : undefined}>{rands(owed.cents)}</span> : undefined}
      figureNote={owed ? t("adminBilling.owed", locale) : undefined}
      badges={
        <>
          {sub.status !== "active" ? <StatusBadge label={enumLabel("billingSubStatus", sub.status, locale)} tone={look.tone} shape={look.shape} /> : null}
          {exempt ? <StatusBadge label={t("adminBilling.notCharged", locale)} tone="neutral" shape="dash" /> : null}
        </>
      }
      meta={[when, declined].filter(Boolean).join(" · ") || undefined}
    />
  );
}

/** Somebody who asked for a price at sign-up: what they want, a way to answer, and where it stands. */
function QuoteRow({ request: r, locale }: { request: QuoteRequest; locale: Lang }) {
  const wants = [
    fill(t("adminBilling.quoteSpaces", locale), { n: num(r.full_spaces) }),
    r.equipment > 0 ? fill(t("adminBilling.quoteEquipment", locale), { n: num(r.equipment) }) : null,
    t(`plan.${r.plan}`, locale), t(r.billing_period === "annual" ? "signup.annual" : "signup.monthly", locale),
  ].filter(Boolean).join(" · ");
  return (
    <DialogRow
      title={r.business_name} sub={wants} closeLabel={t("ui.close", locale)} dialogTitle={r.business_name}
      badges={r.status === "new" ? undefined : <StatusBadge label={t(`adminBilling.quoteStatus.${r.status}`, locale)} tone={r.status === "closed" ? "neutral" : "info"} shape={r.status === "contacted" ? "half" : "check"} />}
      meta={fill(t("adminBilling.quoteAsked", locale), { when: whenText(r.created_at, locale) })}
    >
      <FactList>
        <Fact wide label={t("adminBilling.quoteWants", locale)} value={wants} />
        <Fact wide label={t("adminBilling.quoteWho", locale)} value={r.name} hint={<EmailText value={r.email} />} />
        <Fact label={t("adminBilling.quoteWhen", locale)} value={shortDate(r.created_at, locale)} />
      </FactList>
      {r.message ? (
        <div className="mt-3">
          <p className="text-sm text-ink-muted">{t("adminBilling.quoteWrote", locale)}</p>
          <p className="mt-0.5 whitespace-pre-line text-sm text-ink">{r.message}</p>
        </div>
      ) : null}
      <div className="mt-4"><ContactButtons name={r.name} email={r.email} subject={t("adminBilling.quoteEmailSubject", locale)} locale={locale} /></div>
      <form action={adminUpdateQuoteRequest} className="mt-5 border-t border-edge-soft pt-4">
        <input type="hidden" name="quote_request" value={r.id} />
        <DialogFields columns={1}>
          <SelectField id={`quote-${r.id}`} name="status" label={t("adminBilling.quoteStatusField", locale)} hint={t("adminBilling.quoteStatusHint", locale)} defaultValue={r.status}>
            {QUOTE_STATUSES.map((s) => <option key={s} value={s}>{t(`adminBilling.quoteStatus.${s}`, locale)}</option>)}
          </SelectField>
        </DialogFields>
        <DialogActions cancelLabel={t("common.cancel", locale)}>
          <SubmitButton variant="primary">{t("common.save", locale)}</SubmitButton>
        </DialogActions>
      </form>
    </DialogRow>
  );
}

function JobRows({ jobs, locale }: { jobs: JobHealth[]; locale: Lang }) {
  return jobs.map((job) => {
    const standing = jobStanding(job);
    const failed = job.failures_7d + job.unfinished_7d;
    return (
      <LinkRow
        key={job.route} title={jobName(job.route, locale)}
        sub={job.last_started_at ? fill(t("adminBilling.cronLine", locale), { when: whenText(job.last_started_at, locale) }) : t("adminBilling.cronNone", locale)}
        meta={job.runs_7d > 0 ? fill(t(`adminBilling.cronWeek${job.runs_7d === 1 ? "One" : ""}${failed > 0 ? "Failed" : ""}`, locale), { n: num(job.runs_7d), failed: num(failed) }) : undefined}
        badges={
          <StatusBadge
            label={t(standing === "ok" ? "adminBilling.cronOk" : standing === "late" ? "adminBilling.cronLate" : standing === "hung" ? "adminBilling.cronHung" : "adminBilling.cronFailed", locale)}
            {...JOB_LOOK[standing]}
          />
        }
      />
    );
  });
}

/** What a vehicle costs on each plan now, and the lists earlier customers are still on. */
function PriceList({ prices, vatRegistered, locale }: { prices: PriceRow[]; vatRegistered: boolean; locale: Lang }) {
  const now = PLANS.map((plan) => ({ plan, month: activePrice(prices, plan, "monthly"), year: activePrice(prices, plan, "annual") })).filter((p) => p.month || p.year);
  const live = new Set(now.flatMap((p) => [p.month?.id, p.year?.id]));
  const first = now[0]?.month ?? now[0]?.year ?? null;
  const priced = anyActivePrice(prices);
  const year = now[0]?.year ?? null;
  const earlier = new Map<string, PriceRow[]>();
  for (const p of prices) if (!live.has(p.id)) earlier.set(p.version_label, [...(earlier.get(p.version_label) ?? []), p]);
  return (
    <Disclosure
      summary={t("adminBilling.priceTitle", locale)} defaultOpen={!priced}
      meta={first?.effective_from ? fill(t("adminBilling.priceFrom", locale), { date: shortDate(first.effective_from, locale) }) : undefined}
    >
      {priced ? (
        <>
          <PriceTable rows={now} locale={locale} />
          <div className="mt-3 flex max-w-prose flex-col gap-1.5 text-sm text-ink-muted">
            {(first?.min_billed_slots ?? 0) > 0 ? <p>{fill(t("adminBilling.priceAtLeast", locale), { n: num(first?.min_billed_slots ?? 0) })}</p> : null}
            {first?.equipment_period_incl_cents != null && year?.equipment_period_incl_cents != null ? (
              <p>{fill(t("adminBilling.priceExtra", locale), { month: rands(first.equipment_period_incl_cents), year: rands(year.equipment_period_incl_cents) })}</p>
            ) : null}
            <p>{t(vatRegistered ? "adminBilling.priceInclusive" : "adminBilling.noVatNote", locale)}</p>
          </div>
        </>
      ) : (
        <div className="rounded-xl bg-callout-warn-bg px-3 py-2.5 text-callout-warn-ink">
          <p className="font-semibold">{t("adminBilling.priceNoneTitle", locale)}</p>
          <p className="mt-0.5 text-sm">{t("adminBilling.priceNoneBody", locale)}</p>
        </div>
      )}
      {earlier.size > 0 ? (
        <Disclosure variant="inline" summary={t("adminBilling.priceOld", locale)} meta={num(earlier.size)} className="mt-4">
          <p className="text-sm text-ink-muted">{t("adminBilling.priceOldLead", locale)}</p>
          {[...earlier].map(([version, rows]) => {
            const from = rows[0]?.effective_from;
            const to = rows[0]?.effective_to;
            return (
              <div key={version} className="mt-4">
                <h3 className="text-sm font-semibold text-ink">{version}</h3>
                {from ? <p className="mb-2 text-sm text-ink-muted">{to ? t("books.range", locale).replace("{from}", shortDate(from, locale)).replace("{to}", shortDate(to, locale)) : fill(t("adminBilling.priceFrom", locale), { date: shortDate(from, locale) })}</p> : null}
                <PriceTable
                  rows={PLANS.map((plan) => ({ plan, month: rows.find((p) => p.plan === plan && p.billing_period === "monthly") ?? null, year: rows.find((p) => p.plan === plan && p.billing_period === "annual") ?? null })).filter((p) => p.month || p.year)}
                  locale={locale}
                />
              </div>
            );
          })}
        </Disclosure>
      ) : null}
    </Disclosure>
  );
}

function PriceTable({ rows, locale }: { rows: { plan: string; month: PriceRow | null; year: PriceRow | null }[]; locale: Lang }) {
  const amount = (price: PriceRow | null) => {
    const cents = spacePeriodCents(price);
    return price ? (cents == null ? t("adminBilling.priceOnApplication", locale) : rands(cents)) : "-";
  };
  return (
    <Table stacked>
      <Thead>
        <Tr>
          <Th>{t("adminBilling.colPlan", locale)}</Th>
          <Th className="text-right">{t("adminBilling.priceMonth", locale)}</Th>
          <Th className="text-right">{t("adminBilling.priceYear", locale)}</Th>
          <Th className="text-right">{t("adminBilling.priceEquipment", locale)}</Th>
        </Tr>
      </Thead>
      <Tbody>
        {rows.map(({ plan, month, year }) => (
          <Tr key={plan}>
            <Th scope="row">{t(`plan.${plan}`, locale)}</Th>
            <Td label={t("adminBilling.priceMonth", locale)} className="text-right tabular-nums">{amount(month)}</Td>
            <Td label={t("adminBilling.priceYear", locale)} className="text-right tabular-nums">{amount(year)}</Td>
            <Td label={t("adminBilling.priceEquipment", locale)} className="text-right tabular-nums">{num((month ?? year)?.equipment_included ?? 0)}</Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}
