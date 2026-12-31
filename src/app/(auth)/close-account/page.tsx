import Link from "next/link";
import { redirect } from "next/navigation";

import { effectiveFarmRole, requireProfile } from "@/lib/auth";
import { APP_NAME } from "@/lib/env";
import { errorMessage } from "@/lib/errors";
import { exportIsFresh } from "@/lib/farm-closure";
import { dateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import { downloadLabels } from "@/lib/interaction-labels";
import { must } from "@/lib/supabase/must";
import { createServiceClient } from "@/lib/supabase/service";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { CompleteExport } from "@/components/export/complete-export";
import { Flash } from "@/components/ui/flash";
import { BrandMark, Wordmark } from "@/components/ui/brand-mark";
import { PageHeader } from "@/components/ui/page-header";
import { SubmitButton } from "@/components/ui/submit-button";
import { requestClosure } from "./actions";
import { farmLifecycle } from "@/lib/billing/service";
import { mayExport } from "@/components/billing/records-card";
import { createClient } from "@/lib/supabase/server";
import { CheckIcon } from "@/components/ui/icons";
import { keepWords } from "@/components/ui/keep-words";

/**
 * Closing an account for good. The owner alone, and it deletes nothing: the last step is a
 * link in their email. It lays out exactly what goes and what stays, and hands them everything
 * first, because after that there is no way back.
 *
 * It sits outside the app's billing gate, like /closed: somebody who has cancelled or stopped
 * paying is exactly who asks for this, and deleting your data must never depend on paying
 * first. So it checks the sign-in and the owner itself, on the home account, which is the one
 * the closure deletes.
 */
export const dynamic = "force-dynamic";

export default async function CloseAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string }>;
}) {
  const profile = await requireProfile();
  const sp = await searchParams;
  const locale = profile.lang;
  const farmId = profile.farm_id;
  if (!farmId || (await effectiveFarmRole(farmId, profile)) !== "owner") redirect("/home");

  const svc = createServiceClient();
  const farm = must(
    await svc.from("farms").select("name, last_export_at").eq("id", farmId).maybeSingle(),
    "close:farm",
  ) as { name: string; last_export_at: string | null } | null;
  // Once the owner's 90 days are over no copy can be made, and that may not keep them from deleting what is left.
  const life = await farmLifecycle(await createClient(), farmId);
  const canTake = mayExport(life, true);
  const exported = exportIsFresh(farm?.last_export_at);

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <BrandMark />
          <Wordmark name={APP_NAME} className="text-xl" />
        </div>
        <Link href="/home" className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("closure.back", locale)}</Link>
      </div>
      <PageHeader
        title={t("closure.title", locale)}
        leadAs="text"
        lead={t("closure.lead", locale).replace("{business}", () => farm?.name ?? "")}
      />
      <Flash tone="error" message={errorMessage(sp.error, locale)} />
      <Flash inline tone="success" message={sp.sent ? t("closure.sentFlash", locale) : undefined} />

      <Card>
        <CardHeader><CardTitle>{t("closure.whatGoes", locale)}</CardTitle></CardHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink marker:text-ink-muted">
          {["closure.goes1", "closure.goes2", "closure.goes3", "closure.goes4"].map((key) => <li key={key}>{t(key, locale)}</li>)}
        </ul>
        <h3 className="mt-4 text-sm font-semibold text-ink">{t("closure.whatStays", locale)}</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-muted">
          {["closure.stays1", "closure.stays2", "closure.stays3"].map((key) => <li key={key}>{t(key, locale)}</li>)}
        </ul>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("closure.step1", locale)}</CardTitle></CardHeader>
        {canTake ? (
          <>
            <p className="mb-4 text-sm text-ink">{keepWords(t("closure.step1Hint", locale))}</p>
            <CompleteExport farmId={farmId} locale={locale} labels={downloadLabels(locale)} />
            {exported && farm?.last_export_at ? (
              <p className="mt-4 flex items-start gap-2 border-t border-edge-soft pt-4 text-sm font-medium text-status-ok">
                <CheckIcon className="mt-0.5 shrink-0" aria-hidden />
                {t("closure.exportedAt", locale).replace("{date}", () => dateTime(farm.last_export_at, locale))}
              </p>
            ) : null}
          </>
        ) : <p className="text-sm text-ink">{t("closure.exportOver", locale)}</p>}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("closure.step2", locale)}</CardTitle></CardHeader>
        <p className="mb-4 text-sm text-ink-muted">
          {t("closure.step2Hint", locale).replace("{email}", () => profile.email ?? "")}
        </p>
        {/* Said here and not after the press: the button could only have answered that the copy comes first. */}
        {canTake && !exported ? (
          <p className="rounded-xl bg-callout-warn-bg px-3 py-2.5 text-sm font-medium text-callout-warn-ink">{t("closure.exportNeeded", locale)}</p>
        ) : (
          <form action={requestClosure} className="space-y-3">
            <Checkbox name="understood" required label={t("closure.understood", locale)} />
            <SubmitButton variant="danger">{t("closure.send", locale)}</SubmitButton>
          </form>
        )}
      </Card>
    </main>
  );
}
