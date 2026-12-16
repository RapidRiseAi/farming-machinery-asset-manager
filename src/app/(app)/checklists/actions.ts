"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth";
import type { Role } from "@/lib/auth";
import { isChecklistFieldType, type ChecklistFieldType } from "@/lib/checklists";
import { t, type Lang } from "@/lib/i18n";
import { errorCode, type DbFailure } from "@/lib/action-errors";
import { errorMessage } from "@/lib/errors";
import { captureError } from "@/lib/observability";
import { isUuid } from "@/lib/ids";

// Who may build/maintain checklist templates: farm crew for their own farm's templates,
// RR admin for the GLOBAL library. Operators only fill them in.
const TEMPLATE_CREW: Role[] = ["owner", "manager", "mechanic", "rr_admin"];
// A partner writes checklists for a business it works for too, flagged as its own until the
// business accepts one (20261216110000, the founder's ask of 16 Dec 2026). The database decides
// which rows a partner may change: its own, unaccepted, for a business it still reaches.
const TEMPLATE_WRITERS: Role[] = [...TEMPLATE_CREW, "workshop"];
// Accepting a partner's checklist is the business's decision (the trigger says the same).
const ACCEPTERS: Role[] = ["owner", "manager", "rr_admin"];

type TemplateFieldPayload = {
  field_type: ChecklistFieldType;
  label: string;
  required: boolean;
  help_text: string | null;
  config: Record<string, unknown> | null;
  /**
   * Which answer is a defect (20260920110000). A field with no rule never raises anything,
   * which is every field that existed before this.
   */
  fail_when: "checked" | "unchecked" | "below" | "above" | null;
  fail_threshold: number | null;
  fail_urgency: "can_work" | "limping" | "stopped" | null;
  /** Also open a job card when this fails (20261211130000). */
  fail_opens_job?: boolean;
};

const FAIL_WHEN = ["checked", "unchecked", "below", "above"] as const;
const FAIL_URGENCY = ["can_work", "limping", "stopped"] as const;

/**
 * A defect rule only makes sense on some field types, and only in some shapes: a checkbox
 * fails on being ticked or not ticked, a number or rating against a threshold. Anything
 * else is dropped rather than stored as a rule that could never fire.
 */
function sanitizeFailRule(f: TemplateFieldPayload): Pick<
  TemplateFieldPayload,
  "fail_when" | "fail_threshold" | "fail_urgency" | "fail_opens_job"
> {
  const when = FAIL_WHEN.includes(f.fail_when as (typeof FAIL_WHEN)[number]) ? f.fail_when : null;
  const usable =
    (f.field_type === "checkbox" && (when === "checked" || when === "unchecked")) ||
    ((f.field_type === "number" || f.field_type === "rating") &&
      (when === "below" || when === "above") &&
      typeof f.fail_threshold === "number" &&
      Number.isFinite(f.fail_threshold));
  if (!usable) return { fail_when: null, fail_threshold: null, fail_urgency: null, fail_opens_job: false };
  return {
    fail_when: when,
    fail_threshold: when === "below" || when === "above" ? (f.fail_threshold ?? null) : null,
    fail_urgency: FAIL_URGENCY.includes(f.fail_urgency as (typeof FAIL_URGENCY)[number])
      ? f.fail_urgency
      : "limping",
    fail_opens_job: f.fail_opens_job === true,
  };
}

export type TemplatePayload = {
  id?: string;
  name: string;
  description: string | null;
  machine_type: string | null;
  /** The business a partner writes a new checklist for; ignored for everyone else. */
  farm_id?: string;
  fields: TemplateFieldPayload[];
};

function sanitizeFields(fields: TemplateFieldPayload[]): TemplateFieldPayload[] {
  return fields
    .filter((f) => isChecklistFieldType(f.field_type) && f.label.trim())
    .map((f) => ({
      field_type: f.field_type,
      label: f.label.trim(),
      required: f.field_type === "section_break" ? false : Boolean(f.required),
      help_text: f.field_type === "section_break" ? null : (f.help_text?.trim() || null),
      config: f.config ?? null,
      ...sanitizeFailRule(f),
    }));
}

