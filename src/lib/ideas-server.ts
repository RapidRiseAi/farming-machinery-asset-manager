import "server-only";

import { createServiceClient } from "@/lib/supabase/service";
import { captureError } from "@/lib/observability";
import { IDEA_SCREENSHOT_BUCKET } from "@/lib/ideas";

/**
 * Short-lived links to idea screenshots (20261210090000). The bucket has no storage policy for
 * anyone signed in, so only the server can sign one; the caller passes paths from rows the
 * person was allowed to read (their own on /ideas, every one for Rapid Rise on /admin/ideas).
 * A failure leaves the links off rather than the page: the idea itself still reads.
 */
export async function signScreenshots(paths: (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(paths.filter((p): p is string => !!p))];
  const out = new Map<string, string>();
  if (wanted.length === 0) return out;
  const { data, error } = await createServiceClient()
    .storage.from(IDEA_SCREENSHOT_BUCKET)
    .createSignedUrls(wanted, 3600);
  if (error) {
    captureError(error, { where: "ideas:sign-screenshots" });
    return out;
  }
  for (const s of data ?? []) if (s.path && s.signedUrl) out.set(s.path, s.signedUrl);
  return out;
}
