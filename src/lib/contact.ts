/**
 * Provider-free quick-contact deep links (F12a). No WhatsApp Cloud API, no SMS
 * gateway, just links every phone already handles: `tel:`, `https://wa.me/<e164>`
 * and `mailto:`. The full WhatsApp Business integration stays deferred.
 *
 * South-African-aware normalisation: a local `0XX…` number becomes `+27XX…`, a bare
 * `27…` gains its `+`, and anything already in `+…` form is kept. Returns null when
 * there is nothing dial-able, so callers can hide the button.
 */

/** Normalise a raw phone/WhatsApp string to E.164 (e.g. "+27821234567"), or null. */
function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 6) return null; // too short to be a real number

  if (hasPlus) return `+${digits}`;
  // Local SA format: 0XXXXXXXXX (10 digits) → +27XXXXXXXXX
  if (digits.startsWith("0")) return `+27${digits.slice(1)}`;
  // Already a country code without the plus (e.g. 27..., 264...).
  return `+${digits}`;
}

/** `tel:` link for a phone number, or null when not dial-able. */
export function telHref(phone: string | null | undefined): string | null {
  const e164 = toE164(phone);
  return e164 ? `tel:${e164}` : null;
}

/**
 * `https://wa.me/<digits>` deep link with an optional prefilled message. wa.me wants
 * the number WITHOUT the leading `+`. Returns null when there is no usable number.
 */
export function waHref(
  whatsapp: string | null | undefined,
  text?: string | null
): string | null {
  const e164 = toE164(whatsapp);
  if (!e164) return null;
  const num = e164.replace(/^\+/, "");
  const base = `https://wa.me/${num}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

/** WhatsApp's own "choose a chat" link, for sending a message to a number we do not hold. */
export function waShareHref(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** A mail link's subject and message. Encoded by hand: a URLSearchParams one shows its spaces as plus signs in some mail apps. */
function mailWords(subject?: string | null, body?: string | null): string {
  const parts = [subject ? `subject=${encodeURIComponent(subject)}` : "", body ? `body=${encodeURIComponent(body)}` : ""].filter(Boolean);
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

/** `mailto:` link for a written message, with or without an address. */
export function shareMailHref(email: string | null | undefined, subject: string, body: string): string {
  const addr = (email ?? "").trim();
  return `mailto:${addr.includes("@") ? addr : ""}${mailWords(subject, body)}`;
}

/** `mailto:` link with optional subject/body, or null when there is no address. */
export function mailtoHref(
  email: string | null | undefined,
  subject?: string | null,
  body?: string | null
): string | null {
  const addr = (email ?? "").trim();
  return addr.includes("@") ? `mailto:${addr}${mailWords(subject, body)}` : null;
}

/** A South African landline or business number (011, 021, 086 …) cannot have WhatsApp on it as a rule; 06, 07 and 081 to 084 can. */
const SA_CELLPHONE = /^\+27(?:6\d|7\d|8[1-4])\d{7}$/;

function mayHaveWhatsApp(phone: string | null | undefined): boolean {
  const e164 = toE164(phone);
  return e164 != null && (!e164.startsWith("+27") || SA_CELLPHONE.test(e164));
}

/** WhatsApp with this message in it: straight to their number when it is a cellphone, else to a chat the sender picks. */
export function waSendHref(phone: string | null | undefined, text: string): string {
  return mayHaveWhatsApp(phone) ? (waHref(phone, text) as string) : waShareHref(text);
}

/** A chat with somebody: the WhatsApp number they gave, else their phone when that is a cellphone. Null when neither is. */
export function waChatHref(whatsapp: string | null | undefined, phone: string | null | undefined, text?: string | null): string | null {
  return waHref(whatsapp, text) ?? (mayHaveWhatsApp(phone) ? waHref(phone, text) : null);
}