async function insertFields(
  supabase: Awaited<ReturnType<typeof createClient>>,
  templateId: string,
  farmId: string | null,
  fields: TemplateFieldPayload[],
) {
  if (fields.length === 0) return null;
  const rows = fields.map((f, i) => ({
    template_id: templateId,
    farm_id: farmId,
    sort_order: i,
    field_type: f.field_type,
    label: f.label,
    required: f.required,
    help_text: f.help_text,
    config: f.config,
    fail_when: f.fail_when,
    fail_threshold: f.fail_threshold,
    fail_urgency: f.fail_urgency,
    fail_opens_job: f.fail_opens_job === true,
  }));
  const { error } = await supabase.from("checklist_template_fields").insert(rows);
  return error;
}

/**
 * Take back a template row whose fields did not save, so the list does not show an empty
 * template (and a retry does not add a second one). Soft, the way every delete here is.
 */
async function discardTemplate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  templateId: string,
  profileId: string,
  where: string,
) {
  const { error } = await supabase
    .from("checklist_templates")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profileId })
    .eq("id", templateId);
  if (error) captureError(error, { where });
}

/**
 * The builder shows the returned string as it is, so a failure is said in the person's
 * language, never in the database's words. `errorCode` reports the ones that are ours.
 */
function saveFailed(error: DbFailure, where: string, lang: Lang): string {
  return errorMessage(decodeURIComponent(errorCode(error, where, "save-failed")), lang) ?? t("checklists.saveFailed", lang);
}

/**
 * Create or update a checklist template + its ordered fields. Called directly from the
 * builder client island. Returns `{ error }` on failure; redirects to /checklists on
 * success. RR admin writes the GLOBAL library (farm_id null); everyone else writes their
 * own farm's templates (RLS enforces both).
 */
