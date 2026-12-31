import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireProfileHere, currentPlan } from "@/lib/auth";
import { START_COOKIE, destinationsFor, resolveStartPath, standardHomeFor } from "@/lib/preferences";

/**
 * Post-login dispatch. A magic link is generated before anyone has signed in, so it
 * cannot know the role it will land as, it points here, and here we know.
 *
 * A person may choose their own start page on /account (`fw_start`, per device). It is
 * honoured only while it is still a screen their role and plan can open; a promotion, a
 * downgrade or a hand-edited cookie falls back to the role's standard home.
 */
export default async function HomeDispatchPage({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const profile = await requireProfileHere();
  const { role } = profile;
  const { plan } = await currentPlan(profile);
  const stored = (await cookies()).get(START_COOKIE)?.value;
  const start = resolveStartPath(stored, destinationsFor(role, plan), standardHomeFor(role, plan));
  // How a payment for another business went, said by `CheckoutNotice` on whichever page this is.
  const { checkout } = await searchParams;
  redirect(checkout === "paid" || checkout === "pending" || checkout === "failed" ? `${start}?checkout=${checkout}` : start);
}
