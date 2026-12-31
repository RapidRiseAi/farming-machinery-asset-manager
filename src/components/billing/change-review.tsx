import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowRightIcon } from "@/components/ui/icons";
import { NextSteps } from "@/components/ui/next-steps";
import { PendingGroup } from "@/components/ui/pending-guard";
import { RequestIdInput } from "@/components/ui/request-id-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Sum, SumRow } from "@/components/ui/sum";
import { quoteOpen, quotePayNow, subscriptionDiscountCents, type QuoteRow, type SubscriptionRow } from "@/lib/billing/view";
import { featureNames, perPeriod } from "@/lib/billing/words";
import { fill } from "@/lib/fill";
import { countLabel, shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { lessRands, rands } from "@/lib/money";

type Action = (formData: FormData) => Promise<void>;

/** "Professional · Monthly", "15 spaces · 2 extra equipment spaces", "2 × 10 GB extra" */
function sideLabel(q: QuoteRow, side: "from" | "to", locale: Lang): string {
  const from = side === "from";
  if (q.change === "storage") {
    const blocks = (from ? q.from_storage_blocks : q.to_storage_blocks) ?? 0;
    return blocks > 0 ? fill(t("billing.storageExtraPlain", locale), { n: String(blocks) }) : t("billing.storageNoExtra", locale);
  }
  if (q.change === "plan") {
    const plan = t(`plan.${from ? q.from_plan : q.to_plan}`, locale);
    const term = t((from ? q.from_period : q.to_period) === "annual" ? "signup.annual" : "signup.monthly", locale);
    // The same plan and term on both sides is a move to today's price list, which has to be said.
    const list = !from && q.from_plan === q.to_plan && q.from_period === q.to_period ? t("billing.currentListTitle", locale) : null;
    return [plan, term, list].filter(Boolean).join(" · ");
  }
  const full = (from ? q.from_full : q.to_full) ?? q.full_in_use;
  const extra = from ? q.from_equipment_extra : q.to_equipment_extra;
  return [
    countLabel(full, "billing.oneSpace", "billing.nSpaces", locale),
    extra > 0 ? countLabel(extra, "billing.oneEquipmentSpace", "billing.nEquipmentSpaces", locale) : null,
  ].filter(Boolean).join(" · ");
}

/**
 * What it costs each period, before or after the change. The engine keeps the list price on the quote; the account's
 * own discount comes off here, or a customer who pays R1 336,50 would be told their price now is R1 485,00.
 */
function priceOf(q: QuoteRow, side: "from" | "to", sub: SubscriptionRow, locale: Lang): string | null {
  const cents = side === "from" ? q.current_renewal_cents : q.next_renewal_cents;
  if (cents == null) return null;
  if (q.change === "storage") return perPeriod(cents, "monthly", locale);
  const off = subscriptionDiscountCents(sub, cents, sub.next_billing_on ?? q.effective_on);
  return perPeriod(cents - off, side === "from" ? q.from_period : q.to_period, locale);
}

/**
 * The priced change, before the owner says yes: what it is now and becomes, what is paid today and how that is made up,
 * what it costs from then on, and what a lower plan gives up. Every figure is the one the engine stored on the quote;
 * the accept form sends them back as they are, so a price that moved is refused rather than charged.
 *
 * It was a list of nine facts with a button to pay that named no amount (31 Dec 2026).
 */
export function ChangeReview({ quote, sub, locale, accept }: { quote: QuoteRow; sub: SubscriptionRow; locale: Lang; accept: Action }) {
  const open = quoteOpen(quote);
  const later = quote.mode === "renewal";
  const payNow = quotePayNow(quote);
  const fromCredit = Math.max(quote.charge_now_cents - payNow, 0);
  const gains = quote.change === "plan" ? featureNames(quote.to_plan, quote.from_plan, locale) : [];
  const loses = quote.change === "plan" ? featureNames(quote.from_plan, quote.to_plan, locale) : [];
  const now = priceOf(quote, "from", sub, locale);
  const after = priceOf(quote, "to", sub, locale);
  const daysLeft = quote.days_remaining === 1 ? t("billing.reviewDay", locale) : fill(t("billing.reviewDays", locale), { n: String(quote.days_remaining) });
  const notes = [
    quote.credit_now_cents > 0 ? fill(t("billing.reviewCredited", locale), { amount: rands(quote.credit_now_cents) }) : null,
    quote.change === "capacity" && quote.to_equipment_extra > quote.from_equipment_extra ? t("billing.changeEquipmentRenewalNote", locale) : null,
    quote.change === "storage" && later ? t("billing.storageReduceNote", locale) : null,
    quote.change === "storage" && !later && sub.billing_period === "annual" ? t("billing.storageBuyNote", locale) : null,
  ].filter((note) => note !== null);

  return (
    <Card id="change" tone="brand" className="flex scroll-mt-20 flex-col gap-4">
      <div>
        <CardHeader><CardTitle>{t("billing.quoteHeading", locale)}</CardTitle></CardHeader>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-ink-muted"><span className="sr-only">{t("billing.changeNowLabel", locale)}: </span>{sideLabel(quote, "from", locale)}</span>
          <ArrowRightIcon className="shrink-0 text-ink-muted" aria-hidden />
          <span className="font-bold text-ink"><span className="sr-only">{t("billing.changeAfterLabel", locale)}: </span>{sideLabel(quote, "to", locale)}</span>
        </p>
        {open ? (
          <p className="mt-1 text-sm text-ink-muted">
            {later
              ? `${fill(t("billing.quoteEffective", locale), { date: shortDate(quote.effective_on, locale) })}. ${t("billing.changeAtRenewalNote", locale)}`
              : t(payNow > 0 ? "billing.changeStartsPaid" : "billing.changeStartsNow", locale)}
          </p>
        ) : null}
      </div>

      {open ? (
        <>
          <div>
            <p className="text-sm font-medium text-ink-muted">{t("billing.quoteNowLine", locale)}</p>
            <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-ink">{rands(payNow)}</p>
            {payNow > 0 && fromCredit === 0 && quote.days_in_period > 0 ? <p className="mt-1 text-sm text-ink-muted">{daysLeft}</p> : null}
            {fromCredit > 0 ? (
              <Sum className="mt-2 sm:max-w-md">
                <SumRow label={daysLeft}>{rands(quote.charge_now_cents)}</SumRow>
                <SumRow tone="ok" label={t("billing.changeFromCredit", locale)}>{lessRands(fromCredit)}</SumRow>
              </Sum>
            ) : null}
          </div>

          {after ? (
            <Sum className="border-t border-edge-soft pt-3 sm:max-w-md">
              {now ? <SumRow label={t("billing.billNow", locale)}>{now}</SumRow> : null}
              <SumRow strong label={t("billing.billAfter", locale)}>{after}</SumRow>
            </Sum>
          ) : null}

          <Features title={t("billing.youAlsoGet", locale)} items={gains} />
          <Features title={t("billing.youLose", locale)} items={loses} note={t("billing.changeLostKept", locale)} />
          {notes.map((note) => <p key={note} className="max-w-prose text-sm text-ink">{note}</p>)}

          <div>
            <NextSteps>
              <form action={accept}>
                <RequestIdInput action="billing:accept-change" />
                <input type="hidden" name="quote_id" value={quote.id} />
                <input type="hidden" name="charge_cents" value={String(quote.charge_now_cents)} />
                <input type="hidden" name="credit_cents" value={String(quote.credit_now_cents)} />
                <input type="hidden" name="next_renewal_cents" value={quote.next_renewal_cents == null ? "" : String(quote.next_renewal_cents)} />
                <SubmitButton variant="primary">
                  {payNow > 0 ? fill(t("billing.reviewPay", locale), { amount: rands(payNow) }) : t("billing.quoteConfirm", locale)}
                </SubmitButton>
              </form>
              <Link href="/billing" className={buttonVariants({ variant: "secondary" })}>{t("billing.quoteCancel", locale)}</Link>
            </NextSteps>
            <p className="mt-3 text-sm text-ink-muted">{t("billing.changeExpiresNote", locale)}</p>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <p className="font-medium text-ink">{t("billing.changeExpired", locale)}</p>
          <NextSteps>
            <Link
              href={quote.change === "storage" ? "/billing#storage" : `/billing?manage=${quote.change === "plan" ? "plan" : "slots"}`}
              className={buttonVariants({ variant: "primary" })}
            >
              {t("billing.quoteAdjust", locale)}
            </Link>
          </NextSteps>
        </div>
      )}
    </Card>
  );
}

function Features({ title, items, note }: { title: string; items: string[]; note?: string }) {
  if (items.length === 0) return null;
  return (
    <div className="text-sm text-ink">
      <p className="font-semibold">{title}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
      {note ? <p className="mt-1.5 text-ink-muted">{note}</p> : null}
    </div>
  );
}

/**
 * Changes accepted and not yet made: one waiting for its payment (pay it or drop it), and the ones that start with the
 * next bill (drop it; asking for another takes its place).
 */
export function PendingChanges({ quotes, sub, locale, pay, cancel }: {
  quotes: QuoteRow[];
  sub: SubscriptionRow;
  locale: Lang;
  pay: Action;
  cancel: Action;
}) {
  const waiting = quotes.filter((q) => q.status === "awaiting_payment" || q.status === "scheduled");
  if (waiting.length === 0) return null;
  return (
    <Card>
      <CardHeader><CardTitle>{t("billing.pendingChangesTitle", locale)}</CardTitle></CardHeader>
      <ul className="flex flex-col divide-y divide-edge-soft">
        {waiting.map((q) => {
          const price = priceOf(q, "to", sub, locale);
          const date = shortDate(q.effective_on, locale);
          return (
            <li key={q.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <div className="min-w-0">
                <p className="font-semibold text-ink">{sideLabel(q, "to", locale)}</p>
                <p className="mt-0.5 max-w-prose text-sm text-ink-muted">
                  {q.status === "awaiting_payment"
                    ? fill(t("billing.pendingAwaiting", locale), { amount: rands(quotePayNow(q)) })
                    : price ? fill(t("billing.pendingScheduled", locale), { date, amount: price })
                      : fill(t("billing.quoteEffective", locale), { date })}
                </p>
              </div>
              <PendingGroup>
                <NextSteps>
                  {q.status === "awaiting_payment" && q.invoice_id ? (
                    <form action={pay}>
                      <RequestIdInput action="billing:pay-change" />
                      <input type="hidden" name="invoice_id" value={q.invoice_id} />
                      <SubmitButton variant="primary">{t("billing.pendingPay", locale)}</SubmitButton>
                    </form>
                  ) : null}
                  <form action={cancel}>
                    <input type="hidden" name="quote_id" value={q.id} />
                    <SubmitButton variant="secondary">{t("billing.pendingCancel", locale)}</SubmitButton>
                  </form>
                </NextSteps>
              </PendingGroup>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
