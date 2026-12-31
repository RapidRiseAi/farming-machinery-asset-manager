import type { ReactNode } from "react";
import Link from "next/link";
import { setCurrentFarm } from "@/app/(app)/actions";
import { ActionMenu } from "@/components/ui/action-menu";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { CardIcon, TrashIcon } from "@/components/ui/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { NextSteps } from "@/components/ui/next-steps";
import { PendingGroup } from "@/components/ui/pending-guard";
import { Standing, type StandingLine } from "@/components/ui/standing";
import { SubmitButton } from "@/components/ui/submit-button";
import { Sum, SumRow } from "@/components/ui/sum";
import {
  cardExpiry, showsVat,
  type CardExpiryState, type ChargeSummary, type Estimate, type NextBill, type NextCharge, type PaymentMethodRow,
  type PricedEstimate, type RenewalTerms, type RetryOffer, type SubscriptionRow,
} from "@/lib/billing/view";
import { cardName } from "@/lib/billing/words";
import { shiftDay } from "@/lib/days";
import { countLabel, dateTime, shortDate, vatPercent } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { lessRands, rands } from "@/lib/money";
import { fill } from "@/lib/fill";
import { EftDetails } from "@/components/billing/eft-details";

type Action = (formData: FormData) => Promise<void>;

/** The main site this one is billed through. */
export type BilledThrough = {
  id: string;
  name: string | null;
  /** An owner of both goes there by changing the site in use, Rapid Rise by opening it in the console. */
  open: "switch" | "admin" | null;
};

/**
 * What to pay, when, from which card, and how the amount is made up (31 Dec 2026, open request 48).
 *
 * The one question people open this page with was answered in a small tile, and the button to pay stood in the seventh
 * card down. Everything about paying is one card now, and it opens with one of five answers: something is owed, a
 * payment is being checked, the next bill, a bill that is already covered, or nothing.
 *
 * Two things it must never do. Offer to pay while a payment is out: that is the one press that takes the money twice.
 * And promise what no button can do: a card can only be stored or exchanged while a bill is being paid, so with nothing
 * due it says from which day that is, instead of a button that could only answer "There is nothing to pay right now".
 */
