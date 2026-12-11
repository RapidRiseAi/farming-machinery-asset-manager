import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { sameOrigin } from "@/lib/security/same-origin";
import { validateWebPushSubscription } from "@/lib/push/subscription-validation";
import { nativePushConfigured } from "@/lib/push/fcm";
import { isFcmToken } from "@/lib/push/device-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Register (or refresh) the caller's device for notifications: a browser's Web Push subscription
 * (`{ endpoint, keys }`) or the Android app's Firebase token (`{ kind: "fcm", token }`).
 * `public.register_push_device` (20261211090000) does the write as the signed-in person: it hands
 * the device over from whoever used it before (a shared phone) and keeps the keys current.
 * A partner's staff, who have no business of their own, may register too.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const profile = await getProfile();
  if (!profile || !profile.active) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad-json" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "missing-subscription" }, { status: 400 });
  }
  const input = body as Record<string, unknown>;
  const uaSource = typeof input.ua === "string" ? input.ua : request.headers.get("user-agent");
  const ua = uaSource?.slice(0, 512) || null;

  let args: { p_kind: "web" | "fcm"; p_endpoint: string; p_p256dh: string | null; p_auth: string | null; p_ua: string | null };
  if (input.kind === "fcm") {
    // Without the Firebase key nothing could ever be sent to this phone: say so instead of storing it.
    if (!nativePushConfigured()) return NextResponse.json({ error: "push-not-configured" }, { status: 503 });
    if (!isFcmToken(input.token)) return NextResponse.json({ error: "invalid-subscription" }, { status: 400 });
    args = { p_kind: "fcm", p_endpoint: input.token, p_p256dh: null, p_auth: null, p_ua: ua };
  } else {
    const keys = input.keys && typeof input.keys === "object" && !Array.isArray(input.keys)
      ? input.keys as Record<string, unknown>
      : {};
    const subscription = validateWebPushSubscription({
      endpoint: input.endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
    });
    if (!subscription) return NextResponse.json({ error: "invalid-subscription" }, { status: 400 });
    args = { p_kind: "web", p_endpoint: subscription.endpoint, p_p256dh: subscription.p256dh, p_auth: subscription.auth, p_ua: ua };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("register_push_device", args);
  if (error) return NextResponse.json({ error: "subscribe-failed" }, { status: 400 });
  return NextResponse.json({ ok: true });
}
