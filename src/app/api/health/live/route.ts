import { NextResponse } from "next/server";

import { reportApiTokenFault } from "@/lib/api-token-fault";
import { getServiceRoleKey, getSupabaseEnv } from "@/lib/env";
import { runLiveCheck } from "@/lib/ops/live-check";
import { secretMatches } from "@/lib/ops/secret";

/**
 * "Can a person sign in and use FLEETWISE right now?" For the outside uptime monitor
 * (UptimeRobot), every five minutes: `/api/health/live?key=<MONITOR_KEY>`.
 *
 * 200 when a fresh sign-in for the fenced monitor account reads its own row through the API;
 * 503 naming the step that failed (`auth_link`, `auth_verify`, `api`) and a code (`PGRST303`,
 * `timeout`, `http_503`, `no_profile`). `/api/health` stays the check for the scheduled runs;
 * this one is what would have caught 7 Dec, when the API refused every new sign-in while the
 * service key, and so `/api/health`, still worked (lib/ops/live-check.ts).
 *
 * Behind a key because every call makes a real sign-in: without it, anyone could make the
 * project's Auth do work on demand. A missing or wrong key is a 401; an unset MONITOR_KEY is a
 * 503 so a monitor pointed here before it is set up shows red, not green.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const noStore = { "cache-control": "no-store" };

export async function GET(request: Request) {
  const expected = process.env.MONITOR_KEY;
  if (!expected?.trim()) {
    return NextResponse.json({ ok: false, step: "config", code: "monitor_key_unset" }, { status: 503, headers: noStore });
  }
  const given = new URL(request.url).searchParams.get("key") ?? request.headers.get("x-monitor-key");
  if (!secretMatches(given, expected)) {
    return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401, headers: noStore });
  }

  let url: string, anonKey: string, serviceKey: string;
  try {
    ({ url, anonKey } = getSupabaseEnv());
    serviceKey = getServiceRoleKey();
  } catch {
    return NextResponse.json({ ok: false, step: "config", code: "supabase_env_missing" }, { status: 503, headers: noStore });
  }

  const result = await runLiveCheck({ url, anonKey, serviceKey });
  // The database's watchdog restarts the project after refusals in two different minutes
  // (20261207090000); this check is now one of the reporters, so it acts within minutes even
  // when nobody is signing in.
  if (!result.ok && result.code === "PGRST303") await reportApiTokenFault(result.code);

  return NextResponse.json(
    { ...result, checkedAt: new Date().toISOString() },
    { status: result.ok ? 200 : 503, headers: noStore },
  );
}
