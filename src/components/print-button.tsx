"use client";

import { printPage } from "@/lib/native/files";
import { showNotice } from "@/lib/notice";
import { buttonVariants } from "@/components/ui/button";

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
      className={buttonVariants({ variant: "secondary", className: "print:hidden" })}
    >
      {label}
    </button>
  );
}
