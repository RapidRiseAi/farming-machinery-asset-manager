import { providerForFarm } from "@/lib/billing/routing";
import { NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";

import { billingSiteUrl } from "@/lib/billing/config";
import { getAttemptByReference } from "@/lib/billing/service";
import { accessibleFarms, effectiveFarmRole, getProfile } from "@/lib/auth";
import { captureError } from "@/lib/observability";

/**
 * Where Paystack returns the customer after a hosted checkout.
 *
 * == This route is INFORMATIONAL. It grants nothing and marks nothing paid. ====
 * That is the whole design, and it is not caution for its own sake: the customer's
 * browser is the one place in this flow an attacker fully controls. Anyone can open
 * `/api/billing/callback?reference=…` with any string in it, from any tab, at any time.
 * So this route never settles an attempt, never writes a payment, never touches
 * entitlement, and never stores a card.
 *
 * What actually records a payment is one of exactly two things, both server-to-server:
 * the webhook (signature-checked, then re-verified), and the nightly reconciler
 * (verifying our own reference). This route only reads what happened so the page it
 * redirects to can say something true, and it only asks about a reference WE minted for a
 * farm THIS person can administer, otherwise the endpoint would be a free oracle for
 * "does this Paystack reference exist and what is it worth", answered on our secret key.
 *
 * The redirect target is fixed (`/billing`, or `/home` for whoever may not open that bill) and
 * built from `NEXT_PUBLIC_SITE_URL`. Nothing a caller supplies reaches it, so there is no path
 * here for an open redirect.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What the billing page renders. Deliberately about the CHECKOUT, not about entitlement. */
type CheckoutState = "paid" | "pending" | "failed" | "unknown";

function back(request: Request, state: CheckoutState): NextResponse {
  return to(request, `/billing?checkout=${state}`);
}

function to(request: Request, path: `/home?checkout=${CheckoutState}` | `/billing?checkout=${CheckoutState}`): NextResponse {
  return NextResponse.redirect(`${billingSiteUrl() ?? new URL(request.url).origin}${path}`, 303);
}

export async function GET(request: Request) {
  const reference = new URL(request.url).searchParams.get("reference");

  // No session: send them to /billing, which bounces to login and back. Saying anything
  // about the reference to an unauthenticated caller would be the oracle described above.
  // An unread profile is not "signed out": the payment may well have gone through, so the
  // billing page is told "pending" and checks again, as for any other failure below.
  const profile = await getProfile().catch((error) => {
    unstable_rethrow(error);
    captureError(error, { where: "billing:callback:profile" });
    return "unread" as const;
  });
  if (profile === "unread") return back(request, "pending");
  if (!profile) return back(request, "unknown");

  if (!reference || reference.trim() === "") return back(request, "unknown");

  let answer = (state: CheckoutState) => back(request, state);
  try {
    // Deliberately the RLS-free client is NOT used for the authorization decision: the
    // attempt is looked up as the service role (a farm owner cannot read another farm's
    // attempts anyway), and then the caller's own role on THAT farm is checked before a
    // single word about it is returned.
    const { createServiceClient } = await import("@/lib/supabase/service");
    const supabase = createServiceClient();

    const attempt = await getAttemptByReference(supabase, reference.trim());
    if (!attempt) return back(request, "unknown");

    if (profile.role !== "rr_admin") {
      const farms = await accessibleFarms(profile);
      if (!farms.some((f) => f.id === attempt.farm_id)) return back(request, "unknown");
    }
    const role = await effectiveFarmRole(attempt.farm_id, profile);
    // A manager may pay for a business that is stopped and may not open `/billing`, and an owner's `/billing` is their
    // home business's. They were sent there all the same, and read "you cannot open that page" straight after paying
    // (31 Dec 2026). Home is right for both: the app when the payment is in, which says so (`CheckoutNotice`), and
    // otherwise the page of the stopped business, which says that the payment is being checked.
    if (role === "manager" || (role === "owner" && attempt.farm_id !== profile.farm_id)) answer = (state) => to(request, `/home?checkout=${state}`);
    else if (role !== "owner" && role !== "rr_admin") return back(request, "unknown");

    // Already settled by the webhook, which is the normal case, Paystack's event usually
    // beats the browser back. Report what we hold rather than making another API call.
    if (attempt.status === "succeeded") return answer("paid");
    if (attempt.status === "failed") return answer("failed");

    const provider = await providerForFarm(supabase, attempt.farm_id);
    if (!provider || !provider.enabled) return answer("pending");

    const verified = await provider.verifyTransaction(attempt.attempt_ref);
    if (!verified.ok) return answer("pending");

    switch (verified.transaction.status) {
      case "success":
        // Read as "Paystack says it went through", NOT as "we have credited it". The
        // page says the receipt is on its way; the webhook or the reconciler is what
        // actually moves the invoice, and this route stays out of it deliberately.
        return answer("paid");
      case "failed":
      case "abandoned":
        return answer("failed");
      default:
        return answer("pending");
    }
  } catch (err) {
    captureError(err, { where: "billing:callback" });
    return answer("pending");
  }
}
