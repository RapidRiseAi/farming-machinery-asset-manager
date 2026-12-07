/**
 * "Is FLEETWISE reachable from this phone?" (7 Dec 2026). A capture form asks this as it is
 * sent, because the phone's own online flag cannot be trusted: the Android app's WebView reports
 * online with no signal at all, and so does a phone on a mobile connection that carries nothing.
 * No answer in time means the capture is kept on the phone and sent later (lib/offline/reach.ts).
 *
 * Nothing behind it: no session, no database, no middleware (src/middleware.ts skips it), so it
 * answers in one round trip and says nothing to anyone.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
}
