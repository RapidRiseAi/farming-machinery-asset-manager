"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { showNotice, type NoticeTone } from "@/lib/notice";

const TONE: Record<string, NoticeTone> = { paid: "success", pending: "info", failed: "error" };

/**
 * Says how a payment went to somebody who may not open the bill it was for: a manager, or an owner paying for their
 * second business. They come back from the payment page to their own start page, which said nothing at all (31 Dec 2026).
 * `/billing` says it itself, in more words.
 */
export function CheckoutNotice({ words }: { words: Record<string, string> }) {
  const state = useSearchParams().get("checkout");
  const path = usePathname();
  useEffect(() => {
    if (!state || path === "/billing" || !TONE[state] || !words[state]) return;
    showNotice({ message: words[state], tone: TONE[state] });
    const url = new URL(window.location.href);
    url.searchParams.delete("checkout");
    // `null`, as in `clear-result-params.tsx`: Next's own router then forgets the word too.
    window.history.replaceState(null, "", url);
  }, [state, path, words]);
  return null;
}
