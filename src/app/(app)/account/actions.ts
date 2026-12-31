"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { currentPlan, requireProfile, requireProfileHere } from "@/lib/auth";
import {
  PREFERENCE_COOKIE_MAX_AGE,
  START_COOKIE,
  TABS_COOKIE,
  destinationsFor,
  maxTabsFor,
  parseTabs,
  pinnableDestinations,
  resolveStartPath,
} from "@/lib/preferences";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { sendVerificationEmail } from "@/lib/email/verify";
import { errorCode } from "@/lib/action-errors";
import { isUuid } from "@/lib/ids";

/**
 * A person's own account: their name, their address, their password.
 *
 * == Why this did not exist ===================================================
 * There was no way for anybody to change their own password or email address. The only
 * `updateUser` call in the whole codebase was the admin path on the team screen. Combined
 * with password recovery being the magic link, a typo'd address at sign-up was a permanent
 * lockout only Rapid Rise could undo, for somebody paying every month.
 *
 * == Why the RLS client and not the service role ==============================
 * `supabase.auth.updateUser` acts on the CALLER's own session. That is the whole guard:
 * there is no id parameter to get wrong, no way to aim it at somebody else, and no admin
 * privilege in the request path at all. The service client appears only where a
 * SECURITY DEFINER helper genuinely needs it, minting the verification hash.
 *
 * Changing an email through Supabase does NOT take effect until the new address is
 * confirmed from a link Supabase itself sends there. That is the correct behaviour and it
 * is why the screen says "we have sent a link" rather than "changed": an unconfirmed change
 * that silently took effect would be a way to lock somebody out of their own account by
 * typing a second wrong address.
 */

function bounce(code: string): never {
  redirect(`/account?error=${encodeURIComponent(code)}`);
}

export async function changeMyName(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) bounce("name-required");
  if (name.length > 120) bounce("too-long");

  const supabase = await createClient();
  const { error } = await supabase.from("users").update({ name }).eq("id", profile.id);
  if (error) bounce("save-failed");

  revalidatePath("/account");
  redirect("/account?saved=name");
}

export async function changeMyPassword(formData: FormData): Promise<void> {
  await requireProfile();
  const next = String(formData.get("password") ?? "");
  const again = String(formData.get("password_again") ?? "");

  // Matched here as well as in the browser: the browser check is a courtesy, and a form can
  // be submitted without it ever running.
  if (next.length < 8) bounce("password-short");
  if (next !== again) bounce("password-mismatch");

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) bounce("password-failed");

  redirect("/account?saved=password");
}

export async function changeMyEmail(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) bounce("signup-email");
  if (email === (profile.email ?? "").toLowerCase()) bounce("email-unchanged");

  const supabase = await createClient();
  // Supabase emails the NEW address and only swaps it once that link is followed, so
  // `public.users.email` is deliberately left alone here, it is updated when the change
  // actually lands, not when it is requested. Writing it now would leave the profile
  // claiming an address the account cannot receive mail at.
  const { error } = await supabase.auth.updateUser({ email });
  if (error) bounce("email-failed");

  redirect("/account?saved=email");
}

/** Send the verification link again, the address was mistyped, or the mail went missing. */
export async function resendVerification(): Promise<void> {
  const profile = await requireProfile();
  if (!profile.email) bounce("no-email");

  const service = createServiceClient();
  const sent = await sendVerificationEmail(service, {
    userId: profile.id,
    email: profile.email,
    name: profile.name,
    locale: profile.lang,
  });
  if (!sent.ok) {
    // An operator problem must not be reported to a farmer as though they did something
    // wrong: "our mail is not switched on" and "that address bounced" are different
    // sentences and only one of them is about them.
    const operatorProblem = sent.reason === "email-not-configured" || sent.reason === "no-site-url";
    bounce(operatorProblem ? "email-not-configured" : "email-failed");
  }

  redirect("/account?saved=verification");
}

const PREFERENCE_COOKIE = {
  path: "/",
  httpOnly: true,
  sameSite: "lax",
  maxAge: PREFERENCE_COOKIE_MAX_AGE,
} as const;

