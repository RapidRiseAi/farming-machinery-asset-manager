import { NextResponse } from "next/server";

import { createServiceClient } from "@/lib/supabase/service";

/**
 * Can the app reach the database right now? (4 Dec 2026) Asked every minute by the database's own
 * scheduler (app.api_watchdog_tick, 20261204090000): three "down" answers in a row and it restarts
 * the Supabase project, which is what ended the outage of 3 and 4 December, when Supabase's API
 * service jammed for hours while Postgres itself was fine.
 *
 *   200 {"db":"ok"}    one small read came back;
 *   503 {"db":"down"}  it failed or took longer than 4 seconds.
 *
 * Only a definite "down" counts towards a restart: if this page cannot be reached at all (the app
 * itself is down), the database is not restarted for it. Open to anyone; it says nothing private.
 */
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 4_000;

export async function GET() {
  const started = Date.now();
  const headers = { "Cache-Control": "no-store, max-age=0" };
  try {
    const { error } = await createServiceClient()
      .from("feature_flags")
      .select("key")
      .limit(1)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) return NextResponse.json({ db: "down", code: error.code || "no-answer" }, { status: 503, headers });
    return NextResponse.json({ db: "ok", ms: Date.now() - started }, { headers });
  } catch {
    return NextResponse.json({ db: "down", code: "no-answer" }, { status: 503, headers });
  }
}
