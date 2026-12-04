/**
 * The mark an outage carries from the server to the error screens (4 Dec 2026). A failed read
 * that means the database is not answering at all (lib/supabase/must.ts `isOutage`) is thrown
 * with the digest `FW_OUTAGE:<code>`; Next.js keeps a digest an error already has, and it is the
 * only part of a server error a page in production can still read. The screens then say
 * "we are down for a moment, your data is safe" instead of "this screen did not load".
 * No imports: the browser bundles this.
 */
export const OUTAGE_DIGEST = "FW_OUTAGE";

export function isOutageDigest(digest: string | undefined | null): boolean {
  return typeof digest === "string" && digest.startsWith(OUTAGE_DIGEST);
}
