import { redirect } from "next/navigation";

import { EftDetails } from "@/components/billing/eft-details";
import { GatePage, GatePayCard } from "@/components/billing/gate-page";
import { effectiveFarmRole, requireProfile } from "@/lib/auth";
import { rapidRiseEft } from "@/lib/billing/eft";
import { farmBillingGate, openInvoiceForFarm } from "@/lib/billing/service";
import { settlingOnInvoice } from "@/lib/billing/stopped-farm";
import { fill } from "@/lib/fill";
import { countLabel } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { rands } from "@/lib/money";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { beginCheckoutAction } from "./actions";

/**
 * The screen a farm sees between signing up and paying.
 *
 * It lives in `(auth)` rather than `(app)` on purpose: `(app)/layout.tsx` is where the
 * billing gate runs, so a page inside it would bounce to itself for ever. The trade is
 * that this page carries no app shell, which is correct anyway, because there is nothing
 * here to navigate to yet.
 *
 * It is also the page somebody lands on if they abandon checkout and come back a week
 * later, so it has to work as a resumption and not only as a step in a wizard: the
 * subscription and its invoice already exist by the time anybody gets here (see
 * docs/SIGNUP_AND_QUOTA_BILLING.md §2, the account is created BEFORE the money moves,
 * because a payment with no farm to attach it to is a refund and an apology).
 */
export default async function ActivatePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; farm?: string }>;
}) {
  const sp = await searchParams;
  const profile = await requireProfile();
  const locale = profile.lang;

  // The farm being activated: the one the layout said (?farm=) or the home farm. A
  // contractor or Rapid Rise has none and goes home, rather than to a payment screen about
  // somebody else's account.
  const farmId = isUuid(sp.farm) ? sp.farm : profile.farm_id;
  if (!farmId) redirect("/home");

  // Already paid, or grandfathered, or a farm that never had a subscription. Whatever the
  // reason, there is nothing to activate and the app is theirs.
  if ((await farmBillingGate(await createClient(), farmId)) !== "pending") redirect("/home");

  // Who may pay, decided as `beginCheckoutAction` decides it: owner or manager on THIS farm.
  // Everybody else is told to ask one of them, rather than offered a button whose only
  // answer is "you do not have permission".
  const role = await effectiveFarmRole(farmId, profile);
  const frame = { profile, farmId, title: t("activate.title", locale), error: sp.error, locale };
  if (role !== "owner" && role !== "manager") return <GatePage {...frame} lead={t("activate.askOwner", locale)} />;

  // Somebody who may pay reads the plan and the invoice through the SERVICE client. RLS on
  // the billing tables is app.is_farm_billing_admin, owner and Rapid Rise only, so a
  // manager, whom the action lets pay, read no plan, no vehicles and no amount, and was
  // shown a bare "Pay" (review finding app-9).
  const svc = createServiceClient();
  const sub = must(
    await svc
      .from("billing_subscriptions")
      .select("plan, billing_period, asset_quota")
      .eq("farm_id", farmId)
      .is("deleted_at", null)
      .maybeSingle(),
    "activate:subscription",
  ) as { plan: string; billing_period: string; asset_quota: number | null } | null;

  // The invoice the Pay button will charge, chosen exactly as the checkout chooses it
  // (openInvoiceForFarm: not a once-off service invoice, not a refunded one). Reading "the
  // latest open invoice" showed an onboarding fee's amount over a checkout that charged the
  // plan.
  const invoice = await openInvoiceForFarm(svc, farmId);
  // What the checkout will charge: what is still owed on it, not its total. A sign-up that
  // paid in two transfers, one of which bounced, owes half (beginCheckout charges total
  // less paid).
  const owedCents = invoice ? Math.max(0, invoice.total_incl_cents - invoice.amount_paid_cents) : 0;

  // Is this person's money already moving, seconds after they paid? The callback's redirect
  // to /billing bounces back here until the webhook settles, so the answer is read from the
  // ledger (settlingOnInvoice says why). Only a pending attempt on THIS invoice counts: a
  // succeeded one was read as "payment received" and hid the Pay button for good, over a
  // new bill (review finding app-1) and over this one when it was owed again (round 5,
  // app-1).
  const settling = await settlingOnInvoice(svc, farmId, invoice?.id ?? null, "activate:payment-attempt");

  // Rapid Rise's EFT details (20261105100000), for a quoted customer who pays by transfer:
  // shown beside the invoice number as the reference, and only to somebody who may pay. A
  // failed read shows card payment only rather than an error.
  const eft = !profile.is_test && invoice && !settling ? await rapidRiseEft(svc) : null;

  const yearly = sub?.billing_period === "annual";
  const terms = [
    t(yearly ? "signup.annual" : "signup.monthly", locale),
    sub?.asset_quota != null ? countLabel(sub.asset_quota, "billing.oneSpace", "billing.nSpaces", locale) : null,
  ];
  const plan = sub ? t(`plan.${sub.plan}`, locale) : null;
  return (
    <GatePage {...frame} lead={t("activate.lead", locale)}>
      <GatePayCard
        label={t(invoice || !plan ? "activate.amount" : "activate.plan", locale)}
        headline={invoice ? rands(owedCents) : plan ?? t("activate.unknown", locale)}
        figure={!!invoice}
        lines={[
          sub ? { text: [invoice ? plan : null, ...terms].filter(Boolean).join(" · ") } : null,
          { text: `${t("billing.payFirstCard", locale)} ${t(yearly ? "activate.renewsYearly" : "activate.renewsMonthly", locale)}` },
        ]}
        button={invoice ? fill(t("billing.payNow", locale), { amount: rands(owedCents) }) : t("activate.pay", locale)}
        settling={settling} action={beginCheckoutAction}
        farm={farmId !== profile.farm_id ? farmId : null} here={farmId !== profile.farm_id ? `/activate?farm=${farmId}` : "/activate"}
        locale={locale}
      >
        {eft && invoice ? <EftDetails details={eft} reference={fill(t("activate.eftReference", locale), { ref: invoice.invoice_ref })} locale={locale} /> : null}
      </GatePayCard>
    </GatePage>
  );
}
