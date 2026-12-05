"use client";

import { menuItemClass } from "@/components/ui/menu-item";
import { DocumentsIcon } from "@/components/ui/icons";
import { printPage } from "@/lib/native/files";
import { showNotice } from "@/lib/notice";

/**
 * "Print" as a row in an `ActionMenu` (the reports Export menu).
 *
 * `ActionMenu` deliberately does not close on click, and printing with the sheet still
 * open puts the sheet on paper. So this first sends the menu an Escape, which its
 * `Overlay` already handles (the keydown bubbles through the portal to React's
 * handler), and prints once the sheet is gone.
 */
export function PrintMenuItem({ label, updateLabel, dismissLabel }: { label: string; updateLabel: string; dismissLabel: string }) {
  return (
    <button
      type="button"
      className={menuItemClass()}
      onClick={(e) => {
        e.currentTarget.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        // The app prints through Android (lib/native/files.ts); an app too old for it says so.
        window.setTimeout(() => {
          void printPage(document.title).then((how) => {
            if (how === "old-app") showNotice({ tone: "error", message: updateLabel, closeLabel: dismissLabel });
          });
        }, 200);
      }}
    >
      <DocumentsIcon className="shrink-0 text-base text-sand-500" />
      {label}
    </button>
  );
}
