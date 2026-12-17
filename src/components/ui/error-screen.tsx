"use client";

import { startTransition, useEffect, useState } from "react";
import Link from "next/link";
import { unstable_isUnrecognizedActionError, useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { WarningIcon } from "@/components/ui/icons";
import { reportClientError } from "@/lib/client-report";
import { isConnectionFailure } from "@/lib/single-flight";
import { isOutageDigest } from "@/lib/outage";
import { claimStaleReload, isStaleBuildError, sessionStore } from "@/lib/stale-build";
import { t, locales, defaultLocale, type Locale } from "@/lib/i18n";

/**
 * What a page shows when it throws, for every area of the product: the signed-in app, the
 * public pages (the QR sticker, the emailed invoice) and the sign-in screens. Only the app
 * had one; the others fell through to the root fallback, an English-only "the app did not
 * start" even for an Afrikaans driver on a page that had started fine.
 *
 * Plain language, and the two things that help: try again, and a way back. "Try again"
 * asks the server for the page afresh first: `reset()` alone re-rendered the data the page
 * already had, so a failed load usually came straight back. A form whose post never got an
 * answer lands here too (React sends a rejected action to the nearest boundary); that is
 * said plainly, the save may or may not have landed, check before entering it again.
 *
 * The words go through t(); with no profile in reach, the language comes from `<html lang>`
 * (the root layout sets it from the same cookie a person's language choice writes), read
 * after mount so the first render matches the server's.
 */
export function ErrorScreen({
  error,
  reset,
  area,
  homeHref,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  /** Names the area in reports and in `data-error-boundary` (the browser checks read it). */
  area: "app" | "public" | "auth";
  /** Where "back" goes; none for a public page, which has no home to offer a stranger. */
  homeHref: string | null;
}) {
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  const [connection, setConnection] = useState(false);
  // A form posted from a screen opened before a release: Next.js 15 gives every build new action
  // ids, so the site no longer knows the one this screen sent. Nothing broke and nothing saved;
  // a reload brings the new release (DeployWatch usually reloads before this can happen).
  // `as unknown`: the check is a type guard, and narrowing `error` would leave the rest of this
  // component believing no other error can reach it.
  const staleLoad = isStaleBuildError(error);
  const updated: boolean = unstable_isUnrecognizedActionError(error as unknown) || staleLoad;
  // The database is not answering (4 Dec 2026): say so plainly, and that the data is safe.
  const down = isOutageDigest(error.digest);

  // The next screen's file belonged to the build before a release (lib/stale-build.ts):
  // reload once by itself; the card below stays as the way out if that did not cure it.
  useEffect(() => {
    if (staleLoad && claimStaleReload(sessionStore(), Date.now())) window.location.reload();
  }, [staleLoad]);

  useEffect(() => {
    const lang = document.documentElement.lang.slice(0, 2);
    if ((locales as readonly string[]).includes(lang)) setLocale(lang as Locale);
  }, []);

  useEffect(() => {
    const lost = isConnectionFailure(error, navigator.onLine !== false);
    setConnection(lost);
    console.error(error);
    // Expected after every release, and the person is told what to do: not a fault to report.
    // Expected, or already reported on the server (an outage): not a fault to report again.
    // Nor the phone's signal going (FLEET-WISE-M): the person is told, and nothing here is broken.
    if (!updated && !down && !lost) reportClientError(error, area);
  }, [error, area, updated, down]);

  if (updated) {
    return (
      <div data-error-boundary={area} data-error-kind="updated" className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6">
        <Card>
          <h1 className="text-lg font-bold text-sand-950">{t("appError.updatedTitle", locale)}</h1>
          <p className="mt-1 text-sm text-sand-600">{t(staleLoad ? "appError.updatedLoadBody" : "appError.updatedBody", locale)}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" variant="primary" onClick={() => window.location.reload()}>
              {t("appUpdate.reload", locale)}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const retry = () => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  };

  if (down) {
    return (
      <div data-error-boundary={area} data-error-kind="outage" role="alert" className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6">
        <Card>
          <h1 className="text-lg font-bold text-sand-950">{t("appError.downTitle", locale)}</h1>
          <p className="mt-1 text-sm text-sand-600">{t("appError.downBody", locale)}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" variant="primary" onClick={() => window.location.reload()}>
              {t("offline.retry", locale)}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    // `data-error-boundary` is for the gates (ui_check, spam_check), not for the person.
    <div data-error-boundary={area} className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6">
      <Card>
        <div className="flex items-start gap-3">
          <span className="mt-0.5 shrink-0 text-2xl text-status-overdue">
            <WarningIcon />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-sand-950">
              {t(connection ? "appError.connectionTitle" : "appError.title", locale)}
            </h1>
            <p className="mt-1 text-sm text-sand-600">
              {t(connection ? "appError.connectionBody" : "appError.body", locale)}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {connection ? (
            // A fresh load shows whether the save landed; re-rendering the same tree
            // would not.
            <Button type="button" variant="primary" onClick={() => window.location.reload()}>
              {t("appError.checkPage", locale)}
            </Button>
          ) : (
            <Button type="button" variant="primary" onClick={retry}>
              {t("offline.retry", locale)}
            </Button>
          )}
          {homeHref ? (
            <Link href={homeHref} className={buttonVariants({ variant: "secondary" })}>
              {t("appError.home", locale)}
            </Link>
          ) : null}
        </div>

        {error.digest ? (
          <p className="mt-4 border-t border-sand-100 pt-3 text-xs text-sand-400">
            {t("appError.reference", locale)} <span className="font-mono">{error.digest}</span>
          </p>
        ) : null}
      </Card>
    </div>
  );
}
