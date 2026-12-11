/**
 * Push to the FLEETWISE Android app through Firebase Cloud Messaging's HTTP v1 API
 * (20261211090000). The app's WebView cannot receive Web Push, so the app registers a Firebase
 * token instead (lib/push/device.ts) and the delivery pass (deliver.ts) sends to it here.
 *
 * Env-gated like Web Push: without `FCM_SERVICE_ACCOUNT_JSON` (a Firebase service account's JSON
 * key, raw or base64; Vercel, Production, Sensitive) nothing is sent and the app does not offer
 * phone notifications. Node's `crypto` only: the service account signs a JWT (RS256) that Google
 * swaps for an hour-long access token, kept in memory until a minute before it ends.
 *
 * Server-only (Node runtime): never import it into a client component.
 */
import crypto from "node:crypto";

export type FcmConfig = { projectId: string; clientEmail: string; privateKey: string };
export type FcmMessage = { title: string; body: string; url: string; tag: string };
export const FCM_FETCH_TIMEOUT_MS = 10_000;
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

/** The service account from the environment, or null when Android push is not set up. */
export function getFcmConfig(env: Record<string, string | undefined> = process.env): FcmConfig | null {
  const raw = env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  let text = raw;
  if (!raw.startsWith("{")) {
    try {
      text = Buffer.from(raw, "base64").toString("utf8");
    } catch {
      return null;
    }
  }
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const projectId = json.project_id;
    const clientEmail = json.client_email;
    const privateKey = json.private_key;
    if (typeof projectId !== "string" || !/^[a-z0-9-]{4,40}$/.test(projectId)) return null;
    if (typeof clientEmail !== "string" || !clientEmail.includes("@")) return null;
    if (typeof privateKey !== "string" || !privateKey.includes("PRIVATE KEY")) return null;
    return { projectId, clientEmail, privateKey };
  } catch {
    return null;
  }
}

/** Is Android push set up on this deployment? For screens deciding whether to offer it. */
export function nativePushConfigured(): boolean {
  return getFcmConfig() !== null;
}

/** The signed request for an access token (RFC 7523), exported for its test. */
export function serviceAccountJwt(config: FcmConfig, nowSeconds: number): string {
  const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = enc({ alg: "RS256", typ: "JWT" });
  const claims = enc({ iss: config.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: nowSeconds, exp: nowSeconds + 3600 });
  const signature = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${claims}`), config.privateKey).toString("base64url");
  return `${head}.${claims}.${signature}`;
}

let cached: { key: string; token: string; until: number } | null = null;

/** Forget the cached access token (tests; and after Google refuses one). */
export function resetFcmTokenCache(): void {
  cached = null;
}

async function accessToken(config: FcmConfig, now: () => number): Promise<string> {
  const key = `${config.projectId}/${config.clientEmail}`;
  if (cached && cached.key === key && cached.until > now()) return cached.token;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(FCM_FETCH_TIMEOUT_MS),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: serviceAccountJwt(config, Math.floor(now() / 1000)),
    }).toString(),
  });
  if (!res.ok) throw new Error(`fcm-token-${res.status}`);
  const json = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof json.access_token !== "string") throw new Error("fcm-token-missing");
  const seconds = typeof json.expires_in === "number" ? json.expires_in : 3600;
  cached = { key, token: json.access_token, until: now() + Math.max(60, seconds - 60) * 1000 };
  return json.access_token;
}

/**
 * The body Firebase is sent, exported for its test. A notification message, so Android shows it
 * itself while the app is closed, on the "alerts" channel (the app creates it) with the app's
 * own small icon. `tag` is the notification's id, so a repeat replaces rather than stacks.
 */
export function fcmBody(token: string, message: FcmMessage) {
  return {
    message: {
      token,
      notification: { title: message.title, body: message.body },
      data: { url: message.url, tag: message.tag },
      android: {
        priority: "HIGH",
        ttl: "86400s",
        notification: { channel_id: "alerts", tag: message.tag, icon: "ic_stat_fleetwise", color: "#1D5B2E" },
      },
    },
  };
}

/**
 * Send one notification to one app token. Answers like Web Push does, so the delivery pass treats
 * both alike: 2xx sent; 410 the token is gone (uninstalled, signed out, replaced), prune it;
 * anything else is kept for a retry.
 */
export async function sendFcm(
  token: string,
  message: FcmMessage,
  config: FcmConfig,
  now: () => number = Date.now,
): Promise<{ statusCode: number }> {
  const bearer = await accessToken(config, now);
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${config.projectId}/messages:send`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(FCM_FETCH_TIMEOUT_MS),
    headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
    body: JSON.stringify(fcmBody(token, message)),
  });
  if (res.ok) return { statusCode: res.status };
  if (res.status === 401) resetFcmTokenCache();
  let code = "";
  try {
    const json = (await res.json()) as { error?: { status?: string; details?: { errorCode?: string }[] } };
    code = json.error?.details?.find((d) => typeof d.errorCode === "string")?.errorCode ?? json.error?.status ?? "";
  } catch {
    // A body that is not JSON says nothing about the token.
  }
  // UNREGISTERED: the app was removed or the token replaced. An INVALID_ARGUMENT on the token
  // itself cannot get better with a retry either; this pass sends nothing else that could be invalid.
  if (res.status === 404 || code === "UNREGISTERED" || (res.status === 400 && code === "INVALID_ARGUMENT")) {
    return { statusCode: 410 };
  }
  return { statusCode: res.status };
}
