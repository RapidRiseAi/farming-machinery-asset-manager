"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireFarmRole, requireProfile, type Role } from "@/lib/auth";
import { errorCode, reportUnlessRefused } from "@/lib/action-errors";
import { isUuid } from "@/lib/ids";
import { backToList } from "@/lib/back-to-list";

/** Where a fault action lands: the fault's own page when pressed there (16 Dec 2026), else the list as it was filtered. */
async function landing(formData: FormData, id: string): Promise<(result: string) => string> {
  if (formData.get("from") === "detail" && isUuid(id)) return (result) => `/faults/${id}${result}`;
  return backToList("/faults", { without: ["report"] });
}

async function faultContext(id: string, roles: readonly Role[]) {
  const profile = await requireProfile();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("faults")
    .select("farm_id")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  // A failed read is not a missing fault.
  if (error) redirect(`/faults?error=${errorCode(error, "faults:context")}`);
  const farmId = (data as { farm_id: string } | null)?.farm_id;
  if (!farmId) redirect("/faults?error=not-found");
  const auth = await requireFarmRole(farmId, roles, "/faults?error=forbidden", profile);
  return { ...auth, supabase };
}

async function updateFaultStatus(
  id: string,
  status: string,
  roles: readonly Role[],
  extra: Record<string, unknown> = {},
) {
  const { farmId, supabase } = await faultContext(id, roles);
  const { data, error } = await supabase
    .from("faults")
    .update({ status, ...extra })
    .eq("id", id)
    .eq("farm_id", farmId)
    .select("id")
    .maybeSingle();
  if (error || !data) redirect("/faults?error=save-failed");
}

export async function resolveFault(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/faults?error=missing-id");
  await updateFaultStatus(id, "resolved", ["owner", "manager", "mechanic"], {
    resolved_at: new Date().toISOString(),
  });
  revalidatePath("/faults");
  revalidatePath(`/faults/${id}`);
  revalidatePath("/driver");
  // A specific outcome word, so the page says what changed rather than "Saved.".
  redirect((await landing(formData, id))("?saved=resolved"));
}

/**
 * "Not sorted after all": a fault marked sorted by mistake, or one that came back, goes back
 * on the list. There was no way back from "It's sorted" until 6 Dec 2026, and that was one
 * tap in a menu.
 */
export async function reopenFault(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/faults?error=missing-id");
  await updateFaultStatus(id, "open", ["owner", "manager", "mechanic"], { resolved_at: null });
  revalidatePath("/faults");
  revalidatePath(`/faults/${id}`);
  revalidatePath("/driver");
  redirect((await landing(formData, id))("?saved=reopened"));
}

// == Fault lifecycle transitions (FR-7.3): Open → Acknowledged → In progress ==
const LIFECYCLE_ROLES = ["owner", "manager", "mechanic", "workshop"] as const;

/** Move a fault to `acknowledged` (someone has seen it). */
export async function acknowledgeFault(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/faults?error=missing-id");
  await updateFaultStatus(id, "acknowledged", LIFECYCLE_ROLES);
  revalidatePath("/faults");
  revalidatePath(`/faults/${id}`);
  redirect((await landing(formData, id))("?saved=acknowledged"));
}

/**
 * Move a fault to `in_progress` (work started). When nobody has it yet, whoever starts has it: the list said "In
 * progress" and could not say who (31 Dec 2026). A contractor is not one of the business's people and is not put on it.
 */
export async function startFault(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/faults?error=missing-id");
  const { farmId, supabase, profile, role } = await faultContext(id, LIFECYCLE_ROLES);
  const { data, error } = await supabase.from("faults").update({ status: "in_progress" }).eq("id", id).eq("farm_id", farmId).select("id").maybeSingle();
  if (error || !data) redirect("/faults?error=save-failed");
  if (["owner", "manager", "mechanic"].includes(role)) {
    const taken = await supabase.from("faults").update({ assigned_to: profile.id }).eq("id", id).eq("farm_id", farmId).is("assigned_to", null);
    reportUnlessRefused(taken.error, "faults:start:take");
  }
  revalidatePath("/faults");
  revalidatePath(`/faults/${id}`);
  redirect((await landing(formData, id))("?saved=started"));
}

/** Assign (or clear) the fault's owner. A blank/unknown id clears the assignee;
 *  a cross-farm id is rejected, only an active user of the fault's farm is accepted. */
export async function assignFault(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/faults?error=missing-id");
  const raw = String(formData.get("assigned_to") ?? "").trim();
  const { farmId, supabase } = await faultContext(id, ["owner", "manager", "mechanic"]);

  let assigned_to: string | null = null;
  if (raw) {
    const { data: isMember, error: memberError } = await supabase.rpc(
      "is_active_farm_member",
      { p_farm: farmId, p_user: raw },
    );
    // A failed check is not "that person is not on the farm".
    if (memberError) redirect(`/faults?error=${errorCode(memberError, "faults:assign:member")}`);
    if (isMember !== true) redirect("/faults?error=not-found");
    assigned_to = raw;
  }
  const { data, error } = await supabase
    .from("faults")
    .update({ assigned_to })
    .eq("id", id)
    .eq("farm_id", farmId)
    .select("id")
    .maybeSingle();
  if (error || !data) redirect("/faults?error=save-failed");
  revalidatePath("/faults");
  revalidatePath(`/faults/${id}`);
  redirect((await landing(formData, id))("?saved=assigned"));
}
