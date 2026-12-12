import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export { phoneNumber } from "./phone";

export function linkMessageToken(value: string | undefined): string | null {
  return value?.trim().match(/^LINK\s+([a-f0-9]{64})$/i)?.[1].toLowerCase() ?? null;
}

export function hashLinkToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function validSignature(raw: string, header: string | null, secret: string): boolean {
  if (!secret || !header || !/^sha256=[a-f0-9]{64}$/.test(header)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(header.slice(7), "hex"));
}

export function equalSecret(left: string, right: string): boolean {
  return Boolean(left && right) && timingSafeEqual(createHash("sha256").update(left).digest(), createHash("sha256").update(right).digest());
}

export function validWorkerAuthorization(header: string | null, secrets: readonly (string | undefined)[]): boolean {
  return secrets.some(secret => Boolean(secret) && equalSecret(header ?? "", `Bearer ${secret}`));
}

const messageSchema = z.object({
  id: z.string().min(1).max(300),
  from: z.string().regex(/^[1-9][0-9]{7,14}$/).optional(),
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string(),
  text: z.object({ body: z.string().max(10000) }).optional(),
  interactive: z.object({
    button_reply: z.object({ id: z.string().max(100) }).optional(),
    list_reply: z.object({ id: z.string().max(200) }).optional(),
  }).optional(),
  // Voice notes and photos arrive as a media id; the worker fetches the file (20261104210000).
  audio: z.object({ id: z.string().min(1).max(300), mime_type: z.string().max(100).optional() }).optional(),
  image: z.object({
    id: z.string().min(1).max(300), mime_type: z.string().max(100).optional(), caption: z.string().max(10000).optional(),
  }).optional(),
});

export type WebhookMessage = z.infer<typeof messageSchema>;
export const UNSUPPORTED_MESSAGE = "[unsupported message]";

/**
 * What the inbox stores for one message: text (a reply or button id; a photo's caption),
 * and for a voice note or photo the media id the worker fetches. Anything else (video,
 * document, sticker, location) is the unsupported marker, and so is text over the inbox's
 * 2000-character limit.
 */
export function inboundContent(message: WebhookMessage): {
  text: string; media: { kind: "audio" | "image"; id: string; mime: string | null } | null;
} {
  const plain = (value: string | undefined) => ({
    text: value && value.length <= 2000 ? value : UNSUPPORTED_MESSAGE, media: null,
  });
  if (message.type === "text") return plain(message.text?.body);
  // A tapped button or list row arrives as its id, which is what the person would have typed.
  if (message.type === "interactive") return plain(message.interactive?.button_reply?.id ?? message.interactive?.list_reply?.id);
  if (message.type === "audio" && message.audio) {
    return { text: "", media: { kind: "audio", id: message.audio.id, mime: message.audio.mime_type ?? null } };
  }
  if (message.type === "image" && message.image) {
    return {
      text: (message.image.caption ?? "").trim().slice(0, 2000),
      media: { kind: "image", id: message.image.id, mime: message.image.mime_type ?? null },
    };
  }
  return plain(undefined);
}
const envelopeSchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({
    id: z.string(),
    changes: z.array(z.object({ field: z.string(), value: z.object({
      metadata: z.object({ phone_number_id: z.string() }).optional(),
      messages: z.array(messageSchema).max(100).optional(),
      statuses: z.array(z.object({
        id: z.string().max(300),
        status: z.enum(["sent", "delivered", "read", "failed"]),
        // Meta's pricing on a delivered or read status (per-message pricing): billable is
        // deprecated in favour of type and category; both are read (20261118120200).
        pricing: z.object({
          billable: z.boolean().optional(),
          pricing_model: z.string().max(20).optional(),
          type: z.string().max(60).optional(),
          category: z.string().max(60).optional(),
        }).optional(),
      })).max(100).optional(),
    }) })).max(100),
  })).max(100),
});

export function parseWebhook(body: unknown, waba: string, phoneId: string) {
  const parsed = envelopeSchema.safeParse(body);
  if (!parsed.success) return null;
  return parsed.data.entry.filter(e => e.id === waba).flatMap(e => e.changes)
    .filter(c => c.field === "messages" && c.value.metadata?.phone_number_id === phoneId)
    .map(c => c.value);
}

/** Meta's free-form reply window is measured from the user's message, not receipt. */
export function replyWindowOpen(messageAt: string, now = Date.now()): boolean {
  const at = Date.parse(messageAt);
  return Number.isFinite(at) && at <= now + 300_000 && now - at < 24 * 60 * 60 * 1000;
}
