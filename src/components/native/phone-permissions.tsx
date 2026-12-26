"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { isNativeApp } from "@/lib/native/platform";
import {
  checkPhonePermissions, openPhoneSettings, permissionsManaged, PHONE_PERMISSIONS, requestPhonePermissions,
  type PermissionAnswer, type PermissionStates, type PhonePermission,
} from "@/lib/native/permissions";
import { enableNativePush } from "@/lib/push/device";
import { PERMISSION_ICON } from "@/components/native/permissions-intro";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";

/**
 * Your account, Phone permissions (26 Dec 2026): what FLEETWISE may use on this phone, and the way
 * to change each. "Allow" asks Android; a permission that is on, or that Android will no longer
 * ask about, changes on this app's page in the phone's settings, which the button opens: Android
 * does not let an app switch a permission off itself. The states are read again whenever the
 * person comes back from the settings. Only in the Android app.
 */
export function PhonePermissions({ locale, userId, nativeReady }: { locale: Lang; userId: string; nativeReady: boolean }) {
  const [shown, setShown] = useState(false);
  const [managed, setManaged] = useState(false);
  const [states, setStates] = useState<PermissionStates | null>(null);
  const [busy, setBusy] = useState<PhonePermission | null>(null);
  const [noSettings, setNoSettings] = useState(false);
  const busyRef = useRef(false);

  const refresh = useCallback(async () => {
    setStates(await checkPhonePermissions());
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return;
    setShown(true);
    void permissionsManaged().then(setManaged);
    void refresh();
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const allow = async (p: PhonePermission) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(p);
    try {
      const next = await requestPhonePermissions([p]);
      if (p === "notifications" && next.notifications === "granted" && nativeReady) {
        await enableNativePush(userId, t("push.channelName", locale), false).catch(() => undefined);
      }
      setStates(next);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const settings = async () => {
    setNoSettings(!(await openPhoneSettings()));
  };

  if (!shown) return null;
  const label = (s: PermissionAnswer | undefined) =>
    s === "granted" ? "phonePerm.on" : s === "denied" ? "phonePerm.off" : s === "prompt" ? "phonePerm.notAsked" : "phonePerm.unknown";

  return (
    <section id="phone-permissions" className="scroll-mt-24 border-t border-sand-100 pt-3" aria-labelledby="phone-permissions-title">
      <p id="phone-permissions-title" className="font-medium text-sand-800">{t("phonePerm.title", locale)}</p>
      <p className="text-xs text-sand-500">{t("phonePerm.lead", locale)}</p>
      <ul className="mt-2 flex flex-col divide-y divide-sand-100">
        {PHONE_PERMISSIONS.map((p) => {
          const Icon = PERMISSION_ICON[p];
          const state = states?.[p];
          // Ask while Android still asks; otherwise the phone's settings decide.
          const canAsk = state === "prompt" || state === "unknown";
          return (
            <li key={p} className="flex flex-wrap items-center gap-3 py-2.5">
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-tint text-brand-ink"><Icon /></span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                  {t(`phonePerm.${p}`, locale)}
                  {states ? (
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium",
                      state === "granted" ? "bg-callout-ok-bg text-callout-ok-ink" : state === "denied" ? "bg-callout-warn-bg text-status-due" : "bg-surface-sunken text-ink-muted")}>
                      {t(label(state), locale)}
                    </span>
                  ) : null}
                </p>
                <p className="text-xs text-ink-muted">{t(`phonePerm.${p}Why`, locale)}</p>
              </div>
              {canAsk ? (
                <Button type="button" variant="primary" size="sm" disabled={busy !== null} aria-busy={busy === p} onClick={() => void allow(p)}>
                  {t("phonePerm.allow", locale)}
                </Button>
              ) : managed ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => void settings()}>
                  {t(state === "granted" ? "phonePerm.turnOff" : "phonePerm.turnOn", locale)}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!managed || noSettings ? <p className="mt-1 text-xs text-sand-500">{t("phonePerm.settingsByHand", locale)}</p> : null}
      <p className="mt-1 text-xs text-sand-500">{t("phonePerm.cameraWhy", locale)}</p>
    </section>
  );
}
