"use client";

import { useEffect, useState } from "react";
import { Toast } from "@/components/ui/toast";
import { installOfflineActions, readActionNames, refreshActionNames } from "@/lib/offline/forms";
import { canReachServer } from "@/lib/offline/reach";

/**
 * Makes every save in the app work offline (offline-first, phase 2, 16 Dec 2026): a save that cannot
 * reach FLEETWISE is kept on the phone and sent by itself with signal (lib/offline/forms.ts). It also
 * keeps this build's action names on the phone, fetched once per build while online, so a save kept
 * today can still be sent after tomorrow's release.
 */
export function OfflineForms({ build, kept, closeLabel }: { build: string; kept: string; closeLabel: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => installOfflineActions(() => setShown(Date.now())), []);
  useEffect(() => {
    if (readActionNames()?.build === build) return;
    void canReachServer().then((ok) => {
      if (ok) void refreshActionNames();
    });
  }, [build]);
  if (!shown) return null;
  return (
    <div className="fixed inset-x-3 bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+0.75rem)] z-50 mx-auto max-w-md lg:bottom-6">
      <Toast key={shown} tone="success" duration={6000} message={kept} closeLabel={closeLabel} onDismissed={() => setShown(0)} />
    </div>
  );
}
