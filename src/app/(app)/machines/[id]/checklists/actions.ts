"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth";
import { withTab } from "@/components/ui/tabs-url";
import type { Role } from "@/lib/auth";
import { isChecklistFieldType, type ChecklistFieldType } from "@/lib/checklists";
import { uploadChecklistPhotoDataUrl } from "@/lib/checklist-media";
import { finishAttachment } from "@/lib/upload/server";
import { claimRequest } from "@/lib/request-claim";
import { readRequestId } from "@/lib/request-id";
import { captureError } from "@/lib/observability";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "@/lib/auth";
import { errorCode, type DbFailure } from "@/lib/action-errors";
import { errorMessage } from "@/lib/errors";
import { t, type Lang } from "@/lib/i18n";
import { isUuid } from "@/lib/ids";

// Who may FILL a checklist (pre-use inspection, service sign-off, condition report):
// the broad operational crew, including operators and linked workshops. Designing
// templates is a separate, narrower permission (see /checklists/actions.ts).
const FILL_CREW: Role[] = ["owner", "manager", "mechanic", "workshop", "operator"];

export type ChecklistValueInput = {
  template_field_id: string | null;
  sort_order: number;
  field_type: ChecklistFieldType;
  label: string;
  value_text: string | null;
  notes: string | null;
  photo_data_url: string | null;
  /** The photo sent straight to Storage under this inspection (the upload pipeline). */
  upload_intent_id?: string | null;
  /** The photo a checklist being finished already has. */
  attachment_id?: string | null;
};

export type ChecklistInstanceInput = {
  machine_id: string;
  template_id: string | null;
  template_name: string;
  status: "draft" | "completed";
  meter_reading: number | null;
  notes: string | null;
  values: ChecklistValueInput[];
  /** The screen's request id: a retry whose answer was lost is not saved twice. */
  request_id?: string | null;
  /** The inspection's id, chosen by the screen so its photos could be uploaded under it first. */
  instance_id?: string | null;
  /** The unfinished checklist this one carries on with: that record is finished, not a second one made. */
  draft_id?: string | null;
};

/**
 * Save a filled checklist for a machine. Called directly from the fill renderer client
 * island. Creates the instance, uploads any photo-field images (base64 ferried through)
 * to the farm-scoped bucket, and writes one value row per field (snapshotting label/type
 * so the saved checklist renders even if the template later changes). Returns `{ error }`
 * on failure; redirects to the saved checklist on success.
 */
export async function createChecklistInstance(
  input: ChecklistInstanceInput,
): Promise<{ error?: string } | void> {
  const profile = await requireRole(FILL_CREW);
  const supabase = await createClient();
  // One inspection per request (request_claims): a save whose answer was lost, tried again,
  // used to create a second inspection and raise every failed answer's fault twice.
  const claim = await claimRequest(supabase, readRequestId(input.request_id), "checklists:create");
  if (claim.state === "done") redirect(claim.outcome || `/machines/${input.machine_id}`);
  if (claim.state === "running") return { error: "still-saving" };

  const saved = await saveChecklist(input, profile, supabase);
  if ("error" in saved) {
    await claim.release();
    return { error: saved.error };
  }
  await claim.finish(saved.target);
  revalidatePath(`/machines/${input.machine_id}`);
  redirect(saved.target);
}

/**
 * The form shows the returned string as it is, so a failure is said in the person's
 * language, never in the database's words. `errorCode` reports the ones that are ours.
 */
function saveFailed(error: DbFailure, where: string, lang: Lang): string {
  return errorMessage(decodeURIComponent(errorCode(error, where, "save-failed")), lang) ?? t("checklists.saveFailed", lang);
}

type DraftValue = { id: string; template_field_id: string | null; attachment_id: string | null };
type Unfinished = { id: string; checklist_instance_values: DraftValue[] | null };