/**
 * Where the app opens on THIS device (`fw_start`). Validated against the screens the
 * role and plan can open, and read back through the same check in /home, so a stale or
 * hand-edited cookie can only ever fall back to the standard home. An empty choice means
 * "the standard one" and forgets the cookie.
 */
export async function setStartPage(formData: FormData): Promise<void> {
  const profile = await requireProfileHere();
  const { plan } = await currentPlan(profile);
  const choice = String(formData.get("start") ?? "").trim();
  const chosen = resolveStartPath(choice, destinationsFor(profile.role, plan), "");
  const store = await cookies();
  if (chosen) store.set(START_COOKIE, chosen, PREFERENCE_COOKIE);
  else store.delete(START_COOKIE);
  redirect("/account?saved=start#shortcuts");
}

/**
 * The phone bar's own screens on THIS device (`fw_tabs`, comma-separated hrefs): up to
 * `maxTabsFor(role)`, in the order ticked, each one a pinnable screen this person can
 * open. The app shell reads the cookie through the same `parseTabs` +
 * `pinnableDestinations` pair and falls back to the standard set when it is empty.
 * `reset` forgets the choice.
 */
export async function setPhoneShortcuts(formData: FormData): Promise<void> {
  const profile = await requireProfileHere();
  const { plan } = await currentPlan(profile);
  const picked =
    formData.get("reset") === "1"
      ? []
      : parseTabs(
          formData.getAll("tabs").map(String).join(","),
          pinnableDestinations(profile.role, plan),
          maxTabsFor(profile.role),
        );
  const store = await cookies();
  if (picked.length) store.set(TABS_COOKIE, picked.join(","), PREFERENCE_COOKIE);
  else store.delete(TABS_COOKIE);
  // The bar is drawn by the layout, which must re-render to show the new set.
  revalidatePath("/", "layout");
  redirect("/account?saved=shortcuts#shortcuts");
}

/**
 * Turn two-step sign-in off (B9). Every authenticator factor is removed, which Supabase
 * allows only from a session that gave a code (aal2), so a stolen password cannot switch
 * it off. Not for Rapid Rise staff: for them it is required.
 */
export async function turnOffTwoStep(): Promise<void> {
  const profile = await requireProfile();
  if (profile.role === "rr_admin") redirect("/account?error=mfa-required");
  const supabase = await createClient();
  const { data, error: listError } = await supabase.auth.mfa.listFactors();
  // A failed lookup removed nothing and then said "saved", with two-step still on.
  if (listError) redirect(`/account?error=${errorCode(listError, "account:mfa-off-list")}`);
  for (const factor of data?.all ?? []) {
    if (factor.factor_type !== "totp") continue;
    const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
    if (error) redirect("/account?error=mfa-off-failed");
  }
  revalidatePath("/account");
  redirect("/account?saved=1");
}

/** Where a phone report may return to (a form value is never a redirect target as it stands). */
const STOLEN_BACK = new Set(["/account", "/account/whatsapp", "/team"]);

/**
 * A phone reported lost or stolen is blocked at once (20261216120000, the founder's decision of
 * 16 Dec 2026): its WhatsApp link ends, phone notifications to the person's devices stop and every
 * sign-in ends except the one reporting it. The person reports their own; an owner or manager can
 * report a team member's (the database decides who may).
 */
export async function reportPhoneStolen(formData: FormData): Promise<void> {
  await requireProfile();
  const wanted = String(formData.get("back") ?? "/account");
  const back = STOLEN_BACK.has(wanted) ? wanted : "/account";
  const who = String(formData.get("user_id") ?? "");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_phone_stolen", who && isUuid(who) ? { p_user: who } : {});
  if (error) redirect(`${back}?error=${errorCode(error, "account:phone-stolen")}`);
  const r = (data ?? {}) as { whatsapp?: number; devices?: number; sessions?: number };
  revalidatePath(back);
  redirect(`${back}?stolen=1&wa=${Number(r.whatsapp) || 0}&dev=${Number(r.devices) || 0}&ses=${Number(r.sessions) || 0}`);
}