export async function saveChecklistTemplate(payload: TemplatePayload): Promise<{ error?: string } | void> {
  const profile = await requireRole(TEMPLATE_WRITERS);
  const partner = profile.role === "workshop";
  const name = payload.name?.trim();
  if (!name) return { error: "Template name is required." };
  const fields = sanitizeFields(payload.fields ?? []);
  if (fields.length === 0) return { error: "Add at least one field." };
  const machineType = payload.machine_type || null;
  const description = payload.description?.trim() || null;

  const supabase = await createClient();

  if (payload.id) {
    // Edit: keep the template's existing scope (farm_id); replace its fields.
    const { data: existing, error: existingError } = await supabase
      .from("checklist_templates")
      .select("id, farm_id, workshop_id, accepted_at")
      .eq("id", payload.id)
      .is("deleted_at", null)
      .maybeSingle();
    // A failed read is not a deleted template.
    if (existingError) return { error: saveFailed(existingError, "checklists:save:template", profile.lang) };
    const row = existing as { id: string; farm_id: string | null; workshop_id: string | null; accepted_at: string | null } | null;
    if (!row) return { error: "Template not found." };
    // A partner changes only its own checklist, and only until the business accepts it: after
    // that it is the business's (the database refuses it too; this says so in words).
    if (partner && (row.workshop_id !== profile.workshop_id || row.accepted_at)) {
      return { error: t("checklists.partnerNotYours", profile.lang) };
    }

    const { error: upErr } = await supabase
      .from("checklist_templates")
      .update({ name, description, machine_type: machineType, updated_at: new Date().toISOString() })
      .eq("id", payload.id);
    if (upErr) return { error: saveFailed(upErr, "checklists:save:update", profile.lang) };

    // Replace fields (hard delete + re-insert). Completed instances keep their own
    // snapshotted field metadata, so history is unaffected. The old rows are read first:
    // if the new ones then fail to save, they are put back, or a failed edit would leave
    // the template with no fields at all.
    const { data: previous, error: previousError } = await supabase
      .from("checklist_template_fields")
      .select("*")
      .eq("template_id", payload.id);
    if (previousError) return { error: saveFailed(previousError, "checklists:save:read-fields", profile.lang) };
    const { error: delErr } = await supabase.from("checklist_template_fields").delete().eq("template_id", payload.id);
    if (delErr) return { error: saveFailed(delErr, "checklists:save:clear-fields", profile.lang) };
    const insErr = await insertFields(supabase, payload.id, row.farm_id, fields);
    if (insErr) {
      if (previous?.length) {
        const { error: restoreError } = await supabase.from("checklist_template_fields").insert(previous);
        if (restoreError) captureError(restoreError, { where: "checklists:save:restore-fields" });
      }
      return { error: saveFailed(insErr, "checklists:save:fields", profile.lang) };
    }
  } else {
    let farmId = profile.role === "rr_admin" ? null : profile.farm_id;
    if (partner) {
      // The business must be one this partner reaches (read through its own session).
      const wanted = typeof payload.farm_id === "string" ? payload.farm_id : "";
      if (!isUuid(wanted) || !profile.workshop_id) return { error: t("checklists.partnerPickBusiness", profile.lang) };
      const { data: reach, error: reachError } = await supabase.from("farms").select("id").eq("id", wanted).maybeSingle();
      if (reachError) return { error: saveFailed(reachError, "checklists:save:partner-farm", profile.lang) };
      if (!reach) return { error: t("checklists.partnerPickBusiness", profile.lang) };
      farmId = wanted;
    }
    if (profile.role !== "rr_admin" && !farmId) return { error: "No farm." };

    const { data: created, error: insErr } = await supabase
      .from("checklist_templates")
      .insert({ farm_id: farmId, name, description, machine_type: machineType, created_by: profile.id,
        ...(partner ? { workshop_id: profile.workshop_id } : {}) })
      .select("id")
      .single();
    if (insErr || !created) return { error: saveFailed(insErr, "checklists:save:create", profile.lang) };
    const fieldErr = await insertFields(supabase, (created as { id: string }).id, farmId, fields);
    if (fieldErr) {
      await discardTemplate(supabase, (created as { id: string }).id, profile.id, "checklists:save:undo");
      return { error: saveFailed(fieldErr, "checklists:save:fields", profile.lang) };
    }
  }

  revalidatePath("/checklists");
  redirect("/checklists?saved=1");
}

/** Soft-delete a template and its fields (form action from the templates list). A partner removes
 *  only its own unaccepted checklists (the database decides); the business removes any of its own. */
export async function deleteChecklistTemplate(formData: FormData) {
  const profile = await requireRole(TEMPLATE_WRITERS);
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/checklists?error=Missing+id");
  const supabase = await createClient();
  const now = new Date().toISOString();
  const { error: fieldsError } = await supabase.from("checklist_template_fields").update({ deleted_at: now, deleted_by: profile.id }).eq("template_id", id).is("deleted_at", null);
  if (fieldsError) redirect(`/checklists?error=${errorCode(fieldsError, "checklists:delete:fields")}`);
  const { error } = await supabase.from("checklist_templates").update({ deleted_at: now, deleted_by: profile.id }).eq("id", id);
  if (error) redirect(`/checklists?error=${errorCode(error, "app/checklists/actions:deleteChecklistTemplate")}`);
  revalidatePath("/checklists");
  redirect("/checklists?saved=1");
}

