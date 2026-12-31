import Link from "next/link";
import type { ReactNode } from "react";

import { setCurrentFarm, signOut } from "@/app/(app)/actions";
import { TestBanner } from "@/components/billing/test-banner";
import { BrandMark, Wordmark } from "@/components/ui/brand-mark";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Flash } from "@/components/ui/flash";
import { MailIcon } from "@/components/ui/icons";
import { NextSteps } from "@/components/ui/next-steps";
import { PageHeader } from "@/components/ui/page-header";
import { Standing, type StandingLine } from "@/components/ui/standing";
import { SubmitButton } from "@/components/ui/submit-button";
import { accessibleFarms, type Profile } from "@/lib/auth";
import type { Settling } from "@/lib/billing/stopped-farm";
import { mailtoHref } from "@/lib/contact";
import { APP_NAME } from "@/lib/env";
import { errorMessage } from "@/lib/errors";
import { fill } from "@/lib/fill";
import { dateTime } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { COMPANY } from "@/lib/legal";

/**
 * The page of a business that cannot be used now: not paid for yet, paused, or closed (31 Dec 2026, open request 48).
 *
 * One frame for the three. Every page of the app leads here while a business is stopped, so the ways on that a menu would
 * have must be on it: another business this person belongs to (without it a member whose chosen one stopped was sent round
 * and round), a person to ask, and signing out, with the address they are signed in with. "This is not me" cannot be acted
 * on by somebody who is never told who "me" is.
 */
export async function GatePage({ profile, farmId, title, lead, error, closable = false, children, locale }: {
  profile: Profile;
  /** The business this page is about. */
  farmId: string;
  title: string;
  lead: string;
  error?: string;
  /** The owner on their own business may end it here for good. */
  closable?: boolean;
  /** What opens it again, then the records. */
  children?: ReactNode;
  locale: Lang;
}) {
  const others = (await accessibleFarms(profile)).filter((f) => f.id !== farmId);
  const row = "flex items-center justify-between gap-4";
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <BrandMark />
        <Wordmark name={APP_NAME} className="text-xl" />
      </div>
      {profile.is_test ? <TestBanner locale={locale} /> : null}
      <PageHeader title={title} lead={lead} leadAs="text" />
      <Flash tone="error" message={errorMessage(error, locale)} />

      {children}

      {others.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>{t("gate.otherFarms", locale)}</CardTitle></CardHeader>
          <div className="flex flex-wrap gap-2 max-sm:[&>*]:grow">
            {others.map((f) => (
              <form key={f.id} action={setCurrentFarm}>
                <input type="hidden" name="farm_id" value={f.id} />
                <input type="hidden" name="next" value="/home" />
                <SubmitButton variant="secondary" fullWidth>{fill(t("gate.useFarm", locale), { farm: f.name })}</SubmitButton>
              </form>
            ))}
          </div>
        </Card>
      ) : null}

      <footer className="flex flex-col gap-3 border-t border-edge-soft pt-5 text-sm text-ink-muted">
        <div className={row}>
          <p className="min-w-0">{t("gate.help", locale)}</p>
          <a href={mailtoHref(COMPANY.email, title) ?? undefined} className={buttonVariants({ variant: "secondary", size: "sm", className: "shrink-0" })}>
            <MailIcon className="shrink-0 text-base" />{t("gate.emailUs", locale)}
          </a>
        </div>
        {closable ? (
          <div className={row}>
            <p className="min-w-0">{t("closure.settingsLine", locale)}</p>
            <Link href="/close-account" className={buttonVariants({ variant: "secondary", size: "sm", className: "shrink-0" })}>{t("closure.settingsLink", locale)}</Link>
          </div>
        ) : null}
        <form action={signOut} className={row}>
          <p className="min-w-0 break-words">{fill(t("gate.signedInAs", locale), { email: profile.email ?? "" })}</p>
          <SubmitButton variant="secondary" size="sm" className="shrink-0">{t("gate.signOut", locale)}</SubmitButton>
        </form>
      </footer>
    </main>
  );
}

/**
 * Paying, which is what opens it: the amount, what it is for, and the button.
 *
 * While a payment is out on this bill there is no second Pay: it is the one press that could take the money twice, and the
 * database refuses it. But a payment page that was opened and closed again is not money on its way. It read "we are waiting
 * on your bank" with nothing to press but Refresh, for half an hour (31 Dec 2026); going back to the same page is safe
 * (`beginCheckout` gives the same one), so that is offered, as on the billing page.
 */
export function GatePayCard({ label, headline, figure, lines, button, settling, action, farm, here, children, locale }: {
  label: string;
  headline: string;
  figure?: boolean;
  lines: (StandingLine | null)[];
  button: string;
  settling: Settling | null;
  action: (formData: FormData) => Promise<void>;
  /** The business, when it is not this person's own. */
  farm: string | null;
  /** This page, to look again. */
  here: string;
  /** Paying in another way. Not while a payment is out: that could end in paying it twice. */
  children?: ReactNode;
  locale: Lang;
}) {
  const which = farm ? <input type="hidden" name="farm" value={farm} /> : null;
  if (settling) {
    return (
      <Card id="pay">
        <Standing
          label={t("billing.statPayment", locale)}
          headline={t(settling.resume ? "billing.unfinishedTitle" : "billing.statChecking", locale)}
          lines={[{ text: fill(t(settling.resume ? "billing.unfinishedBody" : "billing.waitBody", locale), { date: dateTime(settling.since, locale) }) }]}
        >
          <NextSteps>
            {settling.resume ? <form action={action}>{which}<SubmitButton variant="primary">{t("billing.carryOnPaying", locale)}</SubmitButton></form> : null}
            {/* A plain address: looking again can repeat nothing. */}
            <Link href={here} className={buttonVariants({ variant: "secondary" })}>{t("activate.settlingRefresh", locale)}</Link>
          </NextSteps>
        </Standing>
      </Card>
    );
  }
  return (
    <Card id="pay" className="flex flex-col gap-4">
      <Standing label={label} headline={headline} figure={figure} lines={lines}>
        <NextSteps><form action={action}>{which}<SubmitButton variant="primary">{button}</SubmitButton></form></NextSteps>
      </Standing>
      {children}
    </Card>
  );
}
