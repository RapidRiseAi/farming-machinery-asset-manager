"use client";

import { useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/i18n";
import { t } from "@/lib/i18n";
import { fetchWithTimeout } from "@/lib/fetch-timeout";
import { reportClientError } from "@/lib/client-report";
import { asError } from "@/lib/single-flight";
import {
  disableNativePush, disableWebPush, enableNativePush, enableWebPush, nativePushState, nativePushSupport,
  webPushState, webPushSupported, type DeviceState,
} from "@/lib/push/device";

type State =
  | "loading" | "unsupported" | "nativeSoon" | "nativeUpdate" | "unconfigured" | "denied" | "deniedApp"
  | "off" | "on" | "busy";
type Channel = "web" | "native";

const BUTTON =
  "focus-ring inline-flex min-h-[48px] items-center rounded-lg border border-sand-300 bg-surface px-3.5 text-sm font-medium text-sand-800 hover:bg-sand-50 disabled:opacity-60 sm:min-h-[40px]";

/**
 * Phone notifications on THIS device (FR-14.1; Android app 20261211090000). A browser subscribes
 * through Web Push; the Android app registers its Firebase token. Permission is asked only on a
 * tap. The account's own switch (`notify_push`, in the alert settings) decides whether anything is
 * sent; this row says whether this device is set up to receive it, and sends a test.
 */
export function PushToggle({
  locale,
  bare = false,
  accountPushOn,
  userId,
  nativeReady,
}: {
  locale: Lang;
  /** A plain row (no box), for a card that already frames it. */
  bare?: boolean;
  /** `users.notify_push`: when on and this device is off, the row says so. */
  accountPushOn?: boolean;
  userId: string;
  /** The server holds the Firebase key (FCM_SERVICE_ACCOUNT_JSON): the app can be offered push. */
  nativeReady: boolean;
}) {
  const [state, setState] = useState<State>("loading");
  const [channel, setChannel] = useState<Channel>("web");
  const [error, setError] = useState<string | null>(null);
  const [testNote, setTestNote] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const busy = useRef(false);
  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

  useEffect(() => {
    let cancelled = false;
    const set = (next: State) => { if (!cancelled) setState(next); };
    (async () => {
      const native = await nativePushSupport();
      if (native !== "none") {
        setChannel("native");
        if (!nativeReady) return set("nativeSoon");
        if (native === "update") return set("nativeUpdate");
        const s = await nativePushState(userId).catch((): DeviceState => "off");
        return set(s === "denied" ? "deniedApp" : s);
      }
      if (!webPushSupported()) return set("unsupported");
      if (!vapidKey) return set("unconfigured");
      set(await webPushState());
    })().catch(() => set("off"));
    return () => {
      cancelled = true;
    };
  }, [vapidKey, nativeReady, userId]);

  async function run(work: () => Promise<State>, before: State) {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setTestNote(null);
    setState("busy");
    try {
      setState(await work());
    } catch (failure) {
      if (navigator.onLine !== false) reportClientError(asError(failure), "push:toggle");
      setError(t("push.error", locale));
      setState(before);
    } finally {
      busy.current = false;
    }
  }

  const enable = () =>
    run(async () => {
      const result = channel === "native"
        ? await enableNativePush(userId, t("push.channelName", locale))
        : await enableWebPush(vapidKey as string);
      return result === "denied" ? (channel === "native" ? "deniedApp" : "denied") : result;
    }, "off");
  const disable = () =>
    run(async () => {
      if (channel === "native") await disableNativePush();
      else await disableWebPush();
      return "off";
    }, "on");

  async function sendTest() {
    if (testing) return;
    setTesting(true);
    setTestNote(null);
    try {
      const res = await fetchWithTimeout("/api/push/test", { method: "POST" });
      setTestNote(t(res.ok ? "push.testSent" : res.status === 429 ? "push.testTooSoon" : "push.testFailed", locale));
    } catch {
      setTestNote(t("push.testFailed", locale));
    } finally {
      setTesting(false);
    }
  }

  const box = bare ? "text-sm" : "rounded-lg border border-sand-200 bg-sand-50 p-3 text-sm";
  const note = (key: string) => <div className={box}><span className="text-sand-500">{t(key, locale)}</span></div>;
  if (state === "loading") return note("common.loading");
  if (state === "unsupported") return note("push.unsupported");
  if (state === "nativeSoon") return note("push.nativeApp");
  if (state === "nativeUpdate") return note("push.nativeUpdate");
  if (state === "unconfigured") return note("push.unconfigured");
  if (state === "denied") return note("push.denied");
  if (state === "deniedApp") return note("push.deniedApp");

  const on = state === "on";
  return (
    <div className={box}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-sand-800">{t("push.thisDevice", locale)}</p>
          <p className="text-xs text-sand-500">{on ? t("push.enabledHint", locale) : t("push.disabledHint", locale)}</p>
          {!on && accountPushOn ? (
            <p className="mt-1 text-xs font-medium text-status-due">{t("push.accountOnDeviceOff", locale)}</p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={on ? disable : enable}
          disabled={state === "busy"}
          aria-busy={state === "busy" || undefined}
          className={BUTTON}
        >
          {state === "busy" ? t("common.loading", locale) : on ? t("push.disable", locale) : t("push.enable", locale)}
        </button>
      </div>
      {on ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={sendTest} disabled={testing} aria-busy={testing || undefined} className={BUTTON}>
            {testing ? t("common.loading", locale) : t("push.test", locale)}
          </button>
          {testNote ? <p role="status" className="text-xs text-sand-600">{testNote}</p> : null}
        </div>
      ) : null}
      {error ? <p className="mt-2 text-xs text-status-overdue">{error}</p> : null}
    </div>
  );
}
