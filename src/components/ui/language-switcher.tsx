"use client";

import { usePathname } from "next/navigation";
import { setLanguage } from "@/app/(app)/actions";
import type { Locale } from "@/lib/i18n";
import { cn } from "./cn";

/**
 * Per-user language switch (FR-18.1): a two-state EN / AF segmented control. Each
 * button submits the `setLanguage` server action (which updates the signed-in user's
 * `users.language` and revalidates the layout), so the whole app re-renders in the
 * chosen language. Shown in the app shell on every page.
 */
export function LanguageSwitcher({ current, label }: { current: Locale; label: string }) {
  const pathname = usePathname();
  const options: Locale[] = ["en", "af"];
  return (
    <form
      action={setLanguage}
      aria-label={label}
      className="inline-flex items-center gap-0.5 rounded-xl bg-sand-100 p-1"
    >
      <input type="hidden" name="next" value={pathname} />
      {options.map((lng) => (
        <button
          key={lng}
          type="submit"
          name="lang"
          value={lng}
          aria-pressed={current === lng}
          className={cn(
            // 48px on a phone (the More sheet footer), stepping down once there is a mouse.
            "focus-ring inline-flex min-h-[48px] min-w-[52px] items-center justify-center rounded-lg px-3 text-xs font-semibold uppercase transition-colors sm:min-h-[32px] sm:min-w-0",
            current === lng
              ? "bg-surface text-ink shadow-xs ring-1 ring-sand-200 dark:bg-sand-200"
              : "text-ink-muted hover:text-ink",
          )}
        >
          {lng}
        </button>
      ))}
    </form>
  );
}
