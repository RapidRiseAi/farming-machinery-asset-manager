"use client";

import { useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/i18n";
import { t } from "@/lib/i18n";
import { reportClientError } from "@/lib/client-report";
import { asError } from "@/lib/single-flight";
import { TOUR_SEEN_KEY } from "@/lib/tour";
import { buttonVariants } from "@/components/ui/button";
import {
  enableNativePush, enableWebPush, nativePushState, nativePushSupport, refreshNativePush, webPushSupported,
} from "@/lib/push/device";

export const PUSH_PROMPT_LATER_KEY = "fleetwise:push-prompt-later";
const DISMISS_KEY = PUSH_PROMPT_LATER_KEY;
const DISMISS_DAYS = 30;

/**
 * "Get alerts on this device" (founder, 11 December 2026: push must work). On 11 December no one
 * had ever turned push on: the switch sat deep in Your account. This card asks once, on whatever
 * page a person lands, after the first-visit tour, only where push can work and the browser or
 * phone has not been asked yet. "Not now" hides it for 30 days on this device. Mounted in the
 * signed-in layout; it also keeps the Android app's token current on each visit.
 */
export function PushPrompt({ locale, userId, nativeReady }: { locale: Lang; userId: string; nativeReady: boolean }) {
  const [mode, setMode] = useState<"hidden" | "web" | "native" | "done">("hidden");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const native = await nativePushSupport();
      if (native === "ready" && nativeReady) {
        await refreshNativePush(userId, t("push.channelName", locale)).catch(() => undefined);
      }
      try {
        if (localStorage.getItem(TOUR_SEEN_KEY) !== "1") return;
        const later = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
        if (later && Date.now() - later < DISMISS_DAYS * 86_400_000) return;
      } catch {
        return; // No storage: the card could never stay dismissed, so it does not nag.
      }
      if (native !== "none") {
        if (native !== "ready" || !nativeReady) return;
        if ((await nativePushState(userId)) === "off" && !cancelled) setMode("native");
        return;
      }
      if (!vapidKey || !webPushSupported() || Notification.permission !== "default") return;
      const reg = await navigator.serviceWorker.getRegistration();
      if (await reg?.pushManager.getSubscription()) return;
      if (!cancelled) setMode("web");
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [locale, nativeReady, userId, vapidKey]);

  if (mode === "hidden") return null;
  if (mode === "done") {
    return (
      <p role="status" className="mb-4 rounded-xl border border-callout-ok-edge bg-callout-ok-bg px-4 py-3 text-sm font-medium text-callout-ok-ink">
        {t("push.promptDone", locale)}
      </p>
    );
  }

  async function turnOn() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = mode === "native"
        ? await enableNativePush(userId, t("push.channelName", locale))
        : await enableWebPush(vapidKey as string);
      if (result === "on") setMode("done");
      else later();
    } catch (failure) {
      if (navigator.onLine !== false) reportClientError(asError(failure), "push:prompt");
      setError(t("push.error", locale));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function later() {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // Hidden for this visit at least.
    }
    setMode("hidden");
  }

  return (
    <section
      aria-labelledby="push-prompt-title"
      className="mb-4 rounded-xl border border-brand-200 bg-brand-tint/50 px-4 py-3"
      data-push-prompt=""
    >
      <h2 id="push-prompt-title" className="text-base font-semibold text-sand-900">{t("push.promptTitle", locale)}</h2>
      <p className="mt-1 text-sm text-sand-700">{t("push.promptBody", locale)}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={turnOn}
          disabled={busy}
          aria-busy={busy || undefined}
          className={buttonVariants({ variant: "primary" })}
        >
          {busy ? t("common.loading", locale) : t("push.promptOn", locale)}
        </button>
        <button
          type="button"
          onClick={later}
          disabled={busy}
          className={buttonVariants({ variant: "secondary" })}
        >
          {t("push.promptLater", locale)}
        </button>
      </div>
      {error ? <p role="alert" className="mt-2 text-xs text-status-overdue">{error}</p> : null}
    </section>
  );
}
