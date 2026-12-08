import { createHash, timingSafeEqual } from "node:crypto";

/**
 * A presented secret against the configured one, in constant time, for the ops routes
 * (`/api/health/live`, `/api/ops/watchdog-alert`). Both sides are hashed first, so the comparison
 * never throws on a length difference (timingSafeEqual does) and never leaks one through timing.
 * An unset or blank configured secret matches nothing.
 */
export function secretMatches(given: string | null | undefined, expected: string | null | undefined): boolean {
  const want = expected?.trim();
  const have = given?.trim();
  if (!want || !have) return false;
  const a = createHash("sha256").update(have).digest();
  const b = createHash("sha256").update(want).digest();
  return timingSafeEqual(a, b);
}

/** The token of an `Authorization: Bearer <token>` header, or null. */
export function bearerToken(header: string | null | undefined): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return match ? match[1] : null;
}
