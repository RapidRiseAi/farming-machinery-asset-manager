import Link from "next/link";

import { AccountNotice } from "@/components/billing/account-notice";
import { ChangeReview, PendingChanges } from "@/components/billing/change-review";
import { InvoiceList } from "@/components/billing/invoice-list";
import { PayCard, type BilledThrough } from "@/components/billing/pay-card";
import { PlanCard } from "@/components/billing/plan-card";
import { SavedMessage } from "@/components/billing/saved-message";
import { ServicesCard } from "@/components/billing/services-card";
import { StorageCard } from "@/components/billing/storage-card";
import { TestBanner } from "@/components/billing/test-banner";
import { GoToLinks } from "@/components/ui/action-bar";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { GetStarted } from "@/components/ui/empty-state";
import { Flash } from "@/components/ui/flash";
import { AdminIcon, LockIcon } from "@/components/ui/icons";
import { NextSteps } from "@/components/ui/next-steps";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { currentFarmId, effectiveFarmRole, requireRole } from "@/lib/auth";
import { rapidRiseEft } from "@/lib/billing/eft";
import { farmLifecycle } from "@/lib/billing/service";
import { readUpcoming } from "@/lib/billing/upcoming";
import {
  ATTEMPT_COLUMNS, FARM_BILLING_COLUMNS, INVOICE_COLUMNS, PAYMENT_COLUMNS, PAYMENT_METHOD_COLUMNS, PRICE_COLUMNS,
  QUOTE_COLUMNS, SETTINGS_COLUMNS, SUBSCRIPTION_COLUMNS,
  activePrice, assetBreakdown, billedUnits, cardExpiryState, chargeSummary, payableInvoice, planChoices, primaryCard,
  retryOffer, savedNotice, subscriptionPrice, upcomingBill,
  type AttemptRow, type BillingSettingsRow, type FarmBillingRow, type InvoiceRow,
  type PaymentMethodRow, type PaymentRow, type PriceRow, type QuoteRow, type SubscriptionRow,
} from "@/lib/billing/view";
import type { BillingPeriod } from "@/lib/entitlements";
import { errorMessage } from "@/lib/errors";
import { fill } from "@/lib/fill";
import { shortDate, todayLocal } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

// A "use server" module is the only place a server action may live: imported, never declared again here.
import {
  acceptChange, cancelChange, cancelSubscription, payChange, removePaymentMethod, replacePaymentMethod, requestChange,
  resumeBilling, retryPayment, saveStorageAuto, startCheckout,
} from "./actions";
import { acceptAgreement, acceptServiceOrder } from "./service-actions";

export const dynamic = "force-dynamic";

/**
 * What FLEETWISE costs this farm, how it gets paid, and every bill and receipt.
 *
 * == WHO MAY OPEN IT ==========================================================
 * The owner and Rapid Rise, and nobody else. `requireRole` bounces everyone else to
 * their OWN home rather than to `/dashboard`, which for a driver is the owner's money
 * page. This is a route-level denial, not a hidden nav item: RLS refuses the rows too
 * (`app.is_farm_billing_admin`), so a manager typing the URL gets neither the screen nor
 * the data behind it.
 *
 * == THE ONE THING THIS SCREEN MUST NOT DO ====================================
 * Show a price that is not the farm's. A farm is billed at ITS price (its pin, its last
 * invoice, then today's list: `subscriptionPrice`, the mirror of
 * `app.billing_price_for_subscription`), and since the November 2026 list a farm on the
 * launch list and a new one pay different figures for the same plan. A plan can also
 * have no price at all (Done-For-You is quoted), and with no price row the invoice
 * generator raises nothing.
 *
 * A screen that quietly rendered R0,00 for no price would be stating a price, and R0,00 is the
 * one wrong price a customer would never think to question. So the estimate arrives as a
 * DISCRIMINATED UNION (`Estimate` in `lib/billing/view.ts`) with an explicit `unpriced`
 * case, and this page renders words for it: your plan is on, nothing is being charged, a
 * price will be confirmed, and you will be asked for a card before anything is taken.
 * The moment a price is activated the same code path renders the real figure, no edit
 * here, no deploy.
 *
 * == VAT ======================================================================
 * Rapid Rise is not VAT-registered, and `app.billing_force_vat_rate` pins every invoice's
 * rate to zero while that holds. So no VAT line appears and nothing is ever headed "Tax
 * invoice" (VAT Act s20(4) reserves that for a registered vendor). The arithmetic is
 * built in full behind `showsVat()`, so registering later is a flag flip that restates
 * no historical bill.
 *
 * == THE CREDENTIAL RULE ======================================================
 * `billing_payment_methods.authorization_code` is a Paystack charging credential and is
 * not granted to `authenticated` at the COLUMN level. `select=*` on that table returns a
 * permission error, which is intended, and would also be a 500 on a farmer's screen. So
 * the columns are enumerated once in `view.ts` and spread here. Note the query does NOT
 * filter on `deleted_at` either: that column is not granted, and a WHERE clause needs
 * SELECT privilege on what it names. The RLS policy already excludes deleted rows.
 *
 * == THE STRESSED READER ======================================================
 * `past_due`, `grace` and `downgraded` are written as a person would say them: what
 * happened, what to do about it, and, every time, without exception, that NOTHING HAS
 * BEEN DELETED. A farmer reading this screen is already worried, and a dunning notice
 * would be the wrong genre for a message whose real content is "your data is fine".
 */
