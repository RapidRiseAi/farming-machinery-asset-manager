"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireProfile, requireUsableFarm } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { errorCode } from "@/lib/action-errors";
import { CONFLICT_COLUMNS, decisionValues, type ConflictRow } from "@/lib/conflicts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An owner or a manager decides which change to a record is right (20261217090000). The database
 * checks who may decide, applies the choice as their own edit and tells the two people.
 * Deciding twice answers "already decided", so a repeated tap or a replayed offline save is harmless.
 */
export async function decideConflict(formData: FormData) {
  const id = String(formData.get("conflict_id") ?? "");
  if (!UUID.test(id)) redirect("/conflicts?error=not-found");
  const profile = await requireProfile();
  const supabase = await createClient();
  const { data, error } = await supabase.from("edit_conflicts").select(CONFLICT_COLUMNS).eq("id", id).maybeSingle();
  if (error) redirect(`/conflicts/${id}?error=${errorCode(error, "conflicts:read")}`);
  if (!data) redirect("/conflicts?error=not-found");
  const conflict = data as unknown as ConflictRow;
  if (conflict.status !== "open") redirect(`/conflicts/${id}?error=already-decided`);
  // A stopped business decides nothing (the database refuses too).
  if (conflict.farm_id) await requireUsableFarm(conflict.farm_id, profile);
  const values = decisionValues(conflict, formData);
  if (!values) redirect(`/conflicts/${id}?error=conflict-choice`);
  const { data: outcome, error: rpcError } = await supabase.rpc("resolve_edit_conflict", {
    p_conflict: id,
    p_values: values,
  });
  if (rpcError) redirect(`/conflicts/${id}?error=${errorCode(rpcError, "conflicts:decide")}`);
  if (outcome === "record-gone") redirect(`/conflicts/${id}?error=conflict-record-gone`);
  revalidatePath("/conflicts");
  redirect(`/conflicts/${id}?decided=1`);
}

/**
 * An owner or a manager marks a flag (records that do not add up, 20261218130000) as looked at, with
 * what they found. The database checks who may, and that the business is open; marking it twice is
 * harmless. Fixing the record itself happens where the record is kept.
 */
export async function checkRecordFlag(formData: FormData) {
  const id = String(formData.get("flag_id") ?? "");
  if (!UUID.test(id)) redirect("/conflicts?error=not-found");
  const profile = await requireProfile();
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);
  const supabase = await createClient();
  const { data: flag, error: readError } = await supabase.from("record_flags").select("id, farm_id").eq("id", id).maybeSingle();
  if (readError) redirect(`/conflicts?error=${errorCode(readError, "flags:read")}#flags`);
  if (!flag) redirect("/conflicts?error=not-found#flags");
  // A stopped business marks nothing (the database refuses too).
  await requireUsableFarm((flag as { farm_id: string }).farm_id, profile);
  const { error } = await supabase.rpc("check_record_flag", { p_flag: id, p_note: note || null });
  if (error) redirect(`/conflicts?error=${errorCode(error, "flags:check")}#flags`);
  revalidatePath("/conflicts");
  redirect("/conflicts?checked=1#flags");
}
