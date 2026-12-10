import { NextResponse, type NextRequest } from "next/server";

import { createServiceClient } from "@/lib/supabase/service";
import { captureError } from "@/lib/observability";
import { REFERRAL_COOKIE, REFERRAL_COOKIE_DAYS, referralCode } from "@/lib/referrals";

export const dynamic = "force-dynamic";

/**
 * A referral link, /r/<code> (20261210100000). Counts the visit, remembers whose link it was
 * for 90 days (the fw_ref cookie, named in the privacy notice), and sends the visitor to sign up.
 * If they sign up within that time, the new business is recorded as referred by this link.
 *
 * An unknown code or a failed count still lands on sign-up, without the cookie: the visitor
 * came to join, and a broken link must not stand in the way.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const code = referralCode(raw);
  const res = NextResponse.redirect(new URL("/signup", request.url), 303);
  if (!code) return res;

  const { data, error } = await createServiceClient().rpc("referral_open", { p_code: code });
  if (error) {
    captureError(error, { where: "referral:open" });
    return res;
  }
  if (data) {
    res.cookies.set(REFERRAL_COOKIE, code, {
      httpOnly: true,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: REFERRAL_COOKIE_DAYS * 24 * 60 * 60,
    });
  }
  return res;
}
