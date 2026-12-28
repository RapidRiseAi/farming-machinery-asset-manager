import { TestBanner } from "@/components/billing/test-banner";
import Link from "next/link";
import { redirect } from "next/navigation";

import { APP_NAME } from "@/lib/env";
import { t } from "@/lib/i18n";
import { effectiveFarmRole, requireProfile } from "@/lib/auth";
import { shortDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { farmBillingGate, farmLifecycle } from "@/lib/billing/service";
import { errorMessage } from "@/lib/errors";
import { Flash } from "@/components/ui/flash";
import { signOut } from "@/app/(app)/actions";
import { payToReopen, reopenFarm } from "./actions";
import { RetrievalNotice, mayExport } from "@/components/billing/retrieval-notice";
import { DownloadLink } from "@/components/ui/download-link";
import { CompleteExport } from "@/components/export/complete-export";
import { downloadLabels } from "@/lib/interaction-labels";
import { SubmitButton } from "@/components/ui/submit-button";
import { SwitchFarm } from "@/components/billing/switch-farm";
import { BrandMark, Wordmark } from "@/components/ui/brand-mark";
import { isUuid } from "@/lib/ids";
import { buttonVariants } from "@/components/ui/button";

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
  const gate = await farmBillingGate(supabase, farmId);
  // Open again, paid, reopened, or un-suspended. Nothing to see here.
  if (gate !== "closed") redirect("/home");

  // Read through the CALLER's client, so what is shown is what they are allowed to know.
  // The SELECT policy on the billing tables is `app.is_farm_billing_admin`, so an operator
  // gets nothing back and reads the general sentence rather than their employer's
  // commercial position, which is the right outcome, not a limitation to work around.
  // must: nothing back because of RLS is the operator's answer; a failed read is not, and
  // would have told an owner the farm was suspended and hidden the way back.
  const data = must(
    await supabase
      .from("billing_subscriptions")
      .select("status, ended_on, downgraded_at, plan")
      .eq("farm_id", farmId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    "closed:subscription",
  );
  const sub = data as
    | { status: string; ended_on: string | null; downgraded_at: string | null; plan: string }
    | null;

  const farmRole = await effectiveFarmRole(farmId, profile);
  const canReopen = farmRole === "owner" || farmRole === "manager";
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
  const since = sub?.ended_on ?? sub?.downgraded_at ?? null;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex items-center gap-3">
        <BrandMark />
        <Wordmark name={APP_NAME} className="text-xl" />
      </div>

      <div className="rounded-2xl border border-sand-300 bg-surface p-6">
        {profile.is_test ? <TestBanner locale={locale} /> : null}
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{t("closed.title", locale)}</h1>
        <p className="mt-2 text-sand-700">{t(`closed.reason.${reason}`, locale)}</p>
        {since ? (
          <p className="mt-1 text-sm text-sand-600">
            {t("closed.since", locale).replace("{date}", shortDate(since, locale))}
          </p>
        ) : null}

        <p className="mt-4 rounded-lg bg-brand-tint p-3 text-sm text-ink">
          {t("closed.dataSafe", locale)}
        </p>
        <RetrievalNotice life={life} isOwner={farmRole === "owner"} locale={locale} />

        {sp.error ? (
          <div className="mt-4">
            <Flash tone="error" message={errorMessage(sp.error, locale)} />
          </div>
        ) : null}

        {canReopen && reason === "unpaid" ? (
          <form action={payToReopen} className="mt-6">
            {farmId !== profile.farm_id ? <input type="hidden" name="farm" value={farmId} /> : null}
            <SubmitButton className="w-full">{t("closed.payToReopen", locale)}</SubmitButton>
          </form>
        ) : null}
        {canReopen && reason === "cancelled" ? (
          <form action={reopenFarm} className="mt-6">
            {farmId !== profile.farm_id ? <input type="hidden" name="farm" value={farmId} /> : null}
            <SubmitButton className="w-full">
              {t("closed.reopen", locale)}
            </SubmitButton>
          </form>
        ) : null}

        {/* Their records, on the way out. This is what makes closing the door defensible:
            the product has promised since the downgrade shipped that nothing is deleted,
            and a promise you cannot act on is not one. A link, not a form, the route
            streams a file and nothing is being changed; DownloadLink keeps a second
            tap from starting a second export. */}
        {/* The owner's export while their 90 days of reading are open (20261115120000). */}
        {mayExport(life, farmRole === "owner") ? (
          <DownloadLink
            href={`/api/farm/export?farm=${farmId}`}
            className="mt-3 flex min-h-12 w-full items-center justify-center rounded-lg border border-sand-300 px-4 text-sm font-medium sm:min-h-11"
            labels={downloadLabels(locale)}
          >
            {t("closed.download", locale)}
          </DownloadLink>
        ) : null}
        {mayExport(life, farmRole === "owner") && farmId ? (
          <div className="mt-4 text-left">
            <h2 className="mb-2 text-sm font-semibold text-sand-900">{t("exportJob.title", locale)}</h2>
            <CompleteExport farmId={farmId} locale={locale} labels={downloadLabels(locale)} />
          </div>
        ) : null}

        {farmRole === "owner" && farmId === profile.farm_id ? (
          <p className="mt-3 text-center text-sm">
            <Link href="/close-account" className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("closure.settingsLink", locale)}</Link>
          </p>
        ) : null}
        <p className="mt-4 text-xs text-sand-700">
          {t("closed.help", locale).replace("{email}", "team@rapidriseai.com")}
        </p>
        <SwitchFarm profile={profile} current={farmId} locale={locale} />
      </div>

      {/* The same dead end /activate had: this screen catches every app route, so without
          a way out somebody on the wrong account is stuck on it. */}
      <form action={signOut} className="text-center">
        <p className="text-xs text-sand-600">
          {t("gate.signedInAs", locale).replace("{email}", profile.email ?? "-")}
        </p>
        <SubmitButton variant="secondary" size="sm" className="mt-1">
          {t("gate.signOut", locale)}
        </SubmitButton>
      </form>
    </main>
  );
}
