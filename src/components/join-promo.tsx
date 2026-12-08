import Link from "next/link";
import { t, type Lang } from "@/lib/i18n";
import { APP_NAME } from "@/lib/env";
import { buttonVariants } from "@/components/ui/button";

/**
 * Every temporary way in shows what FLEETWISE is (founder, 8 Dec 2026): a client's view
 * page and a shared quote or invoice. Quiet, at the foot of the page, under everything the
 * person came for. A contractor's temporary login has its own banner
 * (`partners/temporary-login-banner.tsx`).
 */
export function JoinPromo({ locale }: { locale: Lang }) {
  return (
    <aside className="rounded-xl border border-sand-200 bg-sand-50 p-4 text-sm text-sand-700" data-join-promo="">
      <p className="font-semibold text-sand-900">{t("clientView.joinTitle", locale).replaceAll("{app}", () => APP_NAME)}</p>
      <p className="mt-1">{t("clientView.joinBody", locale).replaceAll("{app}", () => APP_NAME)}</p>
      <Link href="/signup" className={`${buttonVariants({ variant: "secondary", size: "sm" })} mt-3`}>
        {t("clientView.joinCta", locale)}
      </Link>
    </aside>
  );
}
