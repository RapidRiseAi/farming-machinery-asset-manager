import { createHash, randomBytes } from "node:crypto";
import { CLIENT_PAGE_UPLOAD_MAX_BYTES } from "@/lib/limits";

/**
 * A partner's link for one client (20261208170000): a page with the vehicles the partner
 * looks after for them, their open quotes and invoices, and a short form back to the partner.
 *
 * The database keeps only the token's SHA-256; the link exists in the clear once, when it is
 * made. The page itself has no anon database access: the server resolves the token with the
 * service role (`/c/[token]`), as the document link does.
 */

/** 24 random bytes in base64url. Checked before any database work, so junk costs nothing. */
export const CLIENT_LINK_TOKEN = /^[A-Za-z0-9_-]{32}$/;

/** How long a link lasts, in days. A client comes back to it, so it is long by default. */
export const CLIENT_LINK_DAY_CHOICES = [30, 90, 365] as const;
export const CLIENT_LINK_DEFAULT_DAYS = 90;

/** The catalogue's client-page cap: one server action, under Vercel's 4.5 MB body limit. */
export const CLIENT_UPLOAD_MAX_BYTES = CLIENT_PAGE_UPLOAD_MAX_BYTES;

/** What a client may send as a file, and the extension it is stored under. */
export const CLIENT_UPLOAD_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
};

/** The kinds of thing a client sends; the same list as the table's check. */
export const CLIENT_MESSAGE_KINDS = ["message", "question", "details", "payment", "file"] as const;
export type ClientMessageKind = (typeof CLIENT_MESSAGE_KINDS)[number];

/** Where a vehicle stands, set by the partner; the same list as the table's check. */
export const VEHICLE_STATUSES = ["booked", "in_service", "waiting_parts", "ready", "collected"] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

export const hashClientLinkToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function newClientLinkToken() {
  const token = randomBytes(24).toString("base64url");
  return { token, tokenHash: hashClientLinkToken(token) };
}

export function clientLinkUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/c/${token}`;
}

/** The partner's choice of how long, from a form. A missing field is the default. */
export function parseClientLinkDays(raw: FormDataEntryValue | null | undefined): number | "bad" {
  if (raw == null || raw === "") return CLIENT_LINK_DEFAULT_DAYS;
  const value = String(raw).trim();
  if (!/^\d{1,3}$/.test(value)) return "bad";
  const days = Number(value);
  return (CLIENT_LINK_DAY_CHOICES as readonly number[]).includes(days) ? days : "bad";
}

export function isClientMessageKind(value: unknown): value is ClientMessageKind {
  return typeof value === "string" && (CLIENT_MESSAGE_KINDS as readonly string[]).includes(value);
}

export function isVehicleStatus(value: unknown): value is VehicleStatus {
  return typeof value === "string" && (VEHICLE_STATUSES as readonly string[]).includes(value);
}

/**
 * Where an uploaded file is stored. The database checks the same shape before it records the
 * file (`public.client_link_submit`), so a path the server did not make is refused.
 */
export function clientUploadPath(workshopId: string, clientId: string, fileId: string, type: string): string | null {
  const ext = CLIENT_UPLOAD_TYPES[type];
  if (!ext) return null;
  return `client-uploads/${workshopId}/${clientId}/${fileId}.${ext}`;
}

/** A file from the form, or why it cannot be taken. An empty file input is "none". */
export function checkClientUpload(file: FormDataEntryValue | null):
  | { kind: "none" }
  | { kind: "ok"; file: File; type: string }
  | { kind: "too-big" }
  | { kind: "bad-type" } {
  if (!file || typeof file === "string" || file.size === 0) return { kind: "none" };
  if (file.size > CLIENT_UPLOAD_MAX_BYTES) return { kind: "too-big" };
  const type = (file.type || "").toLowerCase();
  if (!CLIENT_UPLOAD_TYPES[type]) return { kind: "bad-type" };
  return { kind: "ok", file, type };
}