export function PayCard({
  sub, next, charge, offer, estimate, bill, terms, credit, exempt, through, vatRegistered, termsDays, storageBlocks,
  card, autoCard, expiry, eft, today, checkout, retry, replace, remove, locale,
}: {
  sub: SubscriptionRow | null;
  next: NextCharge;
  charge: ChargeSummary;
  offer: RetryOffer;
  estimate: Estimate;
  bill: NextBill | null;
  terms: RenewalTerms | null;
  /** The account's credit, whether or not a bill is coming that can use it. */
  credit: number;
  exempt: boolean;
  through: BilledThrough | null;
  vatRegistered: boolean;
  /** Days between a bill and the day it is due, which is the day the card is charged. */
  termsDays: number;
  /** 10 GB blocks on the next bill. */
  storageBlocks: number;
  /** The card the Pay button uses. */
  card: PaymentMethodRow | null;
  /** The card that is charged by itself: only ever the subscription's own. */
  autoCard: PaymentMethodRow | null;
  expiry: CardExpiryState;
  /** Rapid Rise's bank details, only with a bill to pay. */
  eft: string | null;
  today: string;
  checkout: Action;
  retry: Action;
  replace: Action;
  remove: Action;
  locale: Lang;
}) {
  const day = (on: string) => shortDate(on, locale);
  const pays = card ? cardName(card, locale) : null;
  const itself = autoCard ? cardName(autoCard, locale) : null;

  const refresh = <Link href="/billing" className={buttonVariants({ variant: "secondary" })}>{t("activate.settlingRefresh", locale)}</Link>;
  const held: StandingLine[] = credit > 0 && !bill?.creditCents ? [{ text: fill(t("billing.creditHeld", locale), { amount: rands(credit) }) }] : [];

  let label = t("billing.nextBill", locale);
  let headline = t("billing.nothingToPay", locale);
  let lines: StandingLine[] = held;
  let actions: ReactNode = null;

  if (through) {
    const name = through.name ?? t("billing.throughOther", locale);
    label = t("billing.cardTitle", locale);
    headline = fill(t("billing.throughTitle", locale), { name });
    lines = [{ text: fill(t("billing.throughBody", locale), { name }) }];
    const open = fill(t("billing.throughOpen", locale), { name });
    actions = through.open === "switch" ? (
      <form action={setCurrentFarm}>
        <input type="hidden" name="farm_id" value={through.id} />
        <input type="hidden" name="next" value="/billing" />
        <SubmitButton variant="primary">{open}</SubmitButton>
      </form>
    ) : through.open === "admin" ? (
      <Link href={`/admin/farms/${through.id}`} className={buttonVariants({ variant: "primary" })}>{open}</Link>
    ) : null;
  } else if (offer.kind === "offer") {
    const { invoice } = offer;
    const due = invoice.due_on;
    const again = itself && sub && ["past_due", "grace"].includes(sub.status) ? sub.next_retry_on : null;
    const byItself = !!itself && sub?.status === "active" && !!due && due >= today;
    label = t("billing.payNowLabel", locale);
    headline = rands(offer.amountCents);
    lines = [
      {
        text: [
          fill(t("billing.invoiceLine", locale), { ref: invoice.invoice_ref }),
          t("books.range", locale).replace("{from}", day(invoice.period_start)).replace("{to}", day(invoice.period_end)),
        ].join(" · "),
      },
      ...(due ? [{ text: t(due < today ? "billingReceipt.wasDueOn" : "billingReceipt.dueBy", locale).replace("{date}", day(due)), late: due < today }] : []),
      {
        text: byItself ? fill(t("billing.chargedByItself", locale), { card: itself as string, date: day(due as string) })
          : again ? fill(t("billing.triedAgainOn", locale), { card: itself as string, date: day(again) })
            : pays ? fill(t("billing.paidFrom", locale), { card: pays }) : t("billing.payFirstCard", locale),
      },
    ];
    const pay = <SubmitButton variant={byItself ? "secondary" : "primary"}>{fill(t("billing.payNow", locale), { amount: rands(offer.amountCents) })}</SubmitButton>;
    // One lock round the two: a charge on the stored card and a payment with another must not be sent together.
    actions = card ? (
      <PendingGroup>
        <NextSteps>
          <form action={retry}>{pay}</form>
          <form action={replace}><SubmitButton variant="secondary">{t("billing.payDifferent", locale)}</SubmitButton></form>
        </NextSteps>
      </PendingGroup>
    ) : <NextSteps><form action={checkout}>{pay}</form></NextSteps>;
  } else if (offer.kind === "blocked") {
    label = t("billing.statPayment", locale);
    headline = t(offer.resume ? "billing.unfinishedTitle" : "billing.statChecking", locale);
    lines = [{ text: fill(t(offer.resume ? "billing.unfinishedBody" : "billing.waitBody", locale), { date: dateTime(offer.by.requested_at, locale) }) }];
    actions = offer.resume ? (
      <NextSteps>
        <form action={checkout}><SubmitButton variant="primary">{t("billing.carryOnPaying", locale)}</SubmitButton></form>
        {refresh}
      </NextSteps>
    ) : <NextSteps>{refresh}</NextSteps>;
  } else if (exempt) {
    lines = [{ text: t("billing.exemptBody", locale) }, ...held];
  } else if (!sub) {
    lines = [{ text: t("billing.noSubBody", locale) }];
  } else if (charge.kind === "next") {
    headline = rands(charge.cents);
    lines = [
      { text: whenNext(next, sub, itself) },
      ...(bill?.creditCents ? [{ text: fill(t("billing.creditUsed", locale), { amount: rands(bill.creditCents) }) }] : held),
    ];
  } else if (charge.kind === "covered") {
    const on = sub.next_billing_on;
    lines = on ? [{ text: fill(t(bill?.creditCents ? "billing.coveredByCredit" : "billing.coveredByDeal", locale), { date: day(on) }) }] : held;
  } else if (next.kind === "unpriced") {
    headline = t(estimate.kind === "bespoke" ? "billing.bespokeTitle" : "billing.unpricedTitle", locale);
    lines = estimate.kind === "bespoke" ? [{ text: t("billing.bespokeBody", locale) }] : [{ text: t("billing.unpricedBody", locale) }, { text: t("billing.unpricedNote", locale) }];
  } else if (next.kind === "endsOn") {
    lines = [{ text: fill(t("billing.nextEnds", locale), { date: day(next.on) }) }, ...held];
  }

  function whenNext(state: NextCharge, from: SubscriptionRow, by: string | null): string {
    if (state.kind === "retryOn") return fill(t("billing.nextRetry", locale), { date: day(state.on) });
    if (state.kind === "graceEndsOn") return fill(t("billing.nextGrace", locale), { date: day(state.on) });
    const comes = from.next_billing_on ?? ("on" in state ? state.on : null);
    if (!comes) return t("billing.nextNone", locale);
    const text = by ? fill(t("billing.nextWithCard", locale), { date: day(comes), card: by, pay: day(shiftDay(comes, termsDays)) }) : fill(t("billing.nextByHand", locale), { date: day(comes) });
    return state.kind === "trialEnds" ? `${fill(t("billing.nextTrial", locale), { date: day(state.on) })}. ${text}` : text;
  }

  const coming = estimate.kind === "priced" && bill && (next.kind === "dueOn" || next.kind === "trialEnds") && !exempt && !through;
  const owed = offer.kind === "offer";
  const amount = owed || charge.kind === "next";

  return (
    <Card id="pay" className="flex scroll-mt-20 flex-col gap-4">
      <Standing label={label} headline={headline} figure={amount && !through} lines={lines}>{actions}</Standing>

      {card ? (
        <CardOnFile card={card} name={pays as string} byItself={autoCard?.id === card.id} expiry={expiry} remove={remove} locale={locale}>
          {owed ? t("billing.cardSoonNow", locale) : sub?.next_billing_on ? fill(t("billing.cardSoonHow", locale), { date: day(sub.next_billing_on) }) : null}
        </CardOnFile>
      ) : sub && !owed && charge.kind === "next" ? (
        <div className="flex items-start gap-3 border-t border-edge-soft pt-4">
          <CardTile />
          <div className="min-w-0 text-sm text-ink-muted">
            <p className="text-base font-semibold text-ink">{t("billing.cardNone", locale)}</p>
            <p className="mt-0.5">{t("billing.cardNoneHow", locale)}</p>
          </div>
        </div>
      ) : null}

      {eft && offer.kind === "offer" ? (
        <EftDetails details={eft} reference={fill(t("billing.eftReference", locale), { ref: offer.invoice.invoice_ref })} locale={locale} />
      ) : null}
      {coming ? (
        <Disclosure
          variant="inline"
          summary={owed && sub?.next_billing_on ? fill(t("billing.nextBillLine", locale), { amount: rands(bill.payCents), date: day(sub.next_billing_on) }) : t("billing.howWorked", locale)}
        >
          <Worked estimate={estimate} bill={bill} terms={terms} metered={sub?.asset_quota == null} vatRegistered={vatRegistered} storageBlocks={storageBlocks} locale={locale} />
        </Disclosure>
      ) : null}
    </Card>
  );
}

