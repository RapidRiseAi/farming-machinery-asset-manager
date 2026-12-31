import { redirect } from "next/navigation";

import { EftDetails } from "@/components/billing/eft-details";
import { GatePage, GatePayCard } from "@/components/billing/gate-page";
import { RecordsCard } from "@/components/billing/records-card";
import { effectiveFarmRole, requireProfile } from "@/lib/auth";
import { rapidRiseEft } from "@/lib/billing/eft";
import { billingToday } from "@/lib/billing/policy";
import { farmBillingGate, farmLifecycle } from "@/lib/billing/service";
import { stoppedBill } from "@/lib/billing/stopped-farm";
import { fill } from "@/lib/fill";
import { shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { COMPANY } from "@/lib/legal";
import { rands } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { payOverdueAction } from "./actions";

/**
 * The screen a farm sees once an invoice is more than seven days overdue (20261029090100).
 *
 * Decided on 26 and 27 October 2026, and on 12 November (decisions 38 and 41): after seven days
 * of grace, renewals stop and for 90 days only the owner may download the records (the
 * database enforces it, 20261115120000); anybody who may pay can pay. Nothing is deleted. Like
 * /closed, it lives in (auth) because the (app) layout is where the gate runs: a page inside it
 * would bounce to itself.
 */
export default async function SuspendedPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; farm?: string }>;
}) {
  const sp = await searchParams;
  const profile = await requireProfile();
  const locale = profile.lang;
  const farmId = isUuid(sp.farm) ? sp.farm : profile.farm_id;
  if (!farmId) redirect("/home");

  const supabase = await createClient();
  // Paid, extended, or never suspended: nothing to see here.
  if ((await farmBillingGate(supabase, farmId)) !== "suspended") redirect("/home");

  const role = await effectiveFarmRole(farmId, profile);
  const frame = { profile, farmId, title: t("suspended.title", locale), error: sp.error, locale };
  // Somebody who cannot pay reads what to do about it, and nothing of the business's money.
  if (role !== "owner" && role !== "manager") return <GatePage {...frame} lead={t("suspended.askOwner", locale)} />;

  // Who may still take the records, and until when (20261115120000): the owner, for 90 days.
  const life = await farmLifecycle(supabase, farmId);
  // What is owed, through the SERVICE client. This used to read through the caller's own
  // client on the belief that billing rows are "the owner's and manager's to see";
  // app.is_farm_billing_admin is owner and Rapid Rise only (20260903160000), so a manager,
  // whom payOverdueAction lets pay, read nothing and was offered Pay now with no amount
  // (review finding app-9).
  const svc = createServiceClient();
  const bill = await stoppedBill(svc, farmId, "suspended");
  const eft = !profile.is_test && bill.paying && !bill.settling ? await rapidRiseEft(svc) : null;
  // Other invoices still keep the farm paused after this payment: say so, and do not
  // promise that everything comes back with this one (review finding app-4).
  const more = bill.stillOverdueCents > 0;
  const due = bill.dueOn;
  const owes = bill.paying !== null && bill.payCents > 0;

  return (
    <GatePage {...frame} lead={t(more ? "suspended.leadMany" : "suspended.lead", locale)} closable={role === "owner" && farmId === profile.farm_id}>
      <GatePayCard
        label={t("activate.amount", locale)}
        headline={owes ? rands(bill.payCents) : t("activate.unknown", locale)}
        figure={owes}
        lines={[
          bill.paying ? { text: fill(t("billing.invoiceLine", locale), { ref: bill.paying.invoice_ref }) } : null,
          due ? { text: t(due < billingToday() ? "billingReceipt.wasDueOn" : "billingReceipt.dueBy", locale).replace("{date}", shortDate(due, locale)), late: due < billingToday() } : null,
          more ? { text: fill(t("suspended.moreOverdue", locale), { amount: rands(bill.stillOverdueCents) }) } : null,
        ]}
        // The amount on the button is what the checkout charges: one invoice, for what is still owed on it.
        button={owes ? fill(t("billing.payNow", locale), { amount: rands(bill.payCents) }) : t("suspended.pay", locale)}
        settling={bill.settling} action={payOverdueAction}
        farm={farmId !== profile.farm_id ? farmId : null} here={farmId !== profile.farm_id ? `/suspended?farm=${farmId}` : "/suspended"}
        locale={locale}
      >
        {eft && bill.paying
          ? <EftDetails details={eft} reference={fill(t("suspended.eftReference", locale), { ref: bill.paying.invoice_ref })} locale={locale} />
          : <EftDetails details={fill(t("suspended.eft", locale), { email: COMPANY.email })} locale={locale} />}
      </GatePayCard>
      <RecordsCard life={life} isOwner={role === "owner"} farmId={farmId} locale={locale} />
    </GatePage>
  );
}
