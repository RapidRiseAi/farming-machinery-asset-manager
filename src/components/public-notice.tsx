import type { ReactNode } from "react";

import { PublicShell } from "@/components/public-shell";
import { CheckIcon, WarningIcon } from "@/components/ui/icons";
import { t, type Lang } from "@/lib/i18n";
import { deviceLocale } from "@/lib/locale";

/**
 * One thing to say to somebody who came in by a link: it is done, or the link does not work. One look for all of them
 * (31 Dec 2026: a dead link looked four different ways on five pages).
 */
export function PublicNotice({ tone, title, children, action, locale, languageSwitch }: {
  /** A tick or a warning, by shape as well as colour; nothing while the person still has to decide. */
  tone?: "ok" | "warn";
  title: string;
  children: ReactNode;
  action?: ReactNode;
  locale: Lang;
  languageSwitch?: boolean;
}) {
  return (
    <PublicShell locale={locale} languageSwitch={languageSwitch}>
      <div className="pt-4 sm:pt-10">
        <div className="rounded-2xl border border-sand-200 bg-surface p-6 shadow-xs">
          {tone ? (
            <span
              className={`mb-4 flex size-10 items-center justify-center rounded-full text-xl ${tone === "ok" ? "bg-brand-tint text-status-ok" : "bg-callout-warn-bg text-status-due"}`}
              aria-hidden="true"
            >
              {tone === "ok" ? <CheckIcon /> : <WarningIcon />}
            </span>
          ) : null}
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          <div className="mt-2 text-sand-700">{children}</div>
          {action ? <div className="mt-6">{action}</div> : null}
        </div>
      </div>
    </PublicShell>
  );
}

/**
 * A document or client page whose link leads nowhere. The general "page not found" offers the home screen and a sign-in,
 * and the customer who opened this has no account.
 */
export async function LinkNotFound() {
  const locale = await deviceLocale();
  return <PublicNotice tone="warn" title={t("join.invalidTitle", locale)} locale={locale}>{t("join.invalidBody", locale)}</PublicNotice>;
}
