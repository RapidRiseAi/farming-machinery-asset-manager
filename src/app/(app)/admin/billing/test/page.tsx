import { randomUUID } from "node:crypto";
import Link from "next/link";
import SignupForm from "@/app/(public)/signup/signup-form";
import { requireRole } from "@/lib/auth";
import { billingSiteUrl, chargingEnabled } from "@/lib/billing/config";
import { t } from "@/lib/i18n";
import { createTestOwner } from "./actions";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function TestSignupPage({ searchParams }: {
  searchParams: Promise<{ error?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const email = "qa-" + randomUUID().replaceAll("-", "") + "@fleetwise.test";
  const ready = chargingEnabled("test") && !!billingSiteUrl();
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <Link href="/admin/billing" className={buttonVariants({ variant: "secondary", size: "sm" })}>
        {t("adminBilling.title", locale)}
      </Link>
      <div className="rounded-md border border-gold-500 bg-gold-100 p-4 text-sand-900">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{t("adminBilling.testBanner", locale)}</h1>
        <p className="mt-2">{t(ready ? "adminBilling.testExplain" : "adminBilling.testDisabled", locale)}</p>
      </div>
      {ready ? (
        <SignupForm testEmail={email} searchParams={searchParams} submit={createTestOwner.bind(null, email)} />
      ) : null}
    </div>
  );
}
