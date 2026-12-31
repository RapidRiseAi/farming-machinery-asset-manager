import Link from "next/link";

import { dismissSetupCard } from "@/app/(app)/dashboard/actions";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { t, type Lang } from "@/lib/i18n";
import type { SetupProgress } from "@/lib/setup-progress";

/**
 * "Finish setting up": where the business is (a bar), the next step and one button. On the
 * dashboard, and at the top of the vehicle list where the plan has no dashboard: those owners
 * never saw it before (30 Dec 2026).
 */
export function SetupCard({
  setup,
  from,
  locale,
}: {
  setup: SetupProgress;
  /** The screen it stands on: "Hide" comes back to it. */
  from: "/dashboard" | "/machines";
  locale: Lang;
}) {
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink">{t("dashboard.setupTitle", locale)}</p>
          <p className="mt-0.5 text-sm text-ink-muted">
            {t("dashboard.setupNext", locale).replace("{step}", t(`onboarding.${setup.next.key}Title`, locale))}
          </p>
        </div>
        <form action={dismissSetupCard} className="-mr-2 -mt-2 shrink-0">
          <input type="hidden" name="from" value={from} />
          <SubmitButton variant="ghost" size="sm">{t("dashboard.setupHide", locale)}</SubmitButton>
        </form>
      </div>
      <div className="flex items-center gap-3">
        <span
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={setup.total}
          aria-valuenow={setup.done}
          aria-label={t("dashboard.setupTitle", locale)}
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-100"
        >
          <span className="block h-full rounded-full bg-brand-600" style={{ width: `${Math.round((setup.done / setup.total) * 100)}%` }} />
        </span>
        <span className="shrink-0 text-xs font-medium tabular-nums text-ink-muted">
          {t("dashboard.setupProgress", locale).replace("{done}", String(setup.done)).replace("{total}", String(setup.total))}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link href={setup.next.cta} className={buttonVariants({ variant: "primary", size: "sm" })}>{t(setup.next.ctaKey, locale)}</Link>
        <Link href="/onboarding" className={buttonVariants({ variant: "ghost", size: "sm" })}>{t("dashboard.setupAll", locale)}</Link>
      </div>
    </Card>
  );
}
