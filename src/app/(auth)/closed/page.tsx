import { redirect } from "next/navigation";

import { GatePage, GatePayCard } from "@/components/billing/gate-page";
import { RecordsCard, mayExport } from "@/components/billing/records-card";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { NextSteps } from "@/components/ui/next-steps";
import { Standing } from "@/components/ui/standing";
import { effectiveFarmRole, requireProfile } from "@/lib/auth";
import { farmBillingGate, farmLifecycle } from "@/lib/billing/service";
import { stoppedBill } from "@/lib/billing/stopped-farm";
import { fill } from "@/lib/fill";
import { shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";
import { rands } from "@/lib/money";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { payToReopen, reopenFarm } from "./actions";

/**
 * The screen a farm sees once it has lapsed.
 *
 * == Why there is a screen here at all ========================================
 * Until 20260911180000 there was no such thing as a closed farm: the gate blocked only a
 * sign-up that had never paid, so cancelling, or failing every retry and sitting on the
 * downgrade plan, both ended in permanent free use. Closing the door needs somewhere for
 * the person to land that answers the three questions they will actually have, what
 * happened, how do I come back, and what about my records.
 *
 * == Why not a read-only mode =================================================
 * Letting them browse but not write means every one of the product's server actions has to
 * check, and one missed action is a write path into an account nobody is paying for. F7
 * exists in this codebase because UI-only enforcement is not enforcement. One screen can be
 * proved correct; two hundred guards cannot. So the promise "nothing is deleted" is kept by
 * the export below rather than by a half-applied read-only mode.
 *
 * == Why it lives in `(auth)` =================================================
 * Same reason as `/activate`: `(app)/layout.tsx` is where the gate runs, so a page inside
 * it would bounce to itself for ever.
 */
export default async function ClosedPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; farm?: string }>;
}) {
  const sp = await searchParams;
  const profile = await requireProfile();
  const locale = profile.lang;

  // The farm this is about: the one the layout said (?farm=, checked by the gate's own
  // access test) or the home farm.
  const farmId = isUuid(sp.farm) ? sp.farm : profile.farm_id;
  if (!farmId) redirect("/home");

  const supabase = await createClient();
  // Open again, paid, reopened, or un-suspended. Nothing to see here.
  if ((await farmBillingGate(supabase, farmId)) !== "closed") redirect("/home");

  // Read through the CALLER's client, so what is shown is what they are allowed to know.
  // The SELECT policy on the billing tables is `app.is_farm_billing_admin`, so an operator
  // gets nothing back and reads the general sentence rather than their employer's
  // commercial position, which is the right outcome, not a limitation to work around.
  // must: nothing back because of RLS is the operator's answer; a failed read is not, and
  // would have told an owner the farm was suspended and hidden the way back.
  const sub = must(
    await supabase
      .from("billing_subscriptions")
      .select("status, ended_on, downgraded_at, plan")
      .eq("farm_id", farmId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    "closed:subscription",
  ) as { status: string; ended_on: string | null; downgraded_at: string | null; plan: string } | null;

  const role = await effectiveFarmRole(farmId, profile);
  const canReopen = role === "owner" || role === "manager";
  // Where it stands, from the database (20261115120000): a cancellation in its owner's 90 days
  // of reading, an unpaid account whose 90 days are over, or a Rapid Rise hold.
  const life = await farmLifecycle(supabase, farmId);
  // Three ways to be closed and they are not the same conversation. A farm Rapid Rise
  // suspended must not be told "your payments stopped", and a farm that cancelled on
  // purpose should not be told it lapsed. An unpaid account stays suspended on its
  // subscription after its window (life.reason 'unpaid'); paying what it owes reopens it.
  const reason =
    life?.reason === "cancelled" || sub?.status === "cancelled"
      ? "cancelled"
      : life?.reason === "unpaid" || sub?.status === "downgraded"
        ? "unpaid"
        : "suspended";
  const ended = life?.ended_on ?? sub?.ended_on ?? null;
  const lead = reason === "cancelled" && ended
    ? fill(t("closed.reason.cancelledOn", locale), { date: shortDate(ended, locale) })
    : t(`closed.reason.${reason}`, locale);
  const frame = { profile, farmId, title: t("closed.title", locale), error: sp.error, locale };
  if (!canReopen) return <GatePage {...frame} lead={`${lead} ${reason === "suspended" ? "" : t("closed.askOwner", locale)}`.trim()} />;

  // What the button charges, for somebody who may pay (service client: a manager reads none of it through their own).
  const bill = reason === "unpaid" ? await stoppedBill(createServiceClient(), farmId, "closed") : null;
  const owes = !!bill?.paying && bill.payCents > 0;
  const farm = farmId !== profile.farm_id ? farmId : null;

  return (
    <GatePage {...frame} lead={lead} closable={role === "owner" && farmId === profile.farm_id}>
      {bill ? (
        <GatePayCard
          label={t("activate.amount", locale)}
          headline={owes ? rands(bill.payCents) : t("activate.unknown", locale)}
          figure={owes}
          lines={[
            bill.paying ? { text: fill(t("billing.invoiceLine", locale), { ref: bill.paying.invoice_ref }) } : null,
            bill.stillOverdueCents > 0 ? { text: fill(t("suspended.moreOverdue", locale), { amount: rands(bill.stillOverdueCents) }) } : { text: t("closed.payOpens", locale) },
          ]}
          button={owes ? fill(t("billing.payNow", locale), { amount: rands(bill.payCents) }) : t("suspended.pay", locale)}
          settling={bill.settling} action={payToReopen} farm={farm} here={farm ? `/closed?farm=${farm}` : "/closed"} locale={locale}
        />
      ) : null}
      {reason === "cancelled" ? (
        <Card id="pay">
          <Standing label={t("closed.againLabel", locale)} headline={t("closed.againTitle", locale)} lines={[{ text: t("closed.againBody", locale) }]}>
            <NextSteps>
              {/* Asked first: once it is started again the records can only be taken when it is paid. */}
              <ConfirmDialog
                action={reopenFarm} tone="brand" triggerVariant="primary" triggerLabel={t("closed.reopen", locale)}
                title={t("closed.reopenTitle", locale)} intro={t("closed.reopenIntro", locale)}
                consequencesTitle={t("billing.cancelWhatHappens", locale)}
                consequences={[
                  t("closed.payOpens", locale),
                  ...(mayExport(life, role === "owner") ? [t("closed.reopenDownload", locale)] : []),
                ]}
                confirmLabel={t("closed.reopen", locale)} cancelLabel={t("confirm.keepIt", locale)} closeLabel={t("ui.close", locale)}
              >
                {farm ? <input type="hidden" name="farm" value={farm} /> : null}
              </ConfirmDialog>
            </NextSteps>
          </Standing>
        </Card>
      ) : null}
      <RecordsCard life={life} isOwner={role === "owner"} farmId={farmId} locale={locale} />
    </GatePage>
  );
}
