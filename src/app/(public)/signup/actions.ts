"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { PLANS, BILLING_PERIODS, billedSlots, perVehiclePeriodCents, type Plan } from "@/lib/entitlements";
import { BILLING_RPC } from "@/lib/billing/service";
import { SELF_SERVICE_MAX_FULL_SPACES } from "@/lib/billing/calculator";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { sendVerificationEmail } from "@/lib/email/verify";
import { isCompanyType } from "@/lib/i18n";
import { deviceLocale } from "@/lib/locale";
import { TERMS_VERSION } from "@/lib/legal";
import { captureError } from "@/lib/observability";
import { checkTurnstile } from "@/lib/security/turnstile";
import { REFERRAL_COOKIE, referralCode } from "@/lib/referrals";
import type { BillingPeriod } from "@/lib/entitlements";

// The most full spaces somebody may buy on the public form (decision 39): more is a capacity
// check and a quote, recorded below, never a refusal. Mirrors app.self_service_max_full_spaces().
const MAX_SELF_SERVE_VEHICLES = SELF_SERVICE_MAX_FULL_SPACES;

function bounce(code: string): never {
  redirect(`/signup?error=${encodeURIComponent(code)}`);
}

/**
 * Create a farm, its owner and a PENDING subscription, then send them to pay.
 *
 * == The order, and why it is not negotiable ==================================
 * The account is created BEFORE the money moves. The tempting alternative, take the
 * payment, then create the farm on success, leaves money taken with nothing to attach it
 * to if anything fails in between, and no row to reconcile against. An abandoned sign-up
 * leaves a farm nobody can log into, which is tidy-up-able; a successful payment with no
 * farm is a refund and an apology.
 *
 * That is the same reasoning `beginCheckout` already follows with charge attempts: claim
 * the row before contacting Paystack, precisely so a lost response is recoverable.
 *
 * == The one thing that cannot be in the transaction ==========================
 * `auth.users` belongs to Supabase Auth, not to a table this schema may write. So the auth
 * user is created FIRST and deleted if the database function raises. Everything else -
 * farm, owner, subscription, first invoice, is one call and one transaction, so a failure
 * halfway cannot leave a farm with no owner or an owner who can never be invoiced.
 */