const CardTile = () => <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-tint text-lg text-brand-ink" aria-hidden><CardIcon /></span>;

function CardOnFile({ card, name, byItself, expiry, remove, locale, children }: {
  card: PaymentMethodRow;
  name: string;
  byItself: boolean;
  expiry: CardExpiryState;
  remove: Action;
  locale: Lang;
  /** What to do about a card that is running out. */
  children: ReactNode;
}) {
  const printed = cardExpiry(card.exp_month, card.exp_year);
  const ending = expiry.kind === "soon" || expiry.kind === "expired" ? expiry : null;
  return (
    <div className="border-t border-edge-soft pt-4">
      <div className="flex items-start gap-3">
        <CardTile />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-semibold text-ink">{name} <InfoTip>{t("billing.cardOnly4", locale)}</InfoTip></p>
          {ending ? (
            <p className={cn("text-sm font-medium", ending.kind === "expired" ? "text-status-overdue" : "text-status-due")}>
              {fill(t(ending.kind === "expired" ? "billing.statCardExpired" : "billing.statCardSoon", locale), { date: shortDate(ending.on, locale) })}
            </p>
          ) : printed ? <p className="text-sm text-ink-muted">{fill(t("billing.cardExpires", locale), { expiry: printed })}</p> : null}
          {byItself ? null : <p className="text-sm text-ink-muted">{t("billing.cardByHand", locale)}</p>}
        </div>
        <ActionMenu title={name} label={`${t("common.actions", locale)}: ${name}`} closeLabel={t("ui.close", locale)}>
          <ConfirmDialog
            action={remove} triggerLook="menuItem" triggerLabel={t("billing.removeCard", locale)} triggerIcon={<TrashIcon className="shrink-0 text-base" />}
            title={t("billing.removeCardTitle", locale)} intro={t("billing.removeCardIntro", locale)} facts={[{ label: t("billing.statCard", locale), value: name }]}
            consequencesTitle={t("billing.cancelWhatHappens", locale)} consequences={[t("billing.removeCardEffect1", locale), t("billing.removeCardEffect2", locale)]}
            confirmLabel={t("billing.removeCardYes", locale)} cancelLabel={t("billing.keepCard", locale)} closeLabel={t("ui.close", locale)}
          >
            <input type="hidden" name="payment_method_id" value={card.id} />
          </ConfirmDialog>
        </ActionMenu>
      </div>
      {ending && children ? <p className="mt-3 rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm text-sand-900">{children}</p> : null}
    </div>
  );
}

