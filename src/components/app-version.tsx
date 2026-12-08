"use client";

import { useEffect, useState } from "react";
import { cn } from "@/components/ui/cn";
import { nativePlatform } from "@/lib/native/platform";

/**
 * Which release this is, in small print at the very bottom of the menu (founder, 8 Dec 2026).
 *
 * The site's release is fixed when it is built (`next.config.mjs` puts the build date, in
 * SAST, and the commit into the bundle), so it is right from the first paint. Inside the
 * Android app the app's own version is a second line, read from the app after mount: it is
 * what an installed copy reports to `/admin/app-version`, and it is the number a person reads
 * out when something on their phone goes wrong. The Capacitor plugin is imported only there,
 * so a browser never downloads it.
 */
export function AppVersion({
  label,
  className,
}: {
  /** Templates: `web` holds {date} and {commit}, `android` holds {version}. */
  label: { web: string; android: string };
  className?: string;
}) {
  const [nativeVersion, setNativeVersion] = useState<string | null>(null);

  useEffect(() => {
    if (nativePlatform() !== "android") return;
    let live = true;
    (async () => {
      try {
        const { App } = await import("@capacitor/app");
        const version = (await App.getInfo()).version;
        if (live && version) setNativeVersion(version);
      } catch {
        // An app that cannot say its version still works; the web line stays.
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const web = label.web
    .replace("{date}", process.env.NEXT_PUBLIC_BUILD_DATE || "")
    .replace("{commit}", process.env.NEXT_PUBLIC_BUILD_COMMIT || "local");

  return (
    <p className={cn("text-2xs leading-4", className)} data-app-version="">
      <span className="block">{web}</span>
      {nativeVersion ? (
        <span className="block">{label.android.replace("{version}", nativeVersion)}</span>
      ) : null}
    </p>
  );
}
