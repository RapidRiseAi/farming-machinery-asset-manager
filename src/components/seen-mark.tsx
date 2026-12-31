"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

type Seen = "request" | "client-messages";

/**
 * Says that somebody has LOOKED at a page: a contractor at a new request ("They opened it" on the customer's side), or
 * at what a client sent them (31 Dec 2026, open request 48).
 *
 * From the phone, and only while the page is in front of somebody. The app also fetches these pages with nobody looking,
 * to have them without signal (lib/offline/routes.ts), and marking while the page was drawn took that for reading: a
 * client's question was "read" before the contractor had seen it. Nothing is shown and nothing waits for it; without
 * signal it is said the next time the page is opened.
 */
export function SeenMark({ what, id }: { what: Seen; id: string }) {
  useEffect(() => {
    let said = false;
    const say = () => {
      if (said || document.visibilityState !== "visible") return;
      said = true;
      void SAY[what](id).then(() => undefined, () => undefined);
    };
    say();
    document.addEventListener("visibilitychange", say);
    return () => document.removeEventListener("visibilitychange", say);
  }, [what, id]);
  return null;
}

const SAY: Record<Seen, (id: string) => Promise<unknown>> = {
  // Asked first: a page kept from earlier would write "Viewed" in the history a second time.
  request: async (id) => {
    const db = createClient();
    const { data } = await db.from("work_requests_visible").select("status").eq("id", id).maybeSingle();
    if ((data as { status?: string } | null)?.status === "requested") await db.rpc("update_work_request", { p_request: id, p_status: "viewed" });
  },
  "client-messages": async (id) => {
    await createClient().from("partner_client_messages").update({ read_at: new Date().toISOString() }).eq("client_id", id).is("read_at", null);
  },
};
