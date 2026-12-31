"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth";
import { MACHINE_TYPES } from "@/lib/machine-options";
import { errorCode } from "@/lib/action-errors";
import { isUuid } from "@/lib/ids";
import { parseTemplateLines } from "@/lib/template-lines";

export async function createTemplate(formData: FormData) {
  await requireRole(["rr_admin"]);
  const name = String(formData.get("name") ?? "").trim();
  const machineTypeRaw = String(formData.get("machine_type") ?? "");
  const machine_type = MACHINE_TYPES.includes(machineTypeRaw as (typeof MACHINE_TYPES)[number]) ? machineTypeRaw : null;
  const lines = parseTemplateLines(String(formData.get("lines") ?? ""));
  if (!name) redirect("/admin/templates?error=name-required");
  if (!lines) redirect("/admin/templates?error=template-lines");

  const supabase = await createClient();
  // farm_id null = global library template; st_ins policy allows rr_admin.
  const { error } = await supabase.from("service_templates").insert({ farm_id: null, machine_type, name, lines });
  if (error) redirect(`/admin/templates?error=${errorCode(error, "app/admin/templates/actions:createTemplate")}`);
  revalidatePath("/admin/templates");
  redirect("/admin/templates?saved=1");
}

export async function updateTemplate(formData: FormData) {
  await requireRole(["rr_admin"]);
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const machineTypeRaw = String(formData.get("machine_type") ?? "");
  const machine_type = MACHINE_TYPES.includes(machineTypeRaw as (typeof MACHINE_TYPES)[number]) ? machineTypeRaw : null;
  const lines = parseTemplateLines(String(formData.get("lines") ?? ""));
  if (!isUuid(id)) redirect("/admin/templates?error=missing-id");
  if (!name) redirect("/admin/templates?error=name-required");
  if (!lines) redirect("/admin/templates?error=template-lines");

  const supabase = await createClient();
  const { error } = await supabase.from("service_templates").update({ name, machine_type, lines }).eq("id", id);
  if (error) redirect(`/admin/templates?error=${errorCode(error, "app/admin/templates/actions:updateTemplate")}`);
  revalidatePath("/admin/templates");
  redirect("/admin/templates?saved=1");
}

export async function deleteTemplate(formData: FormData) {
  const profile = await requireRole(["rr_admin"]);
  const id = String(formData.get("id") ?? "");
  if (!isUuid(id)) redirect("/admin/templates?error=missing-id");
  const supabase = await createClient();
  const { error } = await supabase
    .from("service_templates")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);
  if (error) redirect(`/admin/templates?error=${errorCode(error, "app/admin/templates/actions:deleteTemplate")}`);
  revalidatePath("/admin/templates");
  redirect("/admin/templates?saved=1");
}
