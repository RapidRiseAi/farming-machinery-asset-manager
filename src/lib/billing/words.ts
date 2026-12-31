import { lostFeatures } from "@/lib/billing/calculator";
import { cardBrandLabel, type AttemptRow, type PaymentMethodRow } from "@/lib/billing/view";
import { NOT_YET_ADVERTISED, isPlan } from "@/lib/entitlements";
import { fill } from "@/lib/fill";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";

/** What the plan `from` has and `to` has not, in the words of the sign-up page. */
export function featureNames(from: string, to: string, locale: Lang): string[] {
  if (!isPlan(from) || !isPlan(to)) return [];
  return lostFeatures(from, to).filter((f) => !NOT_YET_ADVERTISED.includes(f)).map((f) => t(`signup.feat.${f}`, locale));
}

/** "Visa ending 4081" */
export function cardName(card: Pick<PaymentMethodRow, "card_brand" | "last4">, locale: Lang): string {
  const brand = cardBrandLabel(card.card_brand);
  const last4 = card.last4 ?? "····";
  return brand ? fill(t("billing.cardLine", locale), { brand, last4 }) : fill(t("billing.cardLineNoBrand", locale), { last4 });
}

/** "R1 485,00 a month", "R14 850,00 a year" */
export function perPeriod(cents: number, period: string | null | undefined, locale: Lang): string {
  return fill(t(period === "annual" ? "billing.amountYear" : "billing.amountMonth", locale), { amount: rands(cents) });
}

/** Our own notes on a charge (worker.ts, paystack.ts), which were written for the log and not for a screen. */
const OWN_NOTES: [RegExp, string | null][] = [
  // The chip beside it says the same.
  [/^(abandoned|declined|failed)$/i, null],
  [/switched off|not configured/i, "adminBilling.whyOff"],
  [/timed out|unreachable|unreadable|no data|not resolved|returned \d{3}/i, "adminBilling.whyNoAnswer"],
];

/** Why a card charge did not go through: the bank's own words when it gave any ("Insufficient Funds"), or what we know. */
export function chargeAnswer(attempt: Pick<AttemptRow, "status" | "gateway_response" | "failure_reason">, locale: Lang): string | null {
  if (attempt.status === "succeeded") return null;
  const said = attempt.gateway_response?.trim() || attempt.failure_reason?.trim();
  if (!said) return null;
  const known = OWN_NOTES.find(([note]) => note.test(said));
  return known ? known[1] && t(known[1], locale) : said;
}
