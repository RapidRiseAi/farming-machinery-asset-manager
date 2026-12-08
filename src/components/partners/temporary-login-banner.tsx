import Link from "next/link";
import { t, type Lang } from "@/lib/i18n";
import { APP_NAME } from "@/lib/env";
import { CONTRACTOR_MAX_DAYS } from "@/lib/partner-access";
import { buttonVariants } from "@/components/ui/button";

/**
 * Every page a temporary contractor login opens says what it is and what more there is
 * (founder, 8 Dec 2026: every temporary login promotes joining). One quiet line with one
 * button, above the page, never in the way of the job they came to do.
 */
export function TemporaryLoginBanner({ locale }: { locale: Lang }) {
  return (
    <div
      role="note"
      data-temporary-login=""
      className="mb-5 flex flex-col items-start gap-3 rounded-xl border border-brand-200 bg-brand-tint/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
    >
      <p className="min-w-0 text-sm text-sand-700 sm:flex-1">
        <span className="font-semibold text-sand-900">{t("contractor.tempTitle", locale)}</span>{" "}
        {t("contractor.tempBody", locale)
          .replace("{days}", String(CONTRACTOR_MAX_DAYS))
          .replaceAll("{app}", () => APP_NAME)}
      </p>
      <Link href="/become-a-partner" className={buttonVariants({ variant: "secondary", size: "sm" })}>
        {t("contractor.tempCta", locale)}
      </Link>
    </div>
  );
}
