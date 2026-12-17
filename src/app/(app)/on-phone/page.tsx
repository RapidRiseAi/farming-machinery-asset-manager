import { requireProfile } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { PageContainer } from "@/components/ui/page-header";
import { LocalRecord } from "@/components/offline/local-record";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false } };

/**
 * A record made on this phone with no signal (records made offline, 17 Dec 2026). Kept on the phone
 * with the other screens; the service worker shows it at the address of a record FLEETWISE does not
 * have yet (/jobcards/<id>), and it draws that record from the phone's own queue. Opened directly
 * it has nothing to show.
 */
export default async function OnPhonePage() {
  const profile = await requireProfile();
  return (
    <PageContainer size="narrow">
      <span className="sr-only">{t("offline.localPageTitle", profile.lang)}</span>
      <LocalRecord locale={profile.lang} />
    </PageContainer>
  );
}
