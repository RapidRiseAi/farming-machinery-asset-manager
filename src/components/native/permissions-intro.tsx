"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { isNativeApp } from "@/lib/native/platform";
import {
  PHONE_PERMISSIONS, requestPhonePermissions, type PermissionStates, type PhonePermission,
} from "@/lib/native/permissions";
import { enableNativePush } from "@/lib/push/device";
import { PUSH_PROMPT_LATER_KEY } from "@/components/push/push-prompt";
import { Button, buttonVariants } from "@/components/ui/button";
import { BellIcon, CameraIcon, CheckIcon, MicIcon, PinIcon } from "@/components/ui/icons";
import { cn } from "@/components/ui/cn";

/** Set once this phone has been shown the screen, whatever the answer. */
export const PERMISSIONS_ASKED_KEY = "fleetwise:permissions-asked";

export const PERMISSION_ICON: Record<PhonePermission, typeof BellIcon> = {
  notifications: BellIcon,
  location: PinIcon,
  microphone: MicIcon,
};

/**
 * The first start of the app on a phone (26 Dec 2026, the founder: "it prompted me to allow all
 * the permissions at the start; I want mine to do that as well"). One screen says what each
 * permission is for, "Allow all" asks Android for each in turn, and "Choose later" leaves them to be
 * asked when a feature needs them, as before. Shown once per phone; Your account, Phone permissions
 * changes them afterwards. Only in the Android app, never during a support visit.
 */
export function PermissionsIntro({ locale, userId, nativeReady }: { locale: Lang; userId: string; nativeReady: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PermissionStates | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!isNativeApp()) return;
    try {
      if (localStorage.getItem(PERMISSIONS_ASKED_KEY) === "1") return;
    } catch {
      return; // No storage: the screen could never stay answered, so it does not show.
    }
    setOpen(true);
  }, []);

  const finish = () => {
    try {
      localStorage.setItem(PERMISSIONS_ASKED_KEY, "1");
      // The alerts card would ask again straight away; this screen just asked.
      localStorage.setItem(PUSH_PROMPT_LATER_KEY, String(Date.now()));
    } catch { /* nothing to keep */ }
  };

  const allowAll = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const states = await requestPhonePermissions(PHONE_PERMISSIONS);
      // Allowed: this phone also starts receiving them now, not at the next visit.
      if (states.notifications === "granted" && nativeReady) {
        await enableNativePush(userId, t("push.channelName", locale), false).catch(() => undefined);
      }
      finish();
      setResult(states);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="perm-intro-title">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface p-5 pb-[calc(1.25rem+var(--safe-bottom,0px))] shadow-xl sm:rounded-2xl">
        <h2 id="perm-intro-title" className="text-xl font-bold tracking-tight text-ink">
          {t(result ? "phonePerm.doneTitle" : "phonePerm.introTitle", locale)}
        </h2>
        <p className="mt-1 text-sm text-ink-muted">{t(result ? "phonePerm.doneLead" : "phonePerm.introLead", locale)}</p>
        <ul className="mt-4 flex flex-col gap-3">
          {PHONE_PERMISSIONS.map((p) => {
            const Icon = PERMISSION_ICON[p];
            const state = result?.[p];
            return (
              <li key={p} className="flex items-start gap-3">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-tint text-lg text-brand-ink"><Icon /></span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                    {t(`phonePerm.${p}`, locale)}
                    {state ? (
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium",
                        state === "granted" ? "bg-callout-ok-bg text-callout-ok-ink" : "bg-callout-warn-bg text-status-due")}>
                        {t(state === "granted" ? "phonePerm.on" : "phonePerm.off", locale)}
                      </span>
                    ) : null}
                  </p>
                  <p className="text-sm text-ink-muted">{t(`phonePerm.${p}Why`, locale)}</p>
                </div>
              </li>
            );
          })}
          <li className="flex items-start gap-3">
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-sunken text-lg text-ink-muted"><CameraIcon /></span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">{t("phonePerm.camera", locale)}</p>
              <p className="text-sm text-ink-muted">{t("phonePerm.cameraWhy", locale)}</p>
            </div>
          </li>
        </ul>
        <p className="mt-4 text-xs text-ink-muted">{t("phonePerm.changeLater", locale)}</p>
        <Link href="/account#phone-permissions" className={buttonVariants({ variant: "ghost", size: "sm", className: "mt-2" })} onClick={() => { finish(); setOpen(false); }}>
          {t("phonePerm.changeLaterLink", locale)}
        </Link>
        <div className="mt-4 flex flex-col gap-2">
          {result ? (
            <Button type="button" variant="primary" size="lg" fullWidth onClick={() => setOpen(false)}>
              <CheckIcon aria-hidden /> {t("phonePerm.done", locale)}
            </Button>
          ) : (
            <>
              <Button type="button" variant="primary" size="lg" fullWidth disabled={busy} aria-busy={busy} onClick={allowAll}>
                {t(busy ? "phonePerm.asking" : "phonePerm.allowAll", locale)}
              </Button>
              <Button type="button" variant="secondary" size="lg" fullWidth disabled={busy} onClick={() => { finish(); setOpen(false); }}>
                {t("phonePerm.later", locale)}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
