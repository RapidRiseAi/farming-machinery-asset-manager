import { randomUUID } from "node:crypto";
import SignupForm from "@/app/(public)/signup/signup-form";
import { requireRole } from "@/lib/auth";
import { billingSiteUrl, chargingEnabled } from "@/lib/billing/config";
import { t } from "@/lib/i18n";
import { createTestOwner } from "./actions";
import { PageContainer, PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

export default async function TestSignupPage({ searchParams }: {
  searchParams: Promise<{ error?: string }>;
}) {
  const profile = await requireRole(["rr_admin"]);
  const locale = profile.lang;
  const email = "qa-" + randomUUID().replaceAll("-", "") + "@fleetwise.test";
  const ready = chargingEnabled("test") && !!billingSiteUrl();
  return (
    <PageContainer size="wide">
      <PageHeader title={t("adminBilling.testBanner", locale)} back={{ href: "/admin/billing", label: t("adminBilling.title", locale) }} />
      <p role="status" className="max-w-prose rounded-xl border border-callout-warn-edge bg-callout-warn-bg px-4 py-3 text-sm text-callout-warn-ink">
        {t(ready ? "adminBilling.testExplain" : "adminBilling.testDisabled", locale)}
      </p>
      {ready ? (
        <SignupForm testEmail={email} searchParams={searchParams} submit={createTestOwner.bind(null, email)} />
      ) : null}
    </PageContainer>
  );
}