/** The next bill line by line, as the invoice will have it. */
function Worked({ estimate, bill, terms, metered, vatRegistered, storageBlocks, locale }: {
  estimate: PricedEstimate;
  bill: NextBill;
  terms: RenewalTerms | null;
  metered: boolean;
  vatRegistered: boolean;
  storageBlocks: number;
  locale: Lang;
}) {
  const n = estimate.assetCount;
  const count = countLabel(n, metered ? "billing.oneBilled" : "billing.oneSpace", metered ? "billing.nBilled" : "billing.nSpaces", locale);
  const vat = showsVat(vatRegistered, estimate.vatRateBps);
  const notes = [
    estimate.atMinimum ? fill(t("billing.atMinimum", locale), { n: String(n) }) : null,
    terms?.booked ? fill(t("billing.bookedNote", locale), {
      what: [t(`plan.${terms.plan}`, locale), t(terms.period === "annual" ? "signup.annual" : "signup.monthly", locale), countLabel(terms.units, "billing.oneSpace", "billing.nSpaces", locale)].join(" · "),
    }) : null,
    t("billing.lineAiNote", locale),
    estimate.monthsCharged > 1 ? t("signup.annualNote", locale) : null,
    vatRegistered ? null : t("billing.noVatNote", locale),
  ].filter((note) => note !== null);
  return (
    <>
      <Sum className="sm:max-w-md">
        <SumRow label={`${count} × ${rands(n > 0 ? estimate.fullCents / n : 0)}`}>{rands(estimate.fullCents)}</SumRow>
        {estimate.equipmentCents > 0 ? (
          <SumRow label={fill(t("billing.lineEquipment", locale), { n: String(estimate.equipmentCharged), price: rands(estimate.equipmentUnitCents) })}>{rands(estimate.equipmentCents)}</SumRow>
        ) : null}
        {estimate.discountCents > 0 ? (
          <SumRow tone="ok" label={estimate.discountLabel ? fill(t("billing.discountNamed", locale), { label: estimate.discountLabel }) : t("billing.discount", locale)}>{lessRands(estimate.discountCents)}</SumRow>
        ) : null}
        {estimate.referralCents > 0 ? <SumRow tone="ok" label={t("billing.referralReward", locale)}>{lessRands(estimate.referralCents)}</SumRow> : null}
        {bill.storageCents > 0 ? <SumRow label={fill(t("billing.lineStorage", locale), { n: String(storageBlocks) })}>{rands(bill.storageCents)}</SumRow> : null}
        {vat ? <SumRow label={t("billing.subtotal", locale)}>{rands(bill.subtotalExVatCents)}</SumRow> : null}
        {vat ? <SumRow label={fill(t("billing.vat", locale), { rate: vatPercent(estimate.vatRateBps) })}>{rands(bill.vatCents)}</SumRow> : null}
        {bill.creditCents > 0 ? <SumRow strong label={t("billing.total", locale)}>{rands(bill.totalCents)}</SumRow> : null}
        {bill.creditCents > 0 ? <SumRow tone="ok" label={t("billing.lineCredit", locale)}>{lessRands(bill.creditCents)}</SumRow> : null}
        <SumRow total label={t(bill.creditCents > 0 ? "billing.nextBill" : "billing.total", locale)}>{rands(bill.payCents)}</SumRow>
      </Sum>
      <div className="mt-3 flex max-w-prose flex-col gap-1.5 text-sm text-ink-muted">
        {notes.map((note) => <p key={note}>{note}</p>)}
      </div>
    </>
  );
}
