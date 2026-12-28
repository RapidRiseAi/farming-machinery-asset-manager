"use client";

import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { clearAllOfflineVoiceData } from "./offline-voice";
import { clearNativeData } from "@/lib/native/recorder";
import { forgetThisDevice } from "@/lib/push/device";
import { t, type Lang } from "@/lib/i18n";

/** Clears device-only voice blobs before allowing the server sign-out action to run. */
export function AssistantSafeSignOutForm({
  action,
  children,
  className,
  locale,
}: {
  action: NonNullable<ComponentProps<"form">["action"]>;
  children: ReactNode;
  className?: string;
  locale: Lang;
}) {
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clearingRef = useRef(false);

  return (
    <form
      action={action}
      className={className}
      // Signing out is never kept for later (offline-first): it goes now or fails as it always did.
      data-needs-signal
      onSubmit={(event) => {
        if (clearingRef.current) return;
        event.preventDefault();
        const form = event.currentTarget;
        clearingRef.current = true;
        setClearing(true);
        setError(null);
        // forgetThisDevice: the next person on this phone must not get this person's alerts.
        void Promise.all([clearAllOfflineVoiceData(), clearNativeData(), forgetThisDevice()])
          .then(() => {
            // Private staff-chat drafts belong to this login, not the next person using the device.
            try {
              for (const key of Object.keys(sessionStorage)) if (key.startsWith("fw-chat:")) sessionStorage.removeItem(key);
            } catch { /* A browser that denies session storage must still be able to sign out. */ }
            try {for(const key of Object.keys(sessionStorage))if(key.startsWith("fw-driving:"))sessionStorage.removeItem(key);}catch{}
            // A task of its own: with nothing to clear these resolve at once, inside the submit being
            // held, and the standard ignores requestSubmit there (lib/offline/capture.ts, resubmit).
            setTimeout(() => form.requestSubmit(), 0);
          })
          .catch(() => {
            clearingRef.current = false;
            setClearing(false);
            setError(t("assistant.signOutClearFailed", locale));
          });
      }}
    >
      <fieldset disabled={clearing} className="contents">
        {children}
      </fieldset>
      {error ? <p role="alert" className="mt-2 px-3 text-xs font-medium text-callout-danger-ink">{error}</p> : null}
    </form>
  );
}
