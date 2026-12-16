"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Tells FLEETWISE that this person's chats have reached them, so senders see two grey ticks
 * (20261216160000): when the app opens or comes back to the front, and every two minutes while it is
 * in front. One small call; nothing is shown.
 */
export function ChatDelivered() {
  useEffect(() => {
    let last = 0;
    const mark = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 20_000) return;
      last = Date.now();
      void createClient().rpc("chat_mark_delivered").then(() => undefined, () => undefined);
    };
    mark();
    const onVisible = () => mark();
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(mark, 120_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
