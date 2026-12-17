import { NextResponse } from "next/server";
import { processWhatsAppInbox, deliverWhatsAppNotifications, expireWhatsAppPhotos } from "@/lib/whatsapp/worker";
import { validWorkerAuthorization } from "@/lib/whatsapp/protocol";
import { createServiceClient } from "@/lib/supabase/service";
import { whatsappEnabled } from "@/lib/whatsapp/config";
import { checkWhatsAppConfiguration } from "@/lib/whatsapp/diagnostics";
import { captureError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A voice note is downloaded, heard (up to two models) and answered inside one run.
// A ten-minute voice note is heard inside the run (decision 11), as the in-app command is.
export const maxDuration = 300;

export async function GET(request: Request) {
  // The Supabase scheduler gets its own credential, scoped to this route only.
  if (!validWorkerAuthorization(request.headers.get("authorization"),
    [process.env.WHATSAPP_CRON_SECRET, process.env.CRON_SECRET])) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    if (new URL(request.url).searchParams.get("check") === "configuration") {
      return NextResponse.json(await checkWhatsAppConfiguration(), { headers: { "Cache-Control": "private, no-store" } });
    }
    if (whatsappEnabled()) {
      const { error } = await createServiceClient().rpc("whatsapp_prune");
      if (error) throw new Error("whatsapp_prune_failed");
    }
    const [inbox, notifications, photos] = await Promise.all([
      processWhatsAppInbox(1), deliverWhatsAppNotifications(), expireWhatsAppPhotos(),
    ]);
    return NextResponse.json({ inbox, notifications, photos });
  } catch (error) {
    // Fixed code and type only (the WhatsApp modules log no message text): the run failed
    // every minute with the cause lost.
    // A fixed code of our own ("whatsapp_prune_failed", "meta_send_429") is safe to keep and is what
    // makes the cause readable (Sentry FLEET-WISE-A: 1 453 failures, 3 to 13 Dec, cause lost).
    const code = error instanceof Error && /^[a-z0-9_:.-]{1,80}$/i.test(error.message) ? `: ${error.message}` : "";
    captureError(new Error(`whatsapp worker failed (${error instanceof Error ? error.name : typeof error}${code})`), { where: "cron:whatsapp" });
    return NextResponse.json({ error: "whatsapp_worker_failed" }, { status: 503 });
  }
}
