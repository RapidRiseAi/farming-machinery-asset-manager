"use client";

import { printPage } from "@/lib/native/files";
import { showNotice } from "@/lib/notice";

/**
 * Print this page. In the Android app the WebView ignores window.print(), so the app prints
 * it through Android's print service (lib/native/files.ts); an app too old for that says so.
 */
export function PrintButton({
  label = "Print",
  updateLabel,
  dismissLabel,
}: {
  label?: string;
  /** Shown in an Android app older than printing in the app (1.2.0). */
  updateLabel: string;
  dismissLabel: string;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        void printPage(document.title).then((how) => {
          if (how === "old-app") showNotice({ tone: "error", message: updateLabel, closeLabel: dismissLabel });
        });
      }}
      className="focus-ring inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-edge-mid bg-surface px-4 text-sm font-semibold text-ink shadow-xs hover:bg-surface-hover sm:min-h-[40px] print:hidden"
    >
      {label}
    </button>
  );
}
