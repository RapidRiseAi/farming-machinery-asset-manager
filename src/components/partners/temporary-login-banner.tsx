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
      className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-brand-200 bg-brand-tint/40 px-4 py-3"
    >
      <p className="min-w-0 flex-1 text-sm text-sand-700">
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
