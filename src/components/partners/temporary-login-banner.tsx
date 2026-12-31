import { t, type Lang } from "@/lib/i18n";
import { APP_NAME } from "@/lib/env";
import { CONTRACTOR_MAX_DAYS } from "@/lib/partner-access";
import { TemporaryLoginNote } from "./temporary-login-note";

/**
 * Every page a temporary contractor login opens says what it is and offers the partner account
 * (founder, 8 Dec 2026: every temporary login promotes joining), without getting in the way of
 * the job they came to do: the whole story on their home page, one line everywhere else.
 */
export function TemporaryLoginBanner({ home, locale }: { home: string; locale: Lang }) {
  return (
    <TemporaryLoginNote
      home={home}
      title={t("contractor.tempTitle", locale)}
      body={t("contractor.tempBody", locale)
        .replace("{days}", String(CONTRACTOR_MAX_DAYS))
        .replaceAll("{app}", () => APP_NAME)}
      cta={t("contractor.tempCta", locale)}
    />
  );
}
