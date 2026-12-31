import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { InvoiceList } from "@/components/billing/invoice-list";
import { SavedMessage } from "@/components/billing/saved-message";
import { ActionMenu } from "@/components/ui/action-menu";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { Fact, FactList } from "@/components/ui/facts";
import { Flash } from "@/components/ui/flash";
import { WarningIcon } from "@/components/ui/icons";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { NewestRows } from "@/components/ui/newest-rows";
import { NextSteps } from "@/components/ui/next-steps";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Standing, type StandingLine } from "@/components/ui/standing";
import { chargingEnabled } from "@/lib/billing/config";
import { farmPaymentMode } from "@/lib/billing/routing";
import { farmLifecycle } from "@/lib/billing/service";
import { readUpcoming } from "@/lib/billing/upcoming";
import { ATTEMPT_COLUMNS, ATTEMPT_LOOK, FARM_BILLING_COLUMNS, INVOICE_COLUMNS, PAYMENT_COLUMNS, PAYMENT_METHOD_COLUMNS, PRICE_COLUMNS, SETTINGS_COLUMNS, SUBSCRIPTION_COLUMNS, SUBSCRIPTION_LOOK, activePrice, billingLook, cardExpiryState, offersKeepOpen, outstandingCents, payableInvoice, planDiverged, primaryCard, reconcileQueue, retryOffer, savedNotice, subscriptionPrice, upcomingBill, type AttemptRow, type BillingSettingsRow, type FarmBillingRow, type InvoiceRow, type PaymentMethodRow, type PaymentRow, type PriceRow, type SubscriptionRow, graceLastDay } from "@/lib/billing/view";
import { cardName, chargeAnswer } from "@/lib/billing/words";
import { shiftDay } from "@/lib/days";
import { errorMessage } from "@/lib/errors";
import { fill } from "@/lib/fill";
import { dateTime, enumLabel, num, shortDate, todayLocal, vatPercent } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { must, mustAll, soft } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import {
  AskProvider, ChangePlan, ChargeCard, InvoiceService, KeepOpen, RecordPayment, ReversePayment, StartSubscription, TheirPrice,
  type Service,
} from "./business-forms";

/** The bills of the subscription itself: only these are ever taken off a card by the nightly run. */
const CHARGED_BY_ITSELF = new Set(["period", "proration", "slots", "ai_usage"]);

/**
 * One customer's bill, for Rapid Rise (31 Dec 2026, open request 48): what they owe and what to do about it first, then
 * what they pay for, every bill, and what came in.
 *
 * This was a panel under the list of everybody else's subscriptions, seven screens down on a phone, with eight cards of
 * which four held a button and nothing else. What is owed stood in none of them: it had to be worked out from a table.
 *
 * The next bill comes from the same calculation as on the owner's own page (`upcomingBill`), so a support call never has
 * two amounts. Never readable here: a Paystack authorization code (withheld by a column grant), a checkout address, a raw
 * webhook (`ATTEMPT_COLUMNS` leaves them out). A billing page is exactly what ends up in a support screenshot.
 */
