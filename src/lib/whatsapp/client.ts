import "server-only";
import { whatsappConfig } from "./config";

/**
 * Blue ticks and "typing..." for the message being answered (12 Dec 2026): the person sees it was
 * read and that FLEETWISE is working on it, instead of grey ticks and a reply out of nowhere. Meta
 * shows the indicator until the reply is sent or 25 seconds pass. Best effort: never throws.
 */
export async function markReadAndTyping(messageId: string | null | undefined): Promise<void> {
  if (!messageId) return;
  try {
    const config = whatsappConfig();
    await fetch(`https://graph.facebook.com/${config.version}/${config.phoneId}/messages`, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(5_000),
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: messageId, typing_indicator: { type: "text" } }),
    });
  } catch {
    // Ticks and typing are a courtesy: the answer goes out regardless.
  }
}

/** Do not log Meta's error object: it can echo message data and recipient identifiers. */
export async function sendWhatsApp(to: string, content: Record<string, unknown>): Promise<string> {
  const config = whatsappConfig();
  const response = await fetch(`https://graph.facebook.com/${config.version}/${config.phoneId}/messages`, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...content }),
  });
  if (!response.ok) throw new Error(`whatsapp_http_${response.status}`);
  const body = await response.json();
  const id = body?.messages?.[0]?.id;
  if (typeof id !== "string") throw new Error("whatsapp_response_unknown");
  return id;
}