async function saveChecklist(
  input: ChecklistInstanceInput,
  profile: Profile,
  supabase: SupabaseClient,
): Promise<{ error: string } | { target: string }> {
  const machineId = input.machine_id;
  if (!machineId) return { error: "Missing machine." };
  const status = input.status === "draft" ? "draft" : "completed";

  // Resolve the machine's farm (RLS scopes this to farms the user can reach).
  const { data: m, error: machineError } = await supabase
    .from("machines")
    .select("id, farm_id")
    .eq("id", machineId)
    .maybeSingle();
  // A failed read is not a missing machine.
  if (machineError) return { error: saveFailed(machineError, "checklists:create:machine", profile.lang) };
  const machine = m as { id: string; farm_id: string } | null;
  if (!machine) return { error: "Machine not found." };
  const farmId = machine.farm_id;

  // The unfinished one being carried on with. "Finish later" kept a checklist nobody could ever finish (until 30 Dec
  // 2026). Finished by somebody else in the meantime, this one is saved as its own: nobody's answers are thrown away.
  let draft: Unfinished | null = null;
  if (input.draft_id && isUuid(input.draft_id)) {
    const { data: open, error: openError } = await supabase
      .from("checklist_instances")
      .select("id, checklist_instance_values!checklist_instance_values_instance_fk(id, template_field_id, attachment_id)")
      .eq("id", input.draft_id)
      .eq("machine_id", machineId)
      .eq("status", "draft")
      .is("deleted_at", null)
      .is("checklist_instance_values.deleted_at", null)
      .maybeSingle();
    if (openError) return { error: saveFailed(openError, "checklists:create:draft", profile.lang) };
    draft = open as Unfinished | null;
  }

  const now = new Date().toISOString();
  const record = {
    template_id: input.template_id,
    template_name: input.template_name?.trim() || "Checklist",
    status,
    meter_reading: input.meter_reading,
    notes: input.notes?.trim() || null,
    performed_by: profile.id,
    completed_at: status === "completed" ? now : null,
  };
  let instanceId = draft?.id ?? "";
  if (!draft) {
    const { data: created, error: insErr } = await supabase
      .from("checklist_instances")
      .insert({
        ...(!input.draft_id && input.instance_id && isUuid(input.instance_id) ? { id: input.instance_id } : {}),
        farm_id: farmId,
        machine_id: machineId,
        ...record,
        created_by: profile.id,
      })
      .select("id")
      .single();
    if (insErr || !created) return { error: saveFailed(insErr, "checklists:create:instance", profile.lang) };
    instanceId = (created as { id: string }).id;
  }

  // Build value rows; upload photos first so each row can cite its attachment. An answer the unfinished one already had
  // keeps its row.
  const had = draft?.checklist_instance_values ?? [];
  const rows: Record<string, unknown>[] = [];
  for (const v of input.values) {
    if (!isChecklistFieldType(v.field_type)) continue;
    const before = v.template_field_id ? had.find((h) => h.template_field_id === v.template_field_id && !rows.some((r) => r.id === h.id)) : undefined;
    let attachmentId: string | null = v.attachment_id && had.some((h) => h.attachment_id === v.attachment_id) ? v.attachment_id : null;
    if (v.field_type === "photo" && v.upload_intent_id) {
      // Sent straight to Storage under this inspection: judged and saved now that it exists.
      // A photo that will not save never blocks the inspection; it is reported.
      const saved = await finishAttachment(supabase, v.upload_intent_id, profile.id, { kind: "checklist_instance", targetId: instanceId }, { attachmentKind: "photo" });
      if (saved.state === "finalised") attachmentId = saved.recordId;
      else captureError(new Error(saved.code), { where: "checklists:create:photo", farmId });
    } else if (v.field_type === "photo" && v.photo_data_url) {
      attachmentId = await uploadChecklistPhotoDataUrl(supabase, farmId, instanceId, v.photo_data_url, profile.id);
    }
    rows.push({
      id: before?.id ?? crypto.randomUUID(),
      farm_id: farmId,
      instance_id: instanceId,
      template_field_id: v.template_field_id,
      sort_order: v.sort_order,
      field_type: v.field_type,
      label: v.label?.slice(0, 500) || "Field",
      value_text: v.field_type === "photo" || v.field_type === "section_break" ? null : (v.value_text?.trim() || null),
      notes: v.field_type === "section_break" ? null : (v.notes?.trim() || null),
      attachment_id: attachmentId,
    });
  }
  if (draft) {
    // The answers first and the record last: stopped half way, it is still the unfinished one.
    const { error: valErr } = await supabase.from("checklist_instance_values").upsert(rows, { onConflict: "id" });
    if (valErr) return { error: saveFailed(valErr, "checklists:finish:values", profile.lang) };
    const gone = had.filter((h) => !rows.some((r) => r.id === h.id)).map((h) => h.id);
    if (gone.length > 0) {
      const { error: goneError } = await supabase.from("checklist_instance_values").update({ deleted_at: now, deleted_by: profile.id }).in("id", gone);
      if (goneError) return { error: saveFailed(goneError, "checklists:finish:remove-values", profile.lang) };
    }
    const { error: doneError } = await supabase.from("checklist_instances").update(record).eq("id", instanceId);
    if (doneError) return { error: saveFailed(doneError, "checklists:finish:instance", profile.lang) };
  } else if (rows.length > 0) {
    const { error: valErr } = await supabase.from("checklist_instance_values").insert(rows);
    if (valErr) {
      // Not saved means not saved: take the empty inspection away again, so the retry
      // does not leave one behind beside the real one.
      captureError(valErr, { where: "checklists:create:values" });
      const { error: undoError } = await supabase.from("checklist_instances").update({ deleted_at: new Date().toISOString(), deleted_by: profile.id }).eq("id", instanceId);
      // Best effort: the person is told it did not save either way, but an empty inspection left behind is ours to clear.
      if (undoError) captureError(undoError, { where: "checklists:create:undo", extra: { instanceId } });
      // Reported above; the form shows this string as it is, so never the database's words.
      return { error: t("checklists.saveFailed", profile.lang) };
    }
  }

  // A failed answer becomes a fault, once (20260920110000). Before this, a driver could
  // record "Brakes: no" and nothing followed it: no fault, no alert, nothing on the
  // machine's open issues. Only a completed checklist raises anything, and
  // `defects_raised_at` makes a retry or an offline replay harmless.
  //
  // A failure to raise does NOT lose the checklist: the answers are already saved, and
  // reporting "could not save" over a saved checklist would send somebody to fill it in
  // again. The defect evaluation is re-runnable, so the honest handling is to keep the
  // record and leave the flag unset.
  if (status === "completed") {
    const { error: defectsError } = await supabase.rpc("record_checklist_defects", { p_instance: instanceId });
    // Kept, not shown (see above), but no longer silent: a failed answer that raised no
    // fault is exactly what someone needs to hear about.
    if (defectsError) captureError(defectsError, { where: "checklists:create:defects", extra: { instanceId } });
  }

  return { target: `/machines/${machineId}/checklists/${instanceId}` };
}

/** Soft-delete a filled checklist and its values (form action from the saved view). */
export async function deleteChecklistInstance(formData: FormData) {
  const profile = await requireRole(FILL_CREW);
  const machineId = String(formData.get("machine_id") ?? "");
  const id = String(formData.get("id") ?? "");
  if (!id || !machineId) redirect(withTab(`/machines/${machineId}?error=Missing+id`, "history"));
  const supabase = await createClient();
  const now = new Date().toISOString();
  const { error: valuesError } = await supabase.from("checklist_instance_values").update({ deleted_at: now, deleted_by: profile.id }).eq("instance_id", id).is("deleted_at", null);
  if (valuesError) redirect(withTab(`/machines/${machineId}?error=${errorCode(valuesError, "checklists:delete:values")}`, "history"));
  const { error } = await supabase.from("checklist_instances").update({ deleted_at: now, deleted_by: profile.id }).eq("id", id);
  if (error) redirect(withTab(`/machines/${machineId}?error=${errorCode(error, "app/machines/[id]/checklists/actions:deleteChecklistInstance")}`, "history"));
  revalidatePath(`/machines/${machineId}`);
  redirect(withTab(`/machines/${machineId}?saved=checklist`, "history"));
}
