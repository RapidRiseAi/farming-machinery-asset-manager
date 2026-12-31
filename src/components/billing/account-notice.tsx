import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { InfoIcon, WarningIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import type { FarmLifecycle } from "@/lib/billing/service";
import { accountNotice, type SubscriptionRow, graceLastDay } from "@/lib/billing/view";
import { shortDate } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { fill } from "@/lib/fill";

const TONE = { info: "info", warning: "warn", error: "danger" } as const;
const INK = { info: "text-callout-info-ink", warning: "text-callout-warn-ink", error: "text-callout-danger-ink" };

/**
 * What is wrong with the account, or about to end: one notice, never two (31 Dec 2026, open request 48).
 *
 * A business in its seven days of grace was shown the same heading twice, the first time with "{amount}" and "{date}"
 * still in it. The days of grace are the lifecycle's to say; where it does not call this grace, a payment that failed is
 * simply a payment that failed. The amount, since when it is owed and the button to pay stand right under this.
 */
export function AccountNotice({ sub, life, endsOn, resume, locale }: {
  sub: SubscriptionRow | null;
  life: FarmLifecycle | null;
  /** The last day of a plan that was cancelled. */
  endsOn: string | null;
  resume: (formData: FormData) => Promise<void>;
  locale: Lang;
}) {
  const day = (on: string | null | undefined) => (on ? shortDate(on, locale) : t("ui.none", locale));
  if (life?.state === "grace") {
    return (
      <Notice tone="warning" title={t("billing.notice.graceTitle", locale)}>
        <p>{fill(t("billing.notice.graceBody", locale), { date: day(graceLastDay(life.grace_ends_on, sub?.access_extended_until)) })}</p>
        <p className="font-medium">{t("billing.notice.nothingDeleted", locale)}</p>
      </Notice>
    );
  }
  if (sub?.status === "non_renewing") {
    return (
      <Notice
        tone="warning" title={t("billing.resumeTitle", locale)}
        action={<form action={resume}><SubmitButton variant="primary">{t("billing.resumeTrigger", locale)}</SubmitButton></form>}
      >
        <p>{t("billing.resumeLead", locale).replace("{date}", day(endsOn))}</p>
      </Notice>
    );
  }
  const notice = accountNotice(sub);
  if (!notice) return null;
  const stem = notice.stem === "grace" ? "pastDue" : notice.stem;
  return (
    <Notice tone={notice.tone} title={t(`billing.notice.${stem}Title`, locale)}>
      <p>{t(`billing.notice.${stem}Body`, locale)}</p>
      {notice.offerRetry ? <p className="font-medium">{t("billing.notice.nothingDeleted", locale)}</p> : null}
    </Notice>
  );
}

function Notice({ tone, title, action, children }: { tone: keyof typeof TONE; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card tone={TONE[tone]} className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="flex min-w-0 items-start gap-3">
        <span className={cn("mt-0.5 shrink-0 text-xl", INK[tone])} aria-hidden>{tone === "info" ? <InfoIcon /> : <WarningIcon />}</span>
        <div className="flex min-w-0 flex-col gap-1.5 text-sm leading-relaxed text-ink">
          <h2 className="text-base font-bold">{title}</h2>
          {children}
        </div>
      </div>
      {action ? <div className="shrink-0 max-sm:[&_button]:w-full">{action}</div> : null}
    </Card>
  );
}
