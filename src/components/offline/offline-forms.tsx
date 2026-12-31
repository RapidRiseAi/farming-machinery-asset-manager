"use client";

import { useEffect } from "react";
import { showNotice } from "@/lib/notice";
import { installOfflineActions, readActionNames, refreshActionNames } from "@/lib/offline/forms";
import { canReachServer } from "@/lib/offline/reach";

/**
 * Makes every save in the app work offline (offline-first, phase 2, 16 Dec 2026): a save that cannot
 * reach FLEETWISE is kept on the phone and sent by itself with signal (lib/offline/forms.ts), and a
 * notice says so. It also keeps this build's action names on the phone, fetched once per build while
 * online, so a save kept today can still be sent after tomorrow's release.
 */
export function OfflineForms({ build, kept, closeLabel }: { build: string; kept: string; closeLabel: string }) {
  useEffect(
    () => installOfflineActions(() => showNotice({ tone: "success", message: kept, closeLabel })),
    [kept, closeLabel],
  );
  useEffect(() => {
    if (readActionNames()?.build === build) return;
    void canReachServer().then((ok) => {
      if (ok) void refreshActionNames();
    });
  }, [build]);
  return null;
}
