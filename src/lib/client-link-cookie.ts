import { cookies } from "next/headers";

/**
 * Short-lived handoff of a client page link, from the action that made it to the card that
 * shows it, the same way `partner-link.ts` hands a farm's contractor link over.
 *
 * The link exists in plain form only here: the database keeps its SHA-256. It is a credential
 * for that client's page, so it stays out of the URL (synced history, access logs, Referer)
 * and rides in a ten-minute, httpOnly, SameSite=Strict cookie scoped to the client pages.
 */
const CLIENT_LINK_COOKIE = "fw_client_link";
const CLIENT_LINK_TTL_SECONDS = 600;
const COOKIE_PATH = "/contractor/clients";

export type FreshClientLink = { cid: string; url: string };

export async function setFreshClientLink(link: FreshClientLink): Promise<void> {
  (await cookies()).set(CLIENT_LINK_COOKIE, JSON.stringify(link), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: COOKIE_PATH,
    maxAge: CLIENT_LINK_TTL_SECONDS,
  });
}

/** The link just made for this client, if it is still in its window. Never throws. */
export async function readFreshClientLink(clientId: string): Promise<string | null> {
  const raw = (await cookies()).get(CLIENT_LINK_COOKIE)?.value;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FreshClientLink>;
    if (parsed?.cid !== clientId || typeof parsed.url !== "string") return null;
    const u = new URL(parsed.url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return parsed.url;
  } catch {
    return null;
  }
}

export async function clearFreshClientLink(): Promise<void> {
  (await cookies()).set(CLIENT_LINK_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: COOKIE_PATH,
    maxAge: 0,
  });
}
