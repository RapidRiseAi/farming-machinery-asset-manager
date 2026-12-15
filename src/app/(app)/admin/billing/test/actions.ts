"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { billingSiteUrl, chargingEnabled } from "@/lib/billing/config";
import { SELF_SERVICE_MAX_FULL_SPACES } from "@/lib/billing/calculator";
import { billedSlots } from "@/lib/entitlements";
import { isCompanyType } from "@/lib/i18n";
import { TERMS_VERSION } from "@/lib/legal";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

function fail(code = "signup-failed"): never {
  redirect("/admin/billing/test?error=" + code);
}

export async function createTestOwner(email: string, form: FormData) {
  const admin = await requireRole(["rr_admin"]);
  if (admin.role !== "rr_admin" || admin.is_test || !chargingEnabled("test") || !billingSiteUrl()) fail();
  if (typeof email !== "string" || !/^qa-[a-f0-9]{32}@fleetwise[.]test$/.test(email)) fail();
  const value = (key: string) => String(form.get(key) ?? "").trim();
  const name = value("name");
  const business = value("farm_name");
  const password = String(form.get("password") ?? "");
  const company = value("company_type");
  const plan = value("plan");
  const period = value("billing_period");
  const vehicles = Number(value("vehicles"));
  const equipment = Number(value("equipment"));
  if (!name || name.length > 120) fail("signup-name");
  if (!business || business.length > 120) fail("signup-farm");
  if (password.length < 8 || password.length > 128) fail("signup-password");
  if (!isCompanyType(company)) fail("signup-company");
  if (!["essential", "professional", "complete"].includes(plan) || !["monthly", "annual"].includes(period)) fail("signup-plan");
  if (!Number.isInteger(vehicles) || vehicles < 1 || vehicles > SELF_SERVICE_MAX_FULL_SPACES) fail("signup-vehicles");
  if (!Number.isInteger(equipment) || equipment < 0 || equipment > 10000) fail("signup-equipment");
  if (value("terms") !== "on" || value("terms_version") !== TERMS_VERSION) fail("terms-required");

  const browser = await createClient();
  const service = createServiceClient();
  const created = await service.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { name },
  });
  const owner = created.data.user;
  if (created.error || !owner) fail();

  // Run under the original admin JWT so Postgres independently enforces MFA.
  const { data: farm, error } = await browser.rpc("start_paystack_test_signup", {
    p_user: owner.id, p_email: email, p_name: name, p_business: business,
    p_plan: plan, p_period: period, p_quota: billedSlots(vehicles), p_equipment: equipment,
  });
  if (error || !farm) {
    // A lost response can follow a successful commit. Only remove an orphan.
    const check = await service.from("users").select("id").eq("id", owner.id).maybeSingle();
    if (!check.error && !check.data) await service.auth.admin.deleteUser(owner.id);
    fail();
  }
  // Checked: a business without its company type or the terms accepted is not the business the
  // admin filled in (CLAUDE.md: a write before a success is checked).
  const [typeSet, termsSet] = await Promise.all([
    service.from("farms").update({ company_type: company }).eq("id", farm).eq("is_test", true),
    service.from("users").update({ terms_accepted_at: new Date().toISOString(), terms_version: TERMS_VERSION })
      .eq("id", owner.id).eq("is_test", true),
  ]);
  if (typeSet.error || termsSet.error) fail();
  // No referral, email verification or outbound welcome message for this synthetic owner.
  // Replace only this device's session. No admin tokens are passed to the new user.
  const signedOut = await browser.auth.signOut({ scope: "local" });
  if (signedOut.error) fail();
  const login = await browser.auth.signInWithPassword({ email, password });
  if (login.error) redirect("/login?email=" + encodeURIComponent(email));
  redirect("/activate");
}
