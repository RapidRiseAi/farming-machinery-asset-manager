"use client";

import { useEffect } from "react";
import { isNativeApp } from "@/lib/native/platform";
import { inAppPath } from "@/lib/native/links";
import { resumeNativeRecording } from "@/lib/native/recorder";
import { listenForNotificationTaps } from "@/lib/push/device";
import { pushTapPath } from "@/lib/push/device-rules";
import { closeTopmost } from "@/components/ui/back-closes";

/**
 * In the Android app (B6): an emailed link to the app's own address (sign-in, invite, password
 * reset) that Android hands to the app opens that page inside it. A full load, so the server sees
 * the link's sign-in code exactly as a browser would. Mounted once in the root layout; nothing in a
 * browser.
 */
export function NativeLinks() {
  useEffect(() => {
    if (!isNativeApp()) return;
    let remove: (() => void) | null = null;
    let cancelled = false;
    void import("@capacitor/app").then(({ App }) =>
      App.addListener("appUrlOpen", ({ url }) => {
        const path = inAppPath(url, window.location.origin);
        if (path) window.location.assign(path);
      }).then((handle) => {
        if (cancelled) void handle.remove();
        else remove = () => void handle.remove();
      }),
    ).catch(() => undefined);
    return () => {
      cancelled = true;
      remove?.();
    };
  }, []);
  return null;
}

/**
 * In the Android app: the phone's Back closes what is open (a form, a menu, a question) before it leaves the page, as
 * every other app does; on the first page it puts FLEETWISE away instead of doing nothing (29 Dec 2026). Mounted once
 * in the root layout; a browser does this for itself (`back-closes.ts`).
 */
export function NativeBack() {
  useEffect(() => {
    if (!isNativeApp()) return;
    let remove: (() => void) | null = null;
    let cancelled = false;
    void import("@capacitor/app").then(({ App }) =>
      App.addListener("backButton", ({ canGoBack }) => {
        if (closeTopmost()) return;
        if (canGoBack) window.history.back();
        else void App.minimizeApp().catch(() => undefined);
      }).then((handle) => {
        if (cancelled) void handle.remove();
        else remove = () => void handle.remove();
      }),
    ).catch(() => undefined);
    return () => {
      cancelled = true;
      remove?.();
    };
  }, []);
  return null;
}

/**
 * In the Android app: the clock and battery icons stay readable over the strip behind the status
 * bar (globals.css, --safe-top). Capacitor follows the PHONE's dark mode, but FLEETWISE has its own
 * theme choice (`data-theme` on <html>), so dark icons sat on a dark strip when the two differed.
 * Follows the theme the page shows; quietly does nothing in a shell without the SystemBars plugin.
 */
export function NativeSystemBars() {
  useEffect(() => {
    if (!isNativeApp()) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const chosen = document.documentElement.getAttribute("data-theme");
      const dark = chosen === "dark" || (chosen !== "light" && media.matches);
      void import("@capacitor/core")
        .then(({ Capacitor, SystemBars, SystemBarsStyle }) => {
          if (!Capacitor.isPluginAvailable("SystemBars")) return;
          return SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
        })
        .catch(() => undefined);
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    media.addEventListener("change", apply);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", apply);
    };
  }, []);
  return null;
}

/**
 * In the Android app: carries on a drive this person was recording when the app reopens, sends
 * positions still waiting, and clears what a different person left on the phone. Mounted in the
 * signed-in layout with the signed-in person's id.
 */
export function NativeSession({ ownerId }: { ownerId: string }) {
  useEffect(() => {
    if (!isNativeApp()) return;
    void resumeNativeRecording(ownerId).catch(() => undefined);
  }, [ownerId]);
  return null;
}

/**
 * In the Android app: tapping a FLEETWISE notification opens the page it is about (20261211090000),
 * one of the app's own pages only. Mounted in the signed-in layout; the plugin holds a tap that
 * opened the app until this listens.
 */
export function NativePushTaps() {
  useEffect(() => {
    let stop: (() => void) | null = null;
    let cancelled = false;
    void listenForNotificationTaps((url) => window.location.assign(pushTapPath(url)))
      .then((remove) => {
        if (cancelled) remove();
        else stop = remove;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);
  return null;
}
