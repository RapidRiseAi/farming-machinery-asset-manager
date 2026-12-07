// Can this phone reach FLEETWISE right now? (7 Dec 2026)
//
// `navigator.onLine` alone decided whether a capture was sent or kept on the phone, and it
// cannot be trusted. The Android app's WebView says "online" with no signal at all (it is never
// told of network changes without the ACCESS_NETWORK_STATE permission, which app 1.2.0 lacks),
// and a phone on a mobile connection that carries nothing says "online" too. So a reading logged
// with no signal went to the server, failed, and was never kept: "logging hours offline did not
// sync". Now a definite "offline" from the phone is believed at once, and anything else is
// checked with one small request that has to come back within a few seconds.

import { fetchWithTimeout } from "@/lib/fetch-timeout";

export const PING_PATH = "/api/public/ping";
/** Long enough for one round trip on poor farm signal; short enough that a person waits it out. */
export const PING_TIMEOUT_MS = 4_000;
/** An answer this recent is taken as still true: two captures in a row need not ask twice. */
const FRESH_MS = 8_000;

let lastReached = 0;

export async function canReachServer(
  { timeoutMs = PING_TIMEOUT_MS, fetchImpl, now = Date.now }: { timeoutMs?: number; fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  if (now() - lastReached < FRESH_MS) return true;
  try {
    const res = await fetchWithTimeout(`${PING_PATH}?at=${now()}`, { cache: "no-store", credentials: "omit", timeoutMs, fetchImpl });
    // A server that answers but fails (5xx) would fail the capture as well: keep it on the phone.
    if (!res.ok) return false;
    lastReached = now();
    return true;
  } catch {
    return false;
  }
}

/** For tests: forget the last answer. */
export function forgetReach(): void {
  lastReached = 0;
}
