import Link from "next/link";
import { currentFarmId, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/lib/i18n";
import { whatsappEnabled } from "@/lib/whatsapp/config";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Flash } from "@/components/ui/flash";
import { errorMessage } from "@/lib/errors";
import { ReportStolenPhone } from "@/components/account/report-stolen-phone";
import { WhatsAppSettings, type LinkStatus } from "./whatsapp-settings";

export const dynamic = "force-dynamic";

export default async function WhatsAppPage({ searchParams }: { searchParams: Promise<{ stolen?: string; error?: string }> }) {
  const profile = await requireProfile();
  const sp = await searchParams;
  const db = await createClient();
  const farmId = await currentFarmId(profile);
  const [{ data: status, error }, { data: farm }] = await Promise.all([
    db.rpc("whatsapp_link_status"),
    farmId ? db.from("farms").select("name").eq("id", farmId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return <PageContainer size="narrow">
    <PageHeader title={t("whatsapp.title", profile.lang)} lead={t("whatsapp.description", profile.lang)} />
    <Link href="/account#alerts" className="text-brand-ink underline">{t("whatsapp.back", profile.lang)}</Link>
    <Flash tone="success" message={sp.stolen ? t("account.stolenDone", profile.lang) : undefined} />
    <Flash tone="error" message={errorMessage(sp.error, profile.lang)} />
    <WhatsAppSettings locale={profile.lang} status={status as LinkStatus | null}
      enabled={whatsappEnabled() && !error} farmName={farm?.name ?? null} defaultHours={profile.is_test ? 12 : 720} />
    {/* A month of assistant is a long time for a phone to answer for its owner: block it here the
        moment it is lost or stolen (20261216120000). */}
    <ReportStolenPhone locale={profile.lang} back="/account/whatsapp" />
  </PageContainer>;
}
