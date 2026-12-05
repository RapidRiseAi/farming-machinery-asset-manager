"use client";

import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { CheckIcon, DownloadIcon, InfoIcon } from "@/components/ui/icons";
import { t, type Lang } from "@/lib/i18n";
import { isNativeApp } from "@/lib/native/platform";

/**
 * `beforeinstallprompt` is not in the DOM lib, it is a Chromium extension to the spec,
 * and the only way to trigger an install from a button rather than a browser menu.
 */
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type Platform = "app" | "installable" | "installed" | "ios" | "other";

/** The Android app's download (app.native_app_releases, set on /admin/app-version). */
export type AndroidRelease = { url: string; version: string };

/**
 * The "get the app" card. Five states, because the places it is opened genuinely differ
 * (5 Dec 2026, rewritten once the Android app existed):
 *   - inside the Android app: say so, and that updates come to it; nothing to install.
 *   - an Android phone in a browser: the Android app's download leads, with three steps;
 *     the home-screen web version is the second choice.
 *   - Chromium elsewhere: a real install button via `beforeinstallprompt`.
 *   - iOS Safari: no such API and no iPhone app, so Share, then Add to Home Screen.
 *   - already on a home screen: say so, rather than offering it again.
 * It used to say there was no file to download at all, which became untrue with the app,
 * and it offered "Install" inside the installed app (founder, 5 Dec 2026).
 */
export function InstallApp({ locale, android }: { locale: Lang; android: AndroidRelease | null }) {
  const [deferred, setDeferred] = useState<InstallPromptEvent | null>(null);
  const [platform, setPlatform] = useState<Platform>("other");
  const [onAndroid, setOnAndroid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<"accepted" | "dismissed" | null>(null);

  useEffect(() => {
    if (isNativeApp()) {
      setPlatform("app");
      return;
    }
    const ua = window.navigator.userAgent;
    setOnAndroid(/Android/i.test(ua));
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      // iOS reports installation here and nowhere else.
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) {
      setPlatform("installed");
      return;
    }

    const isIos = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && "ontouchend" in document);
    if (isIos) setPlatform("ios");

    function onPrompt(e: Event) {
      // Stop Chrome's own mini-infobar so the offer appears where we explain it.
      e.preventDefault();
      setDeferred(e as InstallPromptEvent);
      setPlatform("installable");
    }
    function onInstalled() {
      setPlatform("installed");
      setDeferred(null);
    }

    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install() {
    if (!deferred) return;
    setBusy(true);
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      setOutcome(choice.outcome);
      if (choice.outcome === "accepted") setPlatform("installed");
      setDeferred(null);
    } finally {
      setBusy(false);
    }
  }

  const lines = (key: string) => t(key, locale).split("\n").filter(Boolean);

  if (platform === "app") {
    return (
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-lg text-brand-ink"><CheckIcon /></span>
        <div>
          <p className="font-semibold text-ink">{t("install.inApp", locale)}</p>
          <p className="mt-0.5 text-sm text-ink-muted">{t("install.inAppHint", locale)}</p>
        </div>
      </div>
    );
  }

  const androidDownload = android ? (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-semibold text-ink">{t("install.androidTitle", locale)}</p>
        <span className="text-xs tabular-nums text-ink-muted">{t("install.androidVersion", locale).replace("{version}", android.version)}</span>
      </div>
      <a href={android.url} rel="noopener" className={buttonVariants({ variant: "primary", size: "lg", fullWidth: true })}>
        <DownloadIcon className="text-lg" />
        {t("install.androidButton", locale)}
      </a>
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-ink-muted">
        {lines("install.androidSteps").map((step) => <li key={step}>{step}</li>)}
      </ol>
    </div>
  ) : null;

  if (platform === "installed") {
    return (
      <div className="flex flex-col gap-4">
        <p className="inline-flex items-center gap-2 text-sm font-medium text-ink">
          <CheckIcon className="text-lg text-brand-ink" />
          {t("install.alreadyInstalled", locale)}
        </p>
        {onAndroid && androidDownload ? <div className="border-t border-sand-200 pt-4">{androidDownload}</div> : null}
      </div>
    );
  }

  const webInstall =
    platform === "installable" && deferred ? (
      <div className="flex flex-col gap-2">
        <Button type="button" variant={onAndroid && android ? "secondary" : "primary"} size="lg" onClick={install} disabled={busy}>
          {busy ? t("install.working", locale) : t("install.button", locale)}
        </Button>
        {outcome === "dismissed" ? <p className="text-sm text-ink-muted">{t("install.dismissed", locale)}</p> : null}
      </div>
    ) : (
      // iOS, or a browser that has not offered the prompt (already dismissed, or unsupported).
      <div className="rounded-xl bg-sand-100 p-3.5">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink">
          <InfoIcon className="text-lg text-ink-muted" />
          {platform === "ios" ? t("install.iosTitle", locale) : t("install.otherTitle", locale)}
        </p>
        <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-sm text-ink-muted">
          {lines(platform === "ios" ? "install.iosSteps" : "install.otherSteps").map((step) => <li key={step}>{step}</li>)}
        </ol>
      </div>
    );

  // An Android phone in a browser: the app first, the web version second.
  if (onAndroid && androidDownload) {
    return (
      <div className="flex flex-col gap-5">
        {androidDownload}
        <div className="flex flex-col gap-2 border-t border-sand-200 pt-4">
          <p className="text-sm font-medium text-ink-muted">{t("install.webInstead", locale)}</p>
          {webInstall}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {webInstall}
      {android && platform !== "ios" ? (
        <p className="flex items-start gap-2 border-t border-sand-200 pt-4 text-sm text-ink-muted">
          <DownloadIcon className="mt-0.5 shrink-0 text-base" />
          {t("install.androidOnPhone", locale)}
        </p>
      ) : null}
    </div>
  );
}