export async function signUp(formData: FormData): Promise<void> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const farmName = String(formData.get("farm_name") ?? "").trim();
  const companyType = String(formData.get("company_type") ?? "");
  const plan = String(formData.get("plan") ?? "") as Plan;
  const period = String(formData.get("billing_period") ?? "monthly") as BillingPeriod;
  const vehicles = Number.parseInt(String(formData.get("vehicles") ?? ""), 10);
  // Support equipment (20261115130000): zero or more, counted apart from the full spaces.
  const equipmentRaw = String(formData.get("equipment") ?? "").trim();
  const equipment = equipmentRaw === "" ? 0 : Number.parseInt(equipmentRaw, 10);
  // Optional, upper-cased here so "founding20" typed at six in the morning is the code on
  // the offer sheet. Blank means no code and is not an error.
  // No public promo codes (founder record of 26 October 2026): a Founding Farmer deal is
  // negotiated with Rapid Rise and set on the farm by staff, never typed in at sign-up.
  // The database path stays for the codes already issued, but nothing here reads one.
  const promoCode = "";

  if (!email || !email.includes("@") || /^qa-[a-f0-9]{32}@fleetwise[.]test$/.test(email)) bounce("signup-email");
  if (password.length < 8) bounce("signup-password");
  if (!name) bounce("signup-name");
  if (!farmName) bounce("signup-farm");
  if (!isCompanyType(companyType)) bounce("signup-company");
  if (!(PLANS as readonly string[]).includes(plan)) bounce("signup-plan");
  if (!(BILLING_PERIODS as readonly string[]).includes(period)) bounce("signup-plan");
  if (!Number.isFinite(vehicles) || vehicles < 1) bounce("signup-vehicles");
  if (!Number.isFinite(equipment) || equipment < 0 || equipment > 100000) bounce("signup-equipment");

  // The tick is required, and the VERSION is checked rather than trusted. The form posts
  // what the page rendered, so a deploy between load and submit cannot record agreement to
  // wording the visitor never saw, but a posted value is still a posted value, and storing
  // an arbitrary string somebody typed into a form is not a record of anything.
  if (String(formData.get("terms") ?? "") !== "on") bounce("terms-required");
  if (String(formData.get("terms_version") ?? "") !== TERMS_VERSION) bounce("terms-stale");

  // A plan with no published price is either bespoke or simply not on sale. Refused here
  // as well as in SQL, so the visitor gets a sentence rather than a failed transaction.
  if (perVehiclePeriodCents(plan, period) == null) bounce("signup-plan-unavailable");

  // The bot check (lib/security/turnstile.ts), before anything touches the database or Auth.
  // Off, and a no-op, until its keys are set; once on, no token means no account.
  const captcha = await checkTurnstile(formData);
  if (captcha) bounce(captcha);

  const svc = createServiceClient();

  // == A ceiling on how fast one source can create accounts ====================
  //
  // This is the only anonymous endpoint in the product that writes, and what it writes is
  // an auth user, a farm, an owner, a subscription and an invoice. It had no limit of any
  // kind. Claimed HERE, after the form has been validated and before anything is created,
  // so a fat-fingered password does not spend somebody's allowance.
  //
  // The source key is a FORWARDED HEADER and is therefore attacker-influenced. That is
  // understood and accepted: this is a cost multiplier, not an authentication boundary,
  // and the thing it protects is a dormant row rather than a secret. A missing header
  // buckets everybody together under one key, which is the safe direction, it limits
  // harder, not softer.
  const forwarded = (await headers()).get("x-forwarded-for") ?? "";
  const sourceKey = forwarded.split(",")[0]?.trim() || "unknown";
  const { data: slot, error: slotError } = await svc.rpc("billing_take_signup_slot", {
    p_source: sourceKey,
    p_limit: 10,
  });
  // A limiter that fails OPEN on a database error is the right way round here. The failure
  // it would otherwise cause is turning away a real customer at the front door, and the
  // abuse it would otherwise permit costs a dormant row that the nightly sweep removes.
  if (!slotError && slot === false) bounce("signup-busy");

  // == Above the online line: a quote request, not an account (decision 39) ===============
  // Behind the same bot check and rate limit as a sign-up. No auth user, farm or invoice is
  // made; Rapid Rise checks the capacity and quotes, and is told of the request.
  if (vehicles > MAX_SELF_SERVE_VEHICLES) {
    const { error: quoteError } = await svc.rpc(BILLING_RPC.requestCapacityQuote, {
      p_name: name,
      p_email: email,
      p_business: farmName,
      p_plan: plan,
      p_period: period,
      p_full: vehicles,
      p_equipment: equipment,
      p_message: null,
      p_lang: await deviceLocale(),
    });
    if (quoteError) {
      captureError(quoteError, { where: "signup:capacity-quote" });
      bounce("signup-failed");
    }
    redirect("/signup?quote=sent");
  }

  // Somebody who started a sign-up, abandoned the payment and came back. Their auth user
  // already owns this address, so a second createUser would fail with a message about
  // internals. Send them to sign in instead: the billing gate will land them straight on
  // /activate with the invoice they already have, which IS the resumption, no second code
  // path to keep correct.
  //
  // This was `listUsers()` with no arguments and a scan of the result. That call is PAGED
  // and defaults to FIFTY rows, so it really asked "is this address among the fifty most
  // recent users", correct at 16 customers, quietly wrong from 51, and wrong first for
  // the oldest accounts, which is precisely who a returning customer is. One indexed probe
  // now (`20260918120000`), and it does not get slower as the business grows.
  const { data: takenData, error: takenError } = await svc.rpc("billing_signup_email_taken", {
    p_email: email,
  });
  if (takenError) {
    // Fail CLOSED on this one. Carrying on would call `createUser`, and if the address is
    // in fact taken that fails anyway, with a worse message and after we have started.
    captureError(takenError, { where: "signup:email-taken" });
    bounce("signup-failed");
  }
  if (takenData === true) redirect(`/login?resume=1&email=${encodeURIComponent(email)}`);

  // Check the code BEFORE anything is created, so a typo costs a sentence instead of an
  // orphaned auth user. This check takes nothing and locks nothing, the authoritative
  // take happens inside `billing_create_pending_signup`, under a row lock, because between
  // this answer and that commit the last place on an offer can go to somebody else.
  if (promoCode) {
    const { data: promo, error: promoError } = await svc.rpc(BILLING_RPC.checkPromoCode, {
      p_code: promoCode,
    });
    if (promoError) {
      captureError(promoError, { where: "signup:promo-check" });
      bounce("signup-failed");
    }
    // The function answers in codes so this page can say it in the visitor's own language.
    // Every reason collapses to one sentence on purpose: telling a stranger that a code
    // exists but is used up is telling them which codes exist.
    if ((promo as { ok?: boolean } | null)?.ok !== true) bounce("signup-promo");
  }

  const created = await svc.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name },
  });
  if (created.error || !created.data.user) bounce("signup-failed");
  const userId = created.data.user.id;

  const { error } = await svc.rpc("billing_create_pending_signup", {
    p_user: userId,
    p_email: email,
    p_name: name,
    p_farm_name: farmName,
    p_plan: plan,
    p_period: period,
    // At least the plan minimum (five), which app.create_pending_signup also enforces.
    p_quota: billedSlots(vehicles),
    p_promo_code: promoCode || null,
    p_equipment: equipment,
  });

  if (error) {
    // Nothing was written on the database side (it is one transaction), so the auth user
    // is the only orphan and it goes too. Leaving it would make the address unusable: the
    // branch above would send them to sign in, to an account with no farm behind it.
    await svc.auth.admin.deleteUser(userId).catch(() => {});
    // The race the pre-flight check cannot close: the last place on the offer went while
    // this sign-up was being written. Say THAT rather than "something went wrong", because
    // the fix is to take the code off and try again, and nobody guesses that.
    if (error.message?.includes("SIGNUP_PROMO")) bounce("signup-promo");
    if (error.message?.includes("signup-capacity-quote")) bounce("signup-capacity-quote");
    if (error.message?.includes("signup-equipment")) bounce("signup-equipment");
    bounce("signup-failed");
  }

  // Their words on every screen from the first one. Not part of the billing transaction, so
  // a failure here leaves an account with universal wording and nothing worse.
  const { data: owner, error: ownerError } = await svc.from("users").select("farm_id").eq("id", userId).maybeSingle();
  const { error: typeError } = ownerError
    ? { error: ownerError }
    : await svc.from("farms").update({ company_type: companyType }).eq("id", (owner as { farm_id: string }).farm_id);
  if (typeError) captureError(typeError, { where: "signup:company-type", extra: { userId } });

  // Came through a referral link (20261210100000)? Record it against the new business. The
  // database decides whether it counts (not a test account, not the referrer itself); a
  // failure is reported and never stands in the way of the sign-up.
  const jar = await cookies();
  const ref = referralCode(jar.get(REFERRAL_COOKIE)?.value);
  const newFarm = ownerError ? null : ((owner as { farm_id: string | null } | null)?.farm_id ?? null);
  if (ref && newFarm) {
    const { error: refError } = await svc.rpc("record_referral", { p_code: ref, p_farm: newFarm });
    if (refError) captureError(refError, { where: "signup:referral", extra: { userId } });
  }
  if (jar.get(REFERRAL_COOKIE)) jar.delete(REFERRAL_COOKIE);

  // What they agreed to, and when. Written after the farm exists because the user row is
  // created by `billing_create_pending_signup`, and deliberately NOT backfilled onto
  // anybody else: recording a consent nobody gave is worse than recording none.
  const { error: termsError } = await svc
    .from("users")
    .update({ terms_accepted_at: new Date().toISOString(), terms_version: TERMS_VERSION })
    .eq("id", userId);
  // The farm exists and sign-up carries on, but a farm with no record of the terms it
  // accepted is something we must hear about and repair.
  if (termsError) captureError(termsError, { where: "signup:terms-record", extra: { userId } });

  // Prove the address works. The auth user is already confirmed, it has to be, or they
  // could not sign in and pay in the next two lines, so this is OUR check, it gates
  // nothing, and its failure is swallowed on purpose. A farm that has paid and cannot be
  // emailed is a support problem; a farm that could not sign up because our mail provider
  // was down is a lost customer. `/account` carries the resend.
  await sendVerificationEmail(svc, {
    userId,
    email,
    name,
    locale: await deviceLocale(),
  }).catch(() => undefined);

  // Sign them in with the password they just chose, so they arrive at /activate as
  // themselves rather than at a login screen wondering whether any of that worked.
  //
  // This FAILS intermittently on Vercel and not locally, reproduced on production, where
  // the same address and password get a token from Supabase Auth when asked directly, and
  // sign in normally on the live site a minute later. A rate limit on the shared egress IP
  // is the leading suspect and is not something this code can confirm from the inside.
  //
  // So: one retry, because a transient that costs a customer is worth one more round trip;
  // and the real error is REPORTED rather than swallowed, because "it sent me back to sign
  // in" was all anybody could say about this until it was reproduced by hand.
  const browser = await createClient();
  let signInError = (await browser.auth.signInWithPassword({ email, password })).error;
  if (signInError) {
    await new Promise((r) => setTimeout(r, 400));
    signInError = (await browser.auth.signInWithPassword({ email, password })).error;
  }

  if (signInError) {
    captureError(signInError, {
      where: "signup:auto-sign-in",
      // `captureError`’s extra values must be concrete; both of these are optional on a
      // Supabase AuthError, so they are made explicit rather than left to widen the type.
      extra: { status: signInError.status ?? null, code: signInError.code ?? null },
    });
    // Everything they paid attention to WORKED, the farm, the owner, the subscription and
    // the invoice are all committed. Only the session is missing, so hand the login screen
    // enough to make that a five-second recovery instead of a dead end.
    redirect(`/login?signedup=1&email=${encodeURIComponent(email)}`);
  }

  redirect("/activate");
}