export async function OneBusiness({ farmId, error, saved, locale }: { farmId: string; error?: string; saved?: string; locale: Lang }) {
  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("farms").select(`${FARM_BILLING_COLUMNS}, is_test, suspended_for`).eq("id", farmId).maybeSingle(),
    supabase.from("billing_subscriptions").select(SUBSCRIPTION_COLUMNS)
      .eq("farm_id", farmId).is("deleted_at", null).order("created_at", { ascending: false }).limit(1),
    supabase.from("billing_settings").select(SETTINGS_COLUMNS).eq("singleton", true).maybeSingle(),
    supabase.from("billing_price_versions").select(PRICE_COLUMNS),
    supabase.from("billing_invoices").select(INVOICE_COLUMNS).eq("farm_id", farmId).is("deleted_at", null).order("period_start", { ascending: false }).limit(48),
    supabase.from("billing_payment_attempts").select(ATTEMPT_COLUMNS).eq("farm_id", farmId).order("requested_at", { ascending: false }).limit(12),
    supabase.from("billing_payments").select(PAYMENT_COLUMNS).eq("farm_id", farmId).is("deleted_at", null).order("paid_at", { ascending: false }).limit(96),
    supabase.from("billing_payment_methods").select(PAYMENT_METHOD_COLUMNS).eq("farm_id", farmId),
    supabase.from("farms").select("id, name").eq("billed_through", farmId).is("deleted_at", null).order("name").limit(50),
  ]);
  // All or nothing: a failed read of the attempts hid a charge without an answer and offered to take the money again.
  mustAll(results, "admin-billing:one");
  const farm = results[0].data as FarmBillingRow | null;
  if (!farm) notFound();
  const sub = ((results[1].data as SubscriptionRow[] | null) ?? [])[0] ?? null;
  const settings = results[2].data as BillingSettingsRow | null;
  const prices = (results[3].data as PriceRow[] | null) ?? [];
  const invoices = (results[4].data as InvoiceRow[] | null) ?? [];
  const attempts = (results[5].data as AttemptRow[] | null) ?? [];
  const payments = (results[6].data as PaymentRow[] | null) ?? [];
  const methods = (results[7].data as PaymentMethodRow[] | null) ?? [];
  const paysFor = (results[8].data as { id: string; name: string }[] | null) ?? [];

  const mainFarm = sub ? null : farm.billed_through ?? null;
  const [life, { credit, storage, rewardBps, agreement, capacity }, mainRead, catalogueRead, mode] = await Promise.all([
    sub ? farmLifecycle(supabase, farmId) : null,
    readUpcoming(supabase, farmId, sub, mainFarm),
    mainFarm ? supabase.from("farms").select("id, name").eq("id", mainFarm).maybeSingle() : null,
    // Priced per case only: the optional services with agreed rules are offered as orders the owner accepts first
    // (20261120100000), and QR kits are not offered until ready.
    supabase.from("billing_service_catalogue").select("code, name_en, name_af, unit_en, unit_af, unit_price_incl_cents")
      .eq("active", true).eq("pricing", "quoted").order("sort").limit(20),
    // A test business is charged through Paystack's test account, a customer through the live one.
    farmPaymentMode(createServiceClient(), farmId),
  ]);
  const main = (mainRead ? soft(mainRead, "admin-billing:through") as { id: string; name: string } | null : null) ?? null;
  const catalogue = (must(catalogueRead, "admin-billing:catalogue") as Service[] | null) ?? [];

  const today = todayLocal();
  const day = (on: string) => shortDate(on, locale);
  const exempt = farm.billing_exempt === true;
  const used = capacity?.full?.active ?? farm.asset_count;
  const equipment = capacity?.equipment?.active ?? 0;
  const plan = sub?.plan ?? farm.plan;
  const period = sub?.billing_period ?? farm.billing_period;
  const price = sub ? subscriptionPrice(sub, prices, invoices) : activePrice(prices, plan, period);
  const { estimate, next, bill, terms } = upcomingBill({
    sub, listPrice: price, prices, invoices, counted: used, equipment, agreement, vatRegistered: settings?.vat_registered ?? false, exempt, rewardBps,
    storageCents: storage?.money?.next_monthly_cents ?? 0, creditCents: credit,
  });

  // Every bill still open, a service's too: money for any of them can be recorded. One with money paid back on it stands
  // open again and is not owed (`payableInvoice`).
  const refunded = new Set(payments.filter((p) => p.amount_incl_cents < 0).map((p) => p.invoice_id));
  const open = invoices.filter((i) => i.status === "open" && outstandingCents(i) > 0 && !refunded.has(i.id))
    .sort((a, b) => (a.due_on ?? "9999-12-31").localeCompare(b.due_on ?? "9999-12-31"));
  const owedCents = open.reduce((sum, i) => sum + outstandingCents(i), 0);
  const offer = retryOffer(payableInvoice(invoices, payments), attempts);
  const card = primaryCard(methods);
  const autoCard = methods.find((m) => m.id === sub?.default_payment_method_id && m.status === "active" && m.reusable) ?? null;
  const expiry = cardExpiryState(card, sub, today);
  const shared = { farmId, farmName: farm.name, locale };
  const noAnswer = reconcileQueue(attempts);

  // == What to say about the card, in the one state it is in ==
  const cardLine = (due: string | null, byItself: boolean): StandingLine | null => {
    if (!sub) return null;
    if (!card) return { text: t("adminBilling.cardNone", locale) };
    const name = cardName(card, locale);
    if (expiry.kind === "expired") return { text: fill(t("adminBilling.cardExpired", locale), { card: name }), late: true };
    if (autoCard?.id !== card.id) return { text: fill(t("adminBilling.cardByHand", locale), { card: name }) };
    if (byItself && due && due >= today) return { text: fill(t("adminBilling.cardItself", locale), { card: name, date: day(due) }) };
    if (sub.next_retry_on && ["past_due", "grace"].includes(sub.status)) return { text: fill(t("adminBilling.cardAgain", locale), { card: name, date: day(sub.next_retry_on) }) };
    return { text: fill(t("adminBilling.cardSaved", locale), { card: name }) };
  };

  let label = t("billing.nextBill", locale);
  let headline = t("billing.nothingToPay", locale);
  let amount = false;
  let actions: ReactNode = null;
  const lines: (StandingLine | null)[] = [];
  const held = credit > 0 ? { text: fill(t("adminBilling.creditHeld", locale), { amount: rands(credit) }) } : null;

  if (mainFarm) {
    label = t("adminBilling.elsewhereTitle", locale);
    headline = main ? fill(t("adminBilling.throughLine", locale), { name: main.name }) : t("adminHome.billedThrough", locale);
    if (main) lines.push({ text: fill(t("adminBilling.throughBody", locale), { name: main.name }) });
    actions = <Link href={`/admin/billing?farm=${mainFarm}`} className={buttonVariants({ variant: "primary" })}>{t("adminBilling.throughOpen", locale)}</Link>;
  } else if (owedCents > 0) {
    const first = open[0];
    const due = first.due_on;
    const last = graceLastDay(life?.grace_ends_on, sub?.access_extended_until);
    label = t("adminBilling.oweTitle", locale);
    headline = rands(owedCents);
    amount = true;
    lines.push(
      { text: open.length === 1 ? fill(t("billing.invoiceLine", locale), { ref: first.invoice_ref }) : fill(t("adminBilling.oweMany", locale), { n: num(open.length) }) },
      due ? { text: fill(t(due < today ? "adminBilling.rowWasDue" : "adminBilling.rowDue", locale), { date: day(due) }), late: due < today } : null,
    );
    if (life?.state === "retrieval" && life.reason === "unpaid" && life.retrieval_ends_on) {
      lines.push({ text: fill(t("adminBilling.pausedNow", locale), { date: day(life.retrieval_ends_on) }), late: true });
    } else if (sub?.access_extended_until && sub.access_extended_until >= today && sub.access_extended_until === last) {
      lines.push({ text: fill(t("adminBilling.keptOpen", locale), { date: day(last), reason: sub.access_extension_reason ?? "" }) });
    } else if (life?.state === "grace" && last) {
      lines.push({ text: fill(t("adminBilling.pausedFrom", locale), { date: day(shiftDay(last, 1)) }) });
    }
    if (!exempt) lines.push(cardLine(due, sub?.status === "active" && open.some((i) => CHARGED_BY_ITSELF.has(i.kind) && i.due_on === due)));
    lines.push(held);
    const charge = !exempt && autoCard && expiry.kind !== "expired" && offer.kind === "offer" && mode && chargingEnabled(mode) ? offer : null;
    actions = (
      <NextSteps>
        {/* While a charge has no answer, asking for one comes first: it stands above this with the main button. */}
        <RecordPayment {...shared} open={open} today={today} main={noAnswer.length === 0} />
        {charge && autoCard ? <ChargeCard {...shared} invoice={charge.invoice} amountCents={charge.amountCents} card={cardName(autoCard, locale)} /> : null}
        {sub && offersKeepOpen(sub.status, farm) ? <KeepOpen {...shared} today={today} /> : null}
      </NextSteps>
    );
  } else if (exempt) {
    headline = t("adminBilling.notCharged", locale);
    lines.push({ text: t("adminBilling.exemptBody", locale) }, held);
  } else if (!sub) {
    label = t("adminHome.billingTitle", locale);
    headline = t("adminBilling.startTitle", locale);
    lines.push({ text: t("adminBilling.startLead", locale) });
    // Not for one that is stopped or closed: whether it may work again is decided on the customer's own page.
    actions = farm.status === "active" ? <NextSteps><StartSubscription farm={farm} trialDays={settings?.trial_days ?? 0} locale={locale} /></NextSteps> : null;
  } else if (sub.status === "cancelled") {
    const ended = sub.ended_on ?? sub.current_period_end;
    if (ended) lines.push({ text: fill(t("adminBilling.endedOn", locale), { date: day(ended) }) });
    lines.push(held);
  } else if (next.kind === "endsOn") {
    lines.push({ text: fill(t("adminBilling.endsOn", locale), { date: day(next.on) }) }, held);
  } else if (next.kind === "unpriced") {
    headline = t("adminBilling.noPrice", locale);
    lines.push({ text: t("adminBilling.noPriceBody", locale) }, held);
  } else if (estimate.kind === "priced" && bill) {
    if (bill.payCents > 0) { headline = rands(bill.payCents); amount = true; }
    const comes = sub.next_billing_on ?? ("on" in next ? next.on : null);
    lines.push(
      next.kind === "trialEnds" ? { text: fill(t("adminBilling.trialUntil", locale), { date: day(next.on) }) } : null,
      comes ? { text: fill(t("adminBilling.nextOn", locale), { date: day(comes) }) } : null,
      bill.creditCents > 0 ? { text: fill(t("adminBilling.creditTakes", locale), { amount: rands(bill.creditCents) }) } : held,
      bill.payCents > 0 ? cardLine(comes ? shiftDay(comes, settings?.payment_terms_days ?? 0) : null, sub.status === "active" || sub.status === "trialing") : null,
    );
  } else {
    lines.push(held);
  }

  // == What they pay for ==
  const status = sub?.status ?? null;
  const look = billingLook(SUBSCRIPTION_LOOK, status);
  const extra = sub?.equipment_extra_quota ?? 0;
  const included = price?.equipment_included ?? 0;
  const hasDeal = !!sub && (sub.discount_percent_bps != null || sub.discount_fixed_cents != null);
  const bookedOn = (on: string | null | undefined, what: string) => (on ? `${fill(t("adminBilling.booked", locale), { date: day(on) })}: ${what}` : undefined);
  const blocks = storage?.blocks ?? 0;
  const nextBlocks = storage?.next.blocks ?? blocks;
  const paused = status === "suspended" || status === "cancelled" || status === "pending";

  const invoiceRef = new Map(invoices.map((i) => [i.id, i.invoice_ref]));
  const wayPaid = (p: PaymentRow) => {
    if (p.amount_incl_cents < 0) return t("adminBilling.payRefund", locale);
    if (p.provider !== "manual") return t("adminBilling.payCard", locale);
    return t(p.channel === "cash" ? "adminBilling.methodCash" : p.channel === "eft" ? "adminBilling.methodEft" : "adminBilling.methodOther", locale);
  };

  return (
    <PageContainer>
      <PageHeader
        title={farm.name}
        back={{ href: "/admin/billing", label: t("adminBilling.title", locale) }}
        // Said as the list says it: "Active" of a customer who is never charged reads as one who pays.
        badge={exempt && (!status || status === "active")
          ? <StatusBadge label={t("adminBilling.notCharged", locale)} tone="neutral" shape="dash" />
          : status ? <StatusBadge label={enumLabel("billingSubStatus", status, locale)} tone={look.tone} shape={look.shape} /> : undefined}
        meta={farm.is_test ? t("adminHome.testBadge", locale) : undefined}
        actions={<Link href={`/admin/farms/${farm.id}`} className={buttonVariants({ variant: "secondary" })}>{t("adminBilling.customerPage", locale)}</Link>}
      />
      <Flash tone="error" message={errorMessage(error, locale)} />
      <SavedMessage notice={savedNotice(saved)} locale={locale} />

      {/* First, because nothing else can be charged for that bill, and the way on is to ask and not to charge again. */}
      {noAnswer.map((attempt) => (
        <Card key={attempt.id} data-span="full" tone="warn" className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 shrink-0 text-xl text-callout-warn-ink" aria-hidden><WarningIcon /></span>
            <div className="min-w-0">
              <h2 className="font-bold text-ink">{t("adminBilling.blockedTitle", locale)}</h2>
              <p className="mt-1 text-sm text-ink">
                {fill(t("adminBilling.blockedBody", locale), { amount: rands(attempt.amount_incl_cents), when: dateTime(attempt.requested_at, locale) })}
              </p>
            </div>
          </div>
          <div className="shrink-0 max-sm:[&_button]:w-full"><AskProvider farmId={farmId} attempt={attempt} locale={locale} /></div>
        </Card>
      ))}

      <Card id="pay" data-span="full" className="scroll-mt-20">
        <Standing label={label} headline={headline} figure={amount} lines={lines}>{actions}</Standing>
      </Card>

      {sub ? (
        <Card id="plan" className="scroll-mt-20">
          <CardHeader><CardTitle>{t("adminBilling.billedForTitle", locale)}</CardTitle></CardHeader>
          {planDiverged(sub, farm.plan) ? (
            <p className="mb-3 rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm text-callout-warn-ink">
              {fill(t("adminBilling.divergedLine", locale), { bought: t(`plan.${sub.plan}`, locale), now: t(`plan.${farm.plan}`, locale) })}
            </p>
          ) : null}
          <FactList>
            <Fact
              label={t("adminBilling.changePlanField", locale)}
              value={[t(`plan.${sub.plan}`, locale), t(sub.billing_period === "annual" ? "signup.annual" : "signup.monthly", locale)].join(" · ")}
              hint={sub.pending_plan
                ? bookedOn(sub.pending_plan_on, [t(`plan.${sub.pending_plan}`, locale), t((sub.pending_billing_period ?? sub.billing_period) === "annual" ? "signup.annual" : "signup.monthly", locale)].join(" · "))
                : terms?.plan === "done_for_you" && sub.plan !== "done_for_you" && agreement ? bookedOn(agreement.effective_from, t("plan.done_for_you", locale)) : undefined}
            />
            <Fact
              label={t("adminBilling.spaces", locale)}
              value={sub.asset_quota == null
                ? fill(t("adminBilling.spacesMetered", locale), { n: num(used) })
                : fill(t("adminBilling.usedOf", locale), { used: num(used), quota: num(sub.asset_quota) })}
              hint={sub.pending_quota != null ? bookedOn(sub.pending_quota_on, num(sub.pending_quota)) : undefined}
            />
            {equipment > 0 || extra > 0 ? (
              <Fact
                label={t("adminBilling.equipment", locale)}
                value={fill(t("adminBilling.equipmentValue", locale), { used: num(equipment), included: num(included) })}
                hint={extra > 0 ? fill(t("adminBilling.equipmentExtra", locale), { n: num(extra) }) : undefined}
              />
            ) : null}
            {blocks > 0 || nextBlocks > 0 ? (
              <Fact
                label={t("adminBilling.storage", locale)}
                value={fill(t("billing.storageExtraPlain", locale), { n: num(blocks) })}
                hint={nextBlocks !== blocks ? bookedOn(storage?.next.blocks_on, fill(t("billing.storageExtraPlain", locale), { n: num(nextBlocks) })) : undefined}
              />
            ) : null}
            <Fact
              label={t("adminBilling.discountTitle", locale)}
              value={hasDeal
                ? fill(t("adminBilling.dealValue", locale), { amount: sub.discount_percent_bps != null ? vatPercent(sub.discount_percent_bps) : rands(sub.discount_fixed_cents ?? 0) })
                : t("adminBilling.listPrice", locale)}
              hint={hasDeal ? dealNote(sub, locale) : undefined}
            />
            {paysFor.length > 0 ? <Fact label={t("adminBilling.alsoPays", locale)} value={paysFor.map((f) => f.name).join(", ")} /> : null}
          </FactList>
          <div className="mt-4 flex flex-wrap gap-2 max-sm:[&>*]:grow">
            {/* The engine refuses a change while they are paused, unpaid or gone. */}
            {paused ? null : <ChangePlan sub={sub} farmName={farm.name} locale={locale} />}
            <TheirPrice sub={sub} locale={locale} />
          </div>
        </Card>
      ) : null}

      <InvoiceList
        data-span="half" invoices={invoices} payments={payments} noAddress={false} today={today} locale={locale}
        action={<InvoiceService {...shared} catalogue={catalogue} />}
      />

      <Card id="payments" className="scroll-mt-20">
        <CardHeader><CardTitle>{t("adminBilling.paymentsTitle", locale)}</CardTitle></CardHeader>
        {payments.length === 0 ? <p className="text-sm text-ink-muted">{t("adminBilling.noPayments", locale)}</p> : (
          <NewestRows
            rows={payments} first={5} locale={locale}
            list={(some, lie) => (
              <RowList {...lie}>
                {some.map((p) => {
                  const ref = p.invoice_id ? invoiceRef.get(p.invoice_id) : null;
                  const reference = p.provider === "manual" ? p.provider_reference?.replace(/^MAN-/, "") : null;
                  return (
                    <LinkRow
                      key={p.id} title={shortDate(p.paid_at, locale)} figure={rands(p.amount_incl_cents)}
                      sub={[wayPaid(p), reference, ref ? fill(t("adminBilling.payFor", locale), { ref }) : null].filter(Boolean).join(" · ")}
                      meta={p.note ?? undefined}
                      aside={p.provider === "manual" && p.amount_incl_cents > 0 ? (
                        <ActionMenu title={`${rands(p.amount_incl_cents)}, ${shortDate(p.paid_at, locale)}`} label={t("common.actions", locale)} closeLabel={t("ui.close", locale)}>
                          <ReversePayment farmId={farmId} payment={p} locale={locale} />
                        </ActionMenu>
                      ) : payments.some((o) => o.provider === "manual" && o.amount_incl_cents > 0) ? <span className="w-11 shrink-0" aria-hidden /> : undefined}
                    />
                  );
                })}
              </RowList>
            )}
          />
        )}
      </Card>

      {attempts.length > 0 ? (
        <Disclosure summary={t("adminBilling.attemptsTitle", locale)} meta={num(attempts.length)} defaultOpen={owedCents > 0 && attempts[0].status !== "succeeded"}>
          <RowList bleed>
            {attempts.map((a) => {
              const state = billingLook(ATTEMPT_LOOK, a.status);
              return (
                <LinkRow
                  key={a.id} title={dateTime(a.requested_at, locale)} figure={rands(a.amount_incl_cents)}
                  sub={[enumLabel("billingAttemptKind", a.kind, locale), chargeAnswer(a, locale)].filter(Boolean).join(" · ")}
                  badges={<StatusBadge label={enumLabel("billingAttemptStatus", a.status, locale)} tone={state.tone} shape={state.shape} />}
                  meta={a.attempt_ref}
                />
              );
            })}
          </RowList>
        </Disclosure>
      ) : null}
    </PageContainer>
  );
}

/** "Founding Customer, until 30 Jun 2027" */
function dealNote(sub: SubscriptionRow, locale: Lang): string {
  const name = sub.discount_label ?? sub.discount_code;
  const until = sub.discount_until ? fill(t("adminBilling.dealEnds", locale), { until: shortDate(sub.discount_until, locale) }) : t("adminBilling.discountForever", locale);
  return name ? `${name}, ${until}` : until;
}
