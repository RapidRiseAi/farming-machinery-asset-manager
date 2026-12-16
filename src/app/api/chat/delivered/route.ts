import { NextResponse } from "next/server";
import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { sameOrigin } from "@/lib/security/same-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "It reached my phone": called by the service worker when a staff chat notification arrives, so the
 * sender sees two grey ticks (20261216160000). Moves only the signed-in person's own positions.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "blocked" }, { status: 403 });
  const profile = await getProfile();
  if (!profile?.active) return new NextResponse(null, { status: 401 });
  const { error } = await (await createClient()).rpc("chat_mark_delivered");
  return new NextResponse(null, { status: error ? 503 : 204, headers: { "Cache-Control": "no-store" } });
}