export default async function BillingPage({ searchParams }: {
  searchParams: Promise<{
    error?: string;
    saved?: string;
    checkout?: string;
    /** A priced change (billing_change_quotes.id) to review before it is accepted. */
    quote?: string;
    /** "plan" or "slots" opens that pop-up. Never itself changes anything. */
    manage?: string;
  }>;
}) {
  const profile = await requireRole(["owner", "rr_admin"]);
  const locale = profile.lang;
  const sp = await searchParams;
  const admin = profile.role === "rr_admin";

  // rr_admin has no farm of its own; in support mode `currentFarmId` narrows to the
  // customer being helped, which is exactly the farm whose bill should be on screen.
  const farmId = admin ? await currentFarmId(profile) : profile.farm_id;

  // A test account is told it pays with test cards where it pays, not on every screen
  // (review 16 Dec 2026: the demo farms are test accounts that never pay).
  const header = (
    <>
      {profile.is_test ? <TestBanner locale={locale} /> : null}
      <PageHeader title={t("billing.title", locale)} lead={t("billing.lead", locale)} infoKey="billing" locale={locale} />
    </>
  );

  if (!farmId) {
    return (
      <PageContainer>
        {header}
        <GetStarted
          icon={<AdminIcon />} title={t("billing.noFarmTitle", locale)} hint={t("billing.noFarmBody", locale)}
          action={admin ? <Link href="/admin/billing" className={buttonVariants({ variant: "primary" })}>{t("billing.noFarmCta", locale)}</Link> : undefined}
        />
      </PageContainer>
    );
  }

  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("farms").select(FARM_BILLING_COLUMNS).eq("id", farmId).maybeSingle(),
    // The primary key is a uuid; the one-row invariant lives on `singleton`, so this is
    // the only correct way to address the row.
    supabase.from("billing_settings").select(SETTINGS_COLUMNS).eq("singleton", true).maybeSingle(),
    supabase.from("billing_subscriptions").select(SUBSCRIPTION_COLUMNS).eq("farm_id", farmId).is("deleted_at", null).maybeSingle(),
    // Every generation, retired ones too: a farm still on the launch list is priced from
    // its own row (subscriptionPrice), not today's.
    supabase.from("billing_price_versions").select(PRICE_COLUMNS),
    supabase.from("machines").select("status, profile").eq("farm_id", farmId).is("deleted_at", null),
    supabase.from("billing_invoices").select(INVOICE_COLUMNS).eq("farm_id", farmId).is("deleted_at", null)
      .order("period_start", { ascending: false }).limit(24),
    supabase.from("billing_payments").select(PAYMENT_COLUMNS).eq("farm_id", farmId).is("deleted_at", null)
      .order("paid_at", { ascending: false }).limit(48),
    supabase.from("billing_payment_attempts").select(ATTEMPT_COLUMNS).eq("farm_id", farmId)
      .order("requested_at", { ascending: false }).limit(24),
    // NEVER `*`, and never a filter on `deleted_at`, see the credential note above.
    supabase.from("billing_payment_methods").select(PAYMENT_METHOD_COLUMNS).eq("farm_id", farmId),
  ]);
  // Every read or none: with a failed read the "payment settling" state vanished and Pay
  // was offered while a payment was in flight; the subscribe offer showed to a subscriber.
  mustAll(results, "billing:page");
  const [
    { data: farmData }, { data: settingsData }, { data: subData }, { data: priceData }, { data: machineData },
    { data: invoiceData }, { data: paymentData }, { data: attemptData }, { data: methodData },
  ] = results;

  const farm = (farmData as FarmBillingRow | null) ?? null;
  const settings = (settingsData as BillingSettingsRow | null) ?? null;
  const sub = (subData as SubscriptionRow | null) ?? null;
  const prices = (priceData as PriceRow[] | null) ?? [];
  // Full spaces and support equipment are counted apart (20261114090300), as the invoice run does.
  const machines = (machineData as { status: string; profile?: string | null }[] | null) ?? [];
  const assets = assetBreakdown(machines.filter((m) => m.profile !== "equipment").map((m) => m.status));
  const ownEquipment = machines.filter((m) => m.profile === "equipment" && m.status !== "retired" && m.status !== "sold").length;
  const invoices = (invoiceData as InvoiceRow[] | null) ?? [];
  const payments = (paymentData as PaymentRow[] | null) ?? [];
  const attempts = (attemptData as AttemptRow[] | null) ?? [];
  const methods = (methodData as PaymentMethodRow[] | null) ?? [];

  // Everything that depends on which subscription it is.
  //
  // The quotes are read through the owner's own session (RLS: the payer and Rapid Rise only). A change is priced by
  // `requestChange` and kept as a quote with the basis it was priced on; the review sends its amounts back, so the
  // engine refuses a price that moved instead of charging it.
  const mainFarm = farm?.billed_through ?? null;
  const [waitingRead, askedRead, life, { credit, storage, rewardBps, agreement, capacity }, mainRead, mainRole] = await Promise.all([
    sub ? supabase.from("billing_change_quotes").select(QUOTE_COLUMNS).eq("subscription_id", sub.id)
      .in("status", ["awaiting_payment", "scheduled"]).order("created_at", { ascending: false }).limit(20) : null,
    sub && isUuid(sp.quote ?? "")
      ? supabase.from("billing_change_quotes").select(QUOTE_COLUMNS).eq("id", sp.quote as string).eq("subscription_id", sub.id).maybeSingle() : null,
    // A payment late (20261115120000): the seven days of grace, said with the amount and the date.
    sub ? farmLifecycle(supabase, farmId) : null,
    // What goes on the next bill besides the plan. The storage card is left out when its part cannot be read.
    readUpcoming(supabase, farmId, sub, mainFarm),
    mainFarm ? supabase.from("farms").select("id, name").eq("id", mainFarm).maybeSingle() : null,
    mainFarm && !admin ? effectiveFarmRole(mainFarm, profile) : null,
  ]);
  const waiting = (waitingRead ? must(waitingRead, "billing:quotes") as QuoteRow[] | null : null) ?? [];
  const asked = (askedRead ? must(askedRead, "billing:quote") as QuoteRow | null : null) ?? null;
  const main = (mainRead ? soft(mainRead, "billing:through") as { id: string; name: string } | null : null) ?? null;
  const through: BilledThrough | null = mainFarm && !sub
    ? { id: mainFarm, name: main?.name ?? null, open: admin ? "admin" : mainRole === "owner" ? "switch" : null }
    : null;

  const today = todayLocal();
  const vatRegistered = settings?.vat_registered ?? false;
  const used = capacity?.full?.active ?? assets.billable;
  const equipment = capacity?.equipment?.active ?? ownEquipment;

  // The COMMERCIAL plan (what they bought) drives the price lookup; `farms.plan` is the
  // EFFECTIVE plan and may be lower while a payment is outstanding. Pricing a downgraded
  // farm off its reduced plan would quietly change what they are billed for missing a
  // payment, which is not what a downgrade is.
  const plan = sub?.plan ?? farm?.plan ?? "essential";
  const period: BillingPeriod = (sub?.billing_period ?? farm?.billing_period) === "annual" ? "annual" : "monthly";
  // The price THIS farm is billed at (its pin, its last invoice, then today's list), as
  // app.billing_price_for_subscription resolves it. With no subscription yet, today's list.
  const price = sub ? subscriptionPrice(sub, prices, invoices) : activePrice(prices, plan, period);
  const choices = planChoices({ sub, plan, period, price, prices, units: billedUnits(sub, used), equipmentInUse: equipment });

  // A screen and the engine disagreeing about a price is the mistake that quoted a production farm R0,00 against a real
  // R750,00 invoice, so it is worked out in one place for this page and for Rapid Rise's.
  const exempt = farm?.billing_exempt === true;
  const { terms, estimate, next, bill } = upcomingBill({
    sub, listPrice: price, prices, invoices, counted: used, equipment, agreement, vatRegistered, exempt, rewardBps,
    storageCents: storage?.money?.next_monthly_cents ?? 0, creditCents: credit,
  });

  // What can be paid now: exactly what the Pay button would charge, or a payment that is still out.
  const offer = retryOffer(payableInvoice(invoices, payments), attempts);
  const card = primaryCard(methods);
  // Only the subscription's own card is ever charged by itself.
  const autoCard = methods.find((m) => m.id === sub?.default_payment_method_id && m.status === "active" && m.reusable) ?? null;
  // Only with a bill to pay, so the invoice number can be the reference, and never while a
  // card payment is in flight, which could end in paying it twice.
  const eft = !profile.is_test && offer.kind === "offer" ? await rapidRiseEft(supabase) : null;

  const endsOn = sub?.ended_on ?? sub?.current_period_end ?? null;
  const ends = endsOn ? shortDate(endsOn, locale) : t("ui.none", locale);
  // Not on a paused, unpaid or ended subscription: the engine refuses changes there.
  const canChange = !!sub && !["suspended", "pending", "cancelled"].includes(sub.status);
  // Not for a sign-up that has not paid (review round 5, finding money-8): setCancellation
  // refuses it, since an unpaid subscription closes by itself.
  const cancellable = !!sub && !["cancelled", "non_renewing", "pending"].includes(sub.status) && !sub.cancel_at_period_end;
  const paid = sp.checkout === "paid";

  return (
    <PageContainer>
      {header}

      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      {/* `savedNotice` says WHICH of several things happened, charged now or only being checked. A confirmation clears
          itself as a toast; anything that must stay, "checking" above all, stays as a banner. */}
      <SavedMessage notice={savedNotice(sp.saved)} locale={locale} />
      {/* Back from Paystack. "Pending" has its own sentence: it is the ordinary case where the webhook is a second behind
          the browser, and telling somebody their payment failed while it is in flight makes them pay twice. */}
      {paid ? <Flash inline tone="success" message={t("billing.checkoutPaid", locale)} /> : null}
      {sp.checkout === "pending" ? <Flash tone="info" message={t("billing.checkoutPending", locale)} /> : null}
      {sp.checkout === "failed" ? <Flash tone="error" message={t("billing.checkoutFailed", locale)} /> : null}
      {sp.checkout === "unknown" ? <Flash tone="warning" message={t("billing.checkoutUnknown", locale)} /> : null}
      {/* A business that has just paid has no vehicles yet, and nothing else here points at adding one. */}
      {paid && assets.total === 0 ? (
        <Card data-span="full">
          <CardHeader><CardTitle>{t("billing.nextStepsTitle", locale)}</CardTitle></CardHeader>
          <p className="mb-4 text-sm text-ink-muted">{t("billing.nextStepsBody", locale)}</p>
          <NextSteps>
            <Link href="/machines/new" className={buttonVariants({ variant: "primary" })}>{t("billing.nextStepsAdd", locale)}</Link>
            <Link href="/onboarding" className={buttonVariants({ variant: "secondary" })}>{t("billing.nextStepsChecklist", locale)}</Link>
          </NextSteps>
        </Card>
      ) : null}

      <AccountNotice sub={sub} life={life} endsOn={endsOn} resume={resumeBilling} locale={locale} />
      {asked && sub && ["quoted", "expired", "superseded"].includes(asked.status) ? (
        <ChangeReview quote={asked} sub={sub} locale={locale} accept={acceptChange} />
      ) : null}
      {sub ? <PendingChanges quotes={waiting} sub={sub} locale={locale} pay={payChange} cancel={cancelChange} /> : null}

      <PayCard
        sub={sub} next={next} charge={chargeSummary(next, estimate, offer, bill?.payCents)} offer={offer} estimate={estimate} bill={bill}
        terms={terms} credit={credit} exempt={exempt} through={through} vatRegistered={vatRegistered}
        termsDays={settings?.payment_terms_days ?? 0} storageBlocks={storage?.next.blocks ?? 0}
        card={card} autoCard={autoCard} expiry={cardExpiryState(card, sub, today)} eft={eft} today={today}
        checkout={startCheckout} retry={retryPayment} replace={replacePaymentMethod} remove={removePaymentMethod} locale={locale}
      />

      {through ? null : (
        <PlanCard
          data-span="half" sub={sub} plan={plan} period={period} effectivePlan={farm?.plan ?? null} price={price}
          used={used} own={assets.billable} equipment={equipment} choices={choices}
          open={sp.manage === "plan" || sp.manage === "slots" ? sp.manage : null}
          waiting={waiting} canChange={canChange} admin={admin} farmId={farmId} request={requestChange} locale={locale}
        />
      )}
      {storage ? <StorageCard data-span="half" status={storage} locale={locale} canChange={canChange} request={requestChange} saveAuto={saveStorageAuto} /> : null}
      {through && invoices.length === 0 ? null : (
        <InvoiceList data-span="half" invoices={invoices} payments={payments} noAddress={!farm?.billing_address} today={today} locale={locale} />
      )}
      <ServicesCard data-span="half" farmId={farmId} locale={locale} canAccept={!admin} acceptAgreement={acceptAgreement} acceptOrder={acceptServiceOrder} />

      {/* A paused farm is not cancelled until it has paid (review finding money-4): `setCancellation` refuses it, so the
          reason is said here instead of offering a dialog whose only answer is that refusal. Rapid Rise reads its own
          sentence: "contact Rapid Rise" told the support desk to contact itself (finding app-6). */}
      {cancellable && sub ? (
        <Disclosure summary={t("billing.cancelTitle", locale)}>
          {sub.status === "suspended" ? (
            <p className="text-sm text-ink-muted">{t(admin ? "billing.cancelSuspendedRr" : "billing.cancelSuspended", locale)}</p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <p className="text-sm text-ink-muted">{t("billing.cancelLead", locale)}</p>
              <ConfirmDialog
                action={cancelSubscription} triggerVariant="secondary" triggerLabel={t("billing.cancelTrigger", locale)} triggerIcon={<LockIcon />}
                title={t("billing.cancelDialogTitle", locale)} intro={fill(t("billing.cancelIntro", locale), { date: ends })}
                facts={[
                  { label: t("billing.cancelFactPlan", locale), value: t(`plan.${sub.plan}`, locale) },
                  { label: t("billing.cancelFactUntil", locale), value: ends },
                ]}
                consequencesTitle={t("billing.cancelWhatHappens", locale)}
                consequences={[
                  t("billing.cancelEffect1", locale),
                  fill(t("billing.cancelEffect2", locale), { date: ends }),
                  t("billing.cancelEffect3", locale),
                  // Decision 26: no automatic refund of unused time; requests are looked at
                  // one by one, and the law's own rights stand (flagged for legal review).
                  t("billing.cancelRefund", locale),
                ]}
                footnote={t("billing.cancelFootnote", locale)}
                confirmLabel={t("billing.cancelYes", locale)} cancelLabel={t("billing.cancelNo", locale)} closeLabel={t("ui.close", locale)}
              >
                <input type="hidden" name="farmId" value={farmId} />
                <input type="hidden" name="subscriptionId" value={sub.id} />
              </ConfirmDialog>
            </div>
          )}
        </Disclosure>
      ) : null}

      <GoToLinks
        label={t("goTo.label", locale)}
        links={[
          { href: "/settings?tab=business#set-billing", label: t("settings.billingSection", locale) },
          admin ? { href: "/admin/billing", label: t("billing.noFarmCta", locale) } : { href: "/help?from=/billing", label: t("help.title", locale) },
        ]}
      />
    </PageContainer>
  );
}
