import Link from "next/link";
import type { ReactNode } from "react";
import { APP_NAME } from "@/lib/env";
import { t, type Lang } from "@/lib/i18n";
import { BrandMark, Wordmark } from "@/components/ui/brand-mark";
import { buttonVariants } from "@/components/ui/button";
import { UiWordsProvider } from "@/components/ui/ui-words";

/**
 * What a sticker opens for somebody who is signed in (29 Dec 2026, open request 48): the app's own bar with the way
 * home, and one column under it. The page stands outside the app's menus on purpose: a driver beside a vehicle is
 * asked one question.
 */
export function QrFrame({ locale, children, centre = false }: { locale: Lang; children: ReactNode; centre?: boolean }) {
  return (
    <UiWordsProvider words={{ kept: t("ui.kept", locale), startOver: t("ui.startOver", locale) }}>
      <div className="flex min-h-dvh flex-col">
        {/* `top-safe`: below the status bar in the Android app (globals.css, --safe-top). */}
        <header className="top-safe sticky z-30 border-b border-edge-soft bg-surface/95 backdrop-blur-md">
          <div className="mx-auto flex h-16 w-full max-w-md items-center justify-between gap-3 px-4">
            <span className="flex min-w-0 items-center gap-2.5">
              <BrandMark size="sm" priority />
              <Wordmark name={APP_NAME} className="truncate" />
            </span>
            <Link href="/home" className={buttonVariants({ variant: "secondary", size: "sm" })}>
              {t("nav.driverHome", locale)}
            </Link>
          </div>
        </header>
        <main id="main" className={`mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-4 pb-10 pt-5 ${centre ? "justify-center" : ""}`}>
          {children}
        </main>
      </div>
    </UiWordsProvider>
  );
}

/** One thing said in the middle of the screen, with what to do about it. */
export function QrMessage({ icon, tone = "brand", title, body, note, children, live = false }: {
  icon: ReactNode;
  tone?: "brand" | "warn";
  title: string;
  body: string;
  /** Which vehicle it is about. */
  note?: string;
  /** The buttons. */
  children: ReactNode;
  /** Read out when it appears: a confirmation. */
  live?: boolean;
}) {
  return (
    <section
      role={live ? "status" : undefined}
      className="flex flex-col items-center gap-4 rounded-2xl border border-sand-200 bg-surface px-5 py-8 text-center shadow-card"
    >
      <span
        aria-hidden
        className={`flex size-16 items-center justify-center rounded-full text-4xl ${tone === "warn" ? "bg-callout-warn-bg text-status-due" : "bg-brand-tint text-brand-ink"}`}
      >
        {icon}
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="text-2xl font-bold leading-tight tracking-tight text-ink">{title}</h1>
        {note ? <p className="min-w-0 break-words font-semibold text-ink">{note}</p> : null}
        <p className="text-base text-ink-muted">{body}</p>
      </div>
      <div className="flex w-full flex-col gap-2.5">{children}</div>
    </section>
  );
}
