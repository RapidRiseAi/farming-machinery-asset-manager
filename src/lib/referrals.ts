/**
 * Referrals (20261210100000): shared by the /r/<code> route, the sign-up, the refer page,
 * the billing estimate and the admin list. Free of server and client code so all of them, and
 * the tests, can use it.
 *
 * The founder's decision (9 December 2026): a personal link per business, "exactly the same
 * way" as Rapid Rise AI's programme; a business that signs up through it and pays its first
 * bill earns the referrer 10% off one regular bill.
 */

/** Remembers who sent a visitor, from /r/<code> until they sign up. Named in the privacy notice. */
export const REFERRAL_COOKIE = "fw_ref";
export const REFERRAL_COOKIE_DAYS = 90;

/** 10%, in basis points, as referral_credits.percent_bps defaults to. */
export const REFERRAL_PERCENT_BPS = 1000;

/** referral_codes_code check: lower-case letters, digits and hyphens, 4 to 40 long. */
const CODE = /^[a-z0-9][a-z0-9-]{3,39}$/;

/** A code from a URL or cookie, normalised as the database does, or null when it cannot be one. */
export function referralCode(raw: unknown): string | null {
  const c = String(raw ?? "").trim().toLowerCase();
  return CODE.test(c) ? c : null;
}

/** The link a business shares. */
export function referralLink(siteUrl: string, code: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/r/${code}`;
}

/**
 * What one referral credit takes off a regular bill: the TypeScript mirror of the referral
 * step in `app.billing_derive_invoice_totals` (20261210100000). A share of the plan after the
 * standing discount (a founding deal), rounded half away from zero like `round()` on numeric
 * (Math.round agrees for amounts that are never negative), never more than what is left and
 * never below nothing. AI use and storage are added after it and never discounted.
 */
export function referralDiscountCents(grossCents: number, standingDiscountCents: number, percentBps: number): number {
  const base = grossCents - standingDiscountCents;
  if (base <= 0 || percentBps <= 0) return 0;
  return Math.max(Math.min(Math.round((base * percentBps) / 10000), base), 0);
}

export const REFERRAL_STATUSES = ["signed_up", "rewarded", "void"] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];
