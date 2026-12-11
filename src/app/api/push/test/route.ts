import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { sameOrigin } from "@/lib/security/same-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Send me a test notification" (20261211090000): one in-app notice to the caller, which the
 * minute delivery job pushes to every device they turned on. At most one per half minute, checked
 * in `public.send_test_notification`. Never emailed or sent on WhatsApp.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const profile = await getProfile();
  if (!profile || !profile.active) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const supabase = await createClient();
  const { error } = await supabase.rpc("send_test_notification");
  if (error) {
    const tooSoon = error.message?.includes("push-test-too-soon");
    return NextResponse.json({ error: tooSoon ? "too-soon" : "failed" }, { status: tooSoon ? 429 : 400 });
  }
  return NextResponse.json({ ok: true });
}
