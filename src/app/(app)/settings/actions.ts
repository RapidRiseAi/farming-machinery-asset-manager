"use server";

import { isCompanyType } from "@/lib/i18n";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth";
import { formOwnsBilling, mergeSettings } from "@/lib/settings";
import { ownsAny } from "@/lib/partial-form";
import { captureError } from "@/lib/observability";
import { errorCode } from "@/lib/action-errors";
import { withTab } from "@/components/ui/tabs-url";
import { settingsTab } from "@/lib/settings-tabs";

/**
 * Save the farm's settings.
 *
 * == Why it reads before it writes ============================================
 * `update_farm_settings` takes the WHOLE blob, so this has to send every key on every
 * save. It used to build that blob out of the submitted form alone, which was correct
 * while one form posted all eighteen keys together and became data loss the moment the
 * screen started editing one group at a time.
 *
 * So the stored blob is loaded and the form is merged over it. A form says which keys
 * it owns (`__fields`) and nothing else is read from it. The merge itself is pure and
 * tested in `src/lib/settings.test.ts`, including the case that motivated it: saving
 * quiet hours must not reset the farm's VAT rate.
 */
/** What kind of business this is. It changes the words everyone here sees, at once. */
export async function setCompanyType(formData: FormData) {
  const profile = await requireRole(["owner", "manager"]);
  if (!profile.farm_id) redirect("/settings?error=No+farm");
  const type = String(formData.get("company_type") ?? "");
  if (!isCompanyType(type)) redirect("/settings?error=signup-company");

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_company_type", { p_farm: profile.farm_id, p_type: type });
  if (error) redirect(`/settings?error=${errorCode(error, "app/settings/actions:setCompanyType")}`);

  revalidatePath("/", "layout");
  redirect("/settings?saved=1");
}

export async function updateSettings(formData: FormData) {
  // Back to the part of the page the save came from, the error too (so its dialog reopens there).
  const part = settingsTab(formData.get("settings_tab"));
  const there = (url: string) => (part ? withTab(url, part) : url);
  const profile = await requireRole(["owner", "manager"]);
  if (!profile.farm_id) redirect("/settings?error=No+farm");

  const supabase = await createClient();

  const { data: farm, error: readError } = await supabase
    .from("farms")
    .select("settings")
    .eq("id", profile.farm_id)
    .maybeSingle();
  // Stop here on a failed read: merging the form over "nothing" and saving the whole blob
  // would wipe every setting this form does not own.
  if (readError) redirect(there(`/settings?error=${errorCode(readError, "app/settings/actions:updateSettings-read")}`));

  const settings = mergeSettings(
    (farm as { settings: Record<string, unknown> | null } | null)?.settings ?? null,
    formData,
  );

  // The farm's billing identity lives in real columns, not the settings blob, it goes on
  // a tax invoice, and a jsonb key is the wrong home for something a partner's PDF reads.
  // `farms_upd` is rr_admin only by design (the row carries the plan), so the owner writes
  // these through a narrow SECURITY DEFINER RPC (0410) that can touch nothing else.
  //
  // Only called by a form that OWNS these fields: the RPC overwrites all five columns
  // from whatever it is handed, so calling it from the quiet-hours dialog would blank
  // the farm's VAT number and, with it, its ability to claim input VAT back.
  if (formOwnsBilling(formData)) {
    const billingError = (
      await supabase.rpc("update_farm_billing", {
        p_farm: profile.farm_id,
        p_trading: String(formData.get("trading_name") ?? ""),
        p_reg: String(formData.get("reg_number") ?? ""),
        p_vat: String(formData.get("vat_number") ?? ""),
        p_address: String(formData.get("billing_address") ?? ""),
        p_email: String(formData.get("billing_email") ?? ""),
      })
    ).error;
    if (billingError) redirect(there(`/settings?error=${errorCode(billingError, "app/settings/actions:updateSettings")}`));
  }

  const { error } = await supabase.rpc("update_farm_settings", { p_farm: profile.farm_id, p_settings: settings });
  if (error) redirect(there(`/settings?error=${errorCode(error, "app/settings/actions:updateSettings")}`));
  // A "due soon" window changed: every service reads it now, not at the nightly pass (20261228100000).
  // The save stood either way; a failed refresh is reported and the night corrects it.
  if (ownsAny(formData, ["due_soon_hours", "due_soon_km", "due_soon_days"])) {
    const { error: refreshError } = await supabase.rpc("service_plan_refresh_farm", { p_farm: profile.farm_id });
    if (refreshError) captureError(refreshError, { where: "settings:service-refresh" });
    revalidatePath("/machines");
    revalidatePath("/calendar");
  }
  revalidatePath("/settings");
  // A setting saved from the screen it governs goes back there (driver hours, the trip
  // report's route check). Only those screens: anything else lands on Settings.
  const back = String(formData.get("return_to") ?? "");
  const target = back === "/trips/hours" || back === "/trips/report" ? back : "/settings";
  redirect(target === "/settings" ? there("/settings?saved=1") : `${target}?saved=1`);
}
