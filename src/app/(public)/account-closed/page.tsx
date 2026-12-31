import { t } from "@/lib/i18n";
import { deviceLocale } from "@/lib/locale";
import { PublicNotice } from "@/components/public-notice";

/** Somewhere to land: the account they were signed in to no longer exists. */
export default async function AccountClosedPage() {
  const locale = await deviceLocale();
  return <PublicNotice tone="ok" title={t("closure.doneTitle", locale)} locale={locale}>{t("closure.doneBody", locale)}</PublicNotice>;
}