/** Duplicate a template into the user's own scope (form action from the list). */
export async function duplicateChecklistTemplate(formData: FormData) {
  const profile = await requireRole(TEMPLATE_CREW);
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/checklists?error=Missing+id");
  const supabase = await createClient();

  const { data: src, error: srcError } = await supabase
    .from("checklist_templates")
    .select("farm_id, name, description, machine_type, checklist_template_fields!checklist_template_fields_template_fk(sort_order, field_type, label, required, help_text, config, fail_when, fail_threshold, fail_urgency, fail_opens_job)")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (srcError) redirect(`/checklists?error=${errorCode(srcError, "checklists:duplicate:source")}`);
  const source = src as
    | { farm_id: string | null; name: string; description: string | null; machine_type: string | null; checklist_template_fields: { sort_order: number; field_type: string; label: string; required: boolean; help_text: string | null; config: Record<string, unknown> | null; fail_when: string | null; fail_threshold: number | null; fail_urgency: string | null; fail_opens_job: boolean | null }[] | null }
    | null;
  if (!source) redirect("/checklists?error=Template+not+found");

  const farmId = profile.role === "rr_admin" ? null : profile.farm_id;
  if (profile.role !== "rr_admin" && !farmId) redirect("/checklists?error=No+farm");

  // A library list copied for the farm is the farm's own "Pre-start check", not
  // "Pre-start check (copy)" (6 Dec 2026 test-farm run): it is the first of its name there.
  // Duplicating the farm's OWN list, or a library list it already has, still says copy, in
  // the person's own language ("(copy)" on an Afrikaans farm's list was the one English word).
  let copyName = t("checklists.copyName", profile.lang).replace("{name}", source!.name);
  if (source!.farm_id == null && farmId != null) {
    const { data: sameName, error: sameError } = await supabase
      .from("checklist_templates")
      .select("id")
      .eq("farm_id", farmId)
      .eq("name", source!.name)
      .is("deleted_at", null)
      .limit(1);
    if (sameError) redirect(`/checklists?error=${errorCode(sameError, "checklists:duplicate:name")}`);
    if ((sameName ?? []).length === 0) copyName = source!.name;
  }

  const { data: created, error: insErr } = await supabase
    .from("checklist_templates")
    .insert({ farm_id: farmId, name: copyName, description: source!.description, machine_type: source!.machine_type, created_by: profile.id })
    .select("id")
    .single();
  if (insErr || !created) redirect(`/checklists?error=${errorCode(insErr, "app/checklists/actions:duplicateChecklistTemplate", "copy failed")}`);

  const fields = (source!.checklist_template_fields ?? [])
    .filter((f) => isChecklistFieldType(f.field_type))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((f, i) => ({
      template_id: (created as { id: string }).id,
      farm_id: farmId,
      sort_order: i,
      field_type: f.field_type,
      label: f.label,
      required: f.field_type === "section_break" ? false : f.required,
      help_text: f.help_text,
      config: f.config,
      // A copy keeps the defect rules, or the duplicate silently stops raising faults.
      fail_when: f.fail_when,
      fail_threshold: f.fail_threshold,
      fail_urgency: f.fail_urgency,
      fail_opens_job: f.fail_opens_job === true,
    }));
  if (fields.length > 0) {
    const { error: fieldsError } = await supabase.from("checklist_template_fields").insert(fields);
    // Otherwise "saved" announces a copy that has no fields. The empty copy is taken back,
    // so the list does not show it and a retry does not leave two.
    if (fieldsError) {
      await discardTemplate(supabase, (created as { id: string }).id, profile.id, "checklists:duplicate:undo");
      redirect(`/checklists?error=${errorCode(fieldsError, "checklists:duplicate:fields")}`);
    }
  }
  revalidatePath("/checklists");
  redirect("/checklists?saved=1");
}

/**
 * An owner or manager accepts a partner's checklist: it becomes the business's own for good, the
 * partner can no longer change or remove it, and the business's people fill it in (20261216110000).
 * The database stamps who and when, and refuses anyone else.
 */
export async function acceptPartnerChecklist(formData: FormData) {
  const profile = await requireRole(ACCEPTERS);
  const id = String(formData.get("id") ?? "");
  if (!isUuid(id)) redirect("/checklists?error=Missing+id");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("checklist_templates")
    .update({ accepted_at: new Date().toISOString(), accepted_by: profile.id })
    .eq("id", id)
    .not("workshop_id", "is", null)
    .is("accepted_at", null)
    .select("id");
  if (error) redirect(`/checklists?error=${errorCode(error, "checklists:accept")}`);
  if (!data || data.length === 0) redirect("/checklists?error=not_found");
  revalidatePath("/checklists");
  redirect("/checklists?accepted=1");
}
