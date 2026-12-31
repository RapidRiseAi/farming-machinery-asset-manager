"use server";

import { createServiceClient } from "@/lib/supabase/service";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { vehicleSlotsFree } from "@/lib/billing/service";
import { createClient } from "@/lib/supabase/server";
import {
  requireCurrentFarmRole,
  requireFarmRole,
  requireProfile,
  requireRole,
} from "@/lib/auth";
import { MACHINE_TYPES, MACHINE_STATUSES, METER_TYPES, isEquipmentEligible } from "@/lib/machine-options";
import { uploadMachinePhotoDataUrl } from "@/lib/machine-photo";
import { finishAttachment } from "@/lib/upload/server";

const isUuidLike = (value: string | null): value is string =>
  !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
import { todayLocal } from "@/lib/format";
import { readTab, withTab } from "@/components/ui/tabs-url";
import { validateCsv, machineKey, parseReadingDate, MAX_IMPORT_ROWS, type ExistingMachines } from "./import/csv";
import { valueFromSheet, type FieldDefinition } from "@/lib/custom-fields";
import { readAll } from "@/lib/supabase/read-all";
import { must } from "@/lib/supabase/must";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";
import { captureError } from "@/lib/observability";
import { typedNumber } from "@/lib/typed-number";
import { parseRandsToCents } from "@/lib/money";
import { isUuid } from "@/lib/ids";

function str(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}
function intOrNull(fd: FormData, k: string): number | null {
  const v = str(fd, k);
  if (v == null) return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}
const inList = (list: readonly string[], v: string) => list.includes(v);

/** Validate that a chosen assigned-operator id is an active user of this farm.
 *  Returns the id when valid, or null (unassigns), never lets a cross-farm id through. */
async function validOperatorId(
  supabase: SupabaseClient,
  farmId: string,
  raw: string | null,
  back: string,
): Promise<string | null> {
  if (!raw) return null;
  const { data: membership, error: membershipError } = await supabase
    .from("user_farm_memberships")
    .select("user_id")
    .eq("user_id", raw)
    .eq("farm_id", farmId)
    .eq("active", true)
    .is("deleted_at", null)
    .maybeSingle();
  // A failed read would quietly unassign the operator the person chose.
  if (membershipError) redirect(`${back}?error=${errorCode(membershipError, "machines:operator:membership")}`);
  if (membership) return raw;

  // Compatibility fallback for a primary-farm user created before memberships were
  // backfilled. Secondary-farm users are resolved by the authoritative row above.
  const { data, error } = await supabase
    .from("users")
    .select("id")
    .eq("id", raw)
    .eq("farm_id", farmId)
    .eq("active", true)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) redirect(`${back}?error=${errorCode(error, "machines:operator:user")}`);
  return data ? raw : null;
}

async function machineFarmId(
  supabase: SupabaseClient,
  machineId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("machines")
    .select("farm_id")
    .eq("id", machineId)
    .is("deleted_at", null)
    .maybeSingle();
  // Every caller acts from the machine's page; a failed read is not a missing machine.
  if (error) redirect(`/machines/${machineId}?error=${errorCode(error, "machines:farm-of-machine")}`);
  return (data as { farm_id: string } | null)?.farm_id ?? null;
}

/**
 * Extra optional machine fields shared by create + update.
 *
 * The purchase price and supplier are withheld from table reads (20260903074350) and the
 * form shows them only when `machine_financials` answered. An edit whose read failed
 * showed blanks, and saving it wrote null over the price and withdrew its purchase cost
 * entry. So an update writes them only when the form says it rendered them
 * (`financials_loaded`); a create always does.
 *
 * The five finance_* columns are no longer written: finance agreements replaced them
 * (20261028110700 moved their data, src/app/(app)/finance/actions.ts writes agreements).
 */
function extraFields(fd: FormData, mode: "create" | "update") {
  const financials = mode === "create" || fd.get("financials_loaded") === "1"
    ? { purchase_price_cents: parseRandsToCents(str(fd, "purchase_price")), supplier: str(fd, "supplier") }
    : {};
  return {
    purchase_date: str(fd, "purchase_date"),
    ...financials,
    warranty_expiry_date: str(fd, "warranty_expiry_date"),
    warranty_expiry_hours: typedNumber(fd.get("warranty_expiry_hours")),
    location: str(fd, "location"),
    // FR-3.4 grouping/filter dimensions (0280).
    cost_centre: str(fd, "cost_centre"),
    department: str(fd, "department"),
    notes: str(fd, "notes"),
  };
}

/** Blank is fine: a vehicle with no tank size simply skips the over-tank check. */
function tankLitres(formData: FormData): number | null {
  const n = typedNumber(formData.get("fuel_tank_litres"));
  return n != null && n > 0 ? n : null;
}

export async function createMachine(formData: FormData) {
  return runOnce(
    formData,
    "machines:create",
    async () => {
      const { profile, farmId } = await requireCurrentFarmRole(
        ["owner", "manager"],
        "/machines?error=forbidden",
      );

      // Which kind (20261114090100): a fleet asset by default, support equipment when asked.
      // The database refuses an ineligible type and an add past capacity on every path; these
      // checks only give the person the sentence first.
      const assetProfile = formData.get("profile") === "equipment" ? "equipment" : "full";
      const back = assetProfile === "equipment" ? "/machines/new?profile=equipment&" : "/machines/new?";
      const name = str(formData, "name");
      const type = String(formData.get("type") ?? "");
      if (!name) redirect(`${back}error=Name+is+required`);
      if (!inList(MACHINE_TYPES, type)) redirect(`${back}error=Invalid+type`);
      if (assetProfile === "equipment" && !isEquipmentEligible(type)) redirect(`${back}error=equipment-type-not-eligible`);

      const meterInput = String(formData.get("meter_type") ?? "hours");
      const meter_type = inList(METER_TYPES, meterInput) ? meterInput : "hours";
      // A calendar-only machine has no reading, whatever a stale field may have posted.
      const current_reading = meter_type === "none" ? null : typedNumber(formData.get("current_reading"));

      const supabase = await createClient();

      // The ceiling. The GUARANTEE is the trigger on `machines` (20260910230000), it covers
      // every creation path, including ones nobody has written yet, and cannot be raced by two
      // tabs adding the same vehicle. This is here only so the refusal is a sentence a farmer
      // can act on rather than a Postgres check_violation.
      //
      // `null` means there is no ceiling on this farm (no quota was ever bought), which is
      // every farm that predates the quota model. It must never be read as "no room".
      const free = assetProfile === "full" ? await vehicleSlotsFree(supabase, farmId) : null;
      if (free !== null && free < 1) {
        redirect("/machines/new?error=vehicle-limit-reached");
      }

      const assigned_operator_id = await validOperatorId(supabase, farmId, str(formData, "assigned_operator_id"), "/machines/new");
      const { data, error } = await supabase
        .from("machines")
        .insert({
          // The id the add form chose, so a photo already sent under it lands on this vehicle.
          ...(isUuidLike(str(formData, "new_machine_id")) ? { id: str(formData, "new_machine_id") } : {}),
          farm_id: farmId,
          name,
          type,
          make: str(formData, "make"),
          model: str(formData, "model"),
          year: intOrNull(formData, "year"),
          serial_no: str(formData, "serial_no"),
          fuel_tank_litres: assetProfile === "equipment" ? null : tankLitres(formData),
          profile: assetProfile,
          reg_no: str(formData, "reg_no"),
          meter_type,
          current_reading,
          // Today on the farm, not in UTC: before 02:00 SAST the two are different days.
          current_reading_date: current_reading != null ? todayLocal() : null,
          status: "active",
          assigned_operator_id,
          ...extraFields(formData, "create"),
        })
        .select("id")
        .single();

      // Never the raw database message: it is English prose a farmer cannot act on. The
      // ceiling trigger's refusal (a second tab took the last slot after the check above)
      // is the same sentence as the check; anything else not refused on purpose is reported.
      if (error && /^(BILLING: vehicle limit reached|vehicle-limit-reached)/.test(error.message)) redirect(`${back}error=vehicle-limit-reached`);
      if (error || !data) redirect(`${back}error=${errorCode(error, "machines:create", "save-failed")}`);

      // The photo chosen on the add form went straight to Storage under this vehicle's id
      // (the upload pipeline); it is judged and saved now that the vehicle exists, and marked
      // primary. An older installed app still sends a small data URL instead. A photo failure
      // never blocks creation: the vehicle exists, and the photo can be added again.
      const intent = str(formData, "primary_photo_intent");
      const attachmentId = intent
        ? await finishAttachment(supabase, intent, profile.id, { kind: "machine", targetId: data.id }, { attachmentKind: "photo" })
            .then((r) => (r.state === "finalised" ? r.recordId : (captureError(new Error(r.code), { where: "machines:create:photo", farmId }), null)))
        : await uploadMachinePhotoDataUrl(supabase, farmId, data.id, str(formData, "primary_photo_data"), profile.id);
      if (attachmentId) {
        const { error: primaryError } = await supabase.from("machines").update({ primary_attachment_id: attachmentId }).eq("id", data.id);
        // Best effort like the upload: the machine exists, so this cannot stop the flow, but we hear of it.
        if (primaryError) captureError(primaryError, { where: "machines:create:primary-photo", farmId });
      }

      revalidatePath("/machines");
      // Land on the new machine with a confirmation, which the machine page maps from
      // `saved=created`; it used to open on an empty Overview with no word that it worked.
      return `/machines/${data.id}?saved=created`;
    },
    { whileRunning: "/machines?error=still-saving" },
  );
}

export async function updateMachine(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/machines?error=Missing+id");

  const profile = await requireProfile();
  const supabase = await createClient();
  const farmId = await machineFarmId(supabase, id);
  if (!farmId) redirect("/machines?error=not-found");
  await requireFarmRole(farmId, ["owner", "manager"], `/machines/${id}?error=forbidden`, profile);

  const name = str(formData, "name");
  const type = String(formData.get("type") ?? "");
  const status = String(formData.get("status") ?? "active");
  if (!name) redirect(`/machines/${id}?error=Name+is+required`);
  if (!inList(MACHINE_TYPES, type)) redirect(`/machines/${id}?error=Invalid+type`);
  if (!inList(MACHINE_STATUSES, status)) redirect(`/machines/${id}?error=Invalid+status`);

  const meterInput = String(formData.get("meter_type") ?? "hours");
  const meter_type = inList(METER_TYPES, meterInput) ? meterInput : "hours";

  const assigned_operator_id = await validOperatorId(
    supabase,
    farmId,
    str(formData, "assigned_operator_id"),
    `/machines/${id}`,
  );
  const { error } = await supabase
    .from("machines")
    .update({
      name,
      type,
      make: str(formData, "make"),
      model: str(formData, "model"),
      year: intOrNull(formData, "year"),
      serial_no: str(formData, "serial_no"),
      fuel_tank_litres: tankLitres(formData),
      reg_no: str(formData, "reg_no"),
      meter_type,
      status,
      assigned_operator_id,
      ...extraFields(formData, "update"),
    })
    .eq("id", id)
    .eq("farm_id", farmId);

  // The Papers tab's Details card sends `return_tab`, so an edit made there lands back on
  // Papers instead of Overview. The header's More menu sends none.
  const tab = readTab(String(formData.get("return_tab") ?? ""), ["overview", "servicing", "costs", "history", "papers"]);
  const landing = (query: string) => (tab ? withTab(`/machines/${id}?${query}`, tab) : `/machines/${id}?${query}`);

  if (error) redirect(landing(`error=${errorCode(error, "app/machines/actions:updateMachine")}`));

  revalidatePath(`/machines/${id}`);
  redirect(landing("saved=1"));
}

/** Return an out-of-service machine to `active` (FR-7.5 revert). Owner/manager only;
 *  RLS scopes the update to the caller's farm. Retired/sold are left untouched. */
export async function returnMachineToService(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/machines?error=Missing+id");
  const profile = await requireProfile();
  const supabase = await createClient();
  const farmId = await machineFarmId(supabase, id);
  if (!farmId) redirect("/machines?error=not-found");
  await requireFarmRole(farmId, ["owner", "manager"], `/machines/${id}?error=forbidden`, profile);
  const { error } = await supabase
    .from("machines")
    .update({ status: "active" })
    .eq("id", id)
    .eq("farm_id", farmId)
    .eq("status", "out_of_service");
  if (error) redirect(`/machines/${id}?error=${errorCode(error, "app/machines/actions:returnMachineToService")}`);
  revalidatePath(`/machines/${id}`);
  redirect(`/machines/${id}?saved=1`);
}

/** Mark one of a machine's photos as its primary image (0280). Validates the
 *  attachment is a non-deleted photo of THIS machine; RLS scopes the read to the
 *  caller's farm and the composite FK enforces same-farm at write. Owner/manager only.
 *  Refreshes the detail page + list (no redirect) so the gallery/badge flip in place. */
export async function setPrimaryPhoto(formData: FormData) {
  const machineId = String(formData.get("machine_id") ?? "");
  const attachmentId = String(formData.get("attachment_id") ?? "");
  if (!machineId || !attachmentId) return;

  const profile = await requireProfile();
  const supabase = await createClient();
  const farmId = await machineFarmId(supabase, machineId);
  if (!farmId) return;
  await requireFarmRole(
    farmId,
    ["owner", "manager"],
    `/machines/${machineId}?error=forbidden`,
    profile,
  );
  const { data: att, error: attError } = await supabase
    .from("attachments")
    .select("id")
    .eq("id", attachmentId)
    .eq("parent_type", "machine")
    .eq("parent_id", machineId)
    .eq("farm_id", farmId)
    .eq("kind", "photo")
    .is("deleted_at", null)
    .maybeSingle();
  if (attError) redirect(`/machines/${machineId}?error=${errorCode(attError, "machines:set-primary-photo:attachment")}`);
  if (!att) return; // not this machine's photo, no-op

  const { error } = await supabase
    .from("machines")
    .update({ primary_attachment_id: attachmentId })
    .eq("id", machineId)
    .eq("farm_id", farmId);
  // Without this the button just appears not to work, and nobody hears why.
  if (error) redirect(`/machines/${machineId}?error=${errorCode(error, "machines:set-primary-photo")}`);
  revalidatePath(`/machines/${machineId}`);
  revalidatePath("/machines");
}

/** Clear a machine's primary image (0280). Owner/manager only. */
export async function clearPrimaryPhoto(formData: FormData) {
  const machineId = String(formData.get("machine_id") ?? "");
  if (!machineId) return;
  const profile = await requireProfile();
  const supabase = await createClient();
  const farmId = await machineFarmId(supabase, machineId);
  if (!farmId) return;
  await requireFarmRole(
    farmId,
    ["owner", "manager"],
    `/machines/${machineId}?error=forbidden`,
    profile,
  );
  const { error } = await supabase
    .from("machines")
    .update({ primary_attachment_id: null })
    .eq("id", machineId)
    .eq("farm_id", farmId);
  if (error) redirect(`/machines/${machineId}?error=${errorCode(error, "machines:clear-primary-photo")}`);
  revalidatePath(`/machines/${machineId}`);
  revalidatePath("/machines");
}

/** Takes a photo off the vehicle: a wrong one stood there for good (31 Dec 2026, open request 48). */
export async function removeMachinePhoto(formData: FormData) {
  const machineId = String(formData.get("machine_id") ?? "");
  const attachmentId = String(formData.get("attachment_id") ?? "");
  if (!isUuid(machineId) || !isUuid(attachmentId)) redirect("/machines?error=not-found");
  const papers = (query: string) => withTab(`/machines/${machineId}${query}`, "papers");
  const profile = await requireProfile();
  const supabase = await createClient();
  const farmId = await machineFarmId(supabase, machineId);
  if (!farmId) redirect("/machines?error=not-found");
  await requireFarmRole(farmId, ["owner", "manager"], papers("?error=forbidden"), profile);

  // The main photo first, so no list is left pointing at a photo that is gone.
  const main = await supabase.from("machines").update({ primary_attachment_id: null })
    .eq("id", machineId).eq("farm_id", farmId).eq("primary_attachment_id", attachmentId);
  if (main.error) redirect(papers(`?error=${errorCode(main.error, "machines:remove-photo:main")}`));
  // Not asked back: the select policy hides the row the moment it is soft-deleted.
  const { error } = await supabase.from("attachments")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", attachmentId).eq("farm_id", farmId).eq("parent_type", "machine").eq("parent_id", machineId).eq("kind", "photo");
  if (error) redirect(papers(`?error=${errorCode(error, "machines:remove-photo")}`));
  revalidatePath(`/machines/${machineId}`);
  revalidatePath("/machines");
  redirect(papers("?saved=photo-removed"));
}

/** The farm's machines' names, serials and registrations, for the import duplicate rule. */
async function existingMachines(
  supabase: Awaited<ReturnType<typeof createClient>>,
  farmId: string,
): Promise<ExistingMachines> {
  const rows = must(await readAll(() => supabase.from("machines").select("id, name, type, make, model, year, serial_no, reg_no")
    .eq("farm_id", farmId).is("deleted_at", null)), "machines:existing-for-import") as
    { name: string; type: string; make: string | null; model: string | null; year: number | null; serial_no: string | null; reg_no: string | null }[] | null;
  return {
    names: (rows ?? []).map((r) => r.name),
    serials: (rows ?? []).map((r) => r.serial_no).filter((v): v is string => !!v),
    regs: (rows ?? []).map((r) => r.reg_no).filter((v): v is string => !!v),
    keys: (rows ?? []).map(machineKey),
  };
}

/** Bulk import machines from a CSV posted by the import preview. The server
 *  re-parses and re-validates (the client preview is UX only) and inserts only
 *  the valid rows, farm-scoped. */
export async function importMachines(formData: FormData) {
  return runOnce(
    formData,
    "machines:import",
    async () => {
      const { farmId } = await requireCurrentFarmRole(
        ["owner", "manager"],
        "/machines?error=forbidden",
      );

      const csv = String(formData.get("csv") ?? "");
      if (!csv.trim()) redirect("/machines/import?error=import-empty");

      // The farm's own machines, so a re-run of the same sheet adds nothing: rows whose
      // serial or registration is already here are refused, exactly as the preview showed.
      const importClient = await createClient();
      const parsed = validateCsv(csv, await existingMachines(importClient, farmId));
      if (parsed.headerError) redirect("/machines/import?error=import-header");

      const valid = parsed.rows.filter((r) => r.valid && r.machine).map((r) => r.machine!);
      if (valid.length === 0) redirect("/machines/import?error=import-no-valid");
      if (valid.length > MAX_IMPORT_ROWS) redirect("/machines/import?error=import-too-many");

      // Refused BEFORE a single row is written, naming the shortfall. The trigger would abort
      // the whole insert anyway, which is what makes an import all-or-nothing rather than a
      // fleet that silently stops at the limit, but "50 rows into 10 free slots" is a
      // different quality of answer from a constraint violation.
      // Same rule, read the same way: null is "no ceiling", not "no room".
      // Full spaces are checked here for the sentence; equipment spaces, and both again under
      // the subscription lock, by the database, which refuses the whole insert if either is
      // short, so an import is all or nothing (20261114090300).
      const slotsFree = await vehicleSlotsFree(importClient, farmId);
      const fullRows = valid.filter((m) => m.profile !== "equipment" && m.status !== "retired" && m.status !== "sold").length;
      if (slotsFree !== null && fullRows > slotsFree) {
        redirect("/machines/import?error=vehicle-limit-import");
      }

      const today = todayLocal();
      const supabase = importClient;
      const { data: inserted, error } = await supabase.from("machines").insert(
        valid.map((m) => ({
          farm_id: farmId,
          name: m.name,
          type: m.type,
          make: m.make,
          model: m.model,
          year: m.year,
          serial_no: m.serial_no,
          reg_no: m.reg_no,
          meter_type: m.meter_type,
          current_reading: m.current_reading,
          // The sheet's date when it has one; otherwise today, which the preview said.
          current_reading_date: m.current_reading != null ? (m.current_reading_date ?? today) : null,
          status: m.status,
          notes: m.notes,
          profile: m.profile,
        }))
      ).select("id,name");

      if (error && /^(BILLING: vehicle limit reached|vehicle-limit-reached)/.test(error.message)) redirect("/machines/import?error=vehicle-limit-import");
      if (error) redirect(`/machines/import?error=${errorCode(error, "app/machines/actions:importMachines")}`);

      // The business's own fields (B5), from "field:<key>" columns, through the same checked
      // function as the asset page. The machines exist now, so a value the database refuses is
      // counted and reported, never a reason to redirect (which would let a retry import twice).
      const fieldsSkipped = await applyImportedFields(supabase, farmId, valid, (inserted ?? []) as { id: string; name: string }[]);

      revalidatePath("/machines");
      // Rows with a problem were left out: say how many, so "Imported 31" is not read as
      // the whole sheet.
      const base = parsed.invalidCount > 0
        ? `/machines?imported=${valid.length}&skipped=${parsed.invalidCount}`
        : `/machines?imported=${valid.length}`;
      return fieldsSkipped > 0 ? `${base}&fields_skipped=${fieldsSkipped}` : base;
    },
    { whileRunning: "/machines?error=still-saving" },
  );
}

/**
 * Apply imported custom field values (B5). Returns how many values were skipped: an unknown
 * key, a cell that is not the field's type, a field the plan does not include, or a row whose
 * returned id cannot be matched to it with certainty (then nothing is written to it).
 */
async function applyImportedFields(
  supabase: Awaited<ReturnType<typeof createClient>>,
  farmId: string,
  rows: { name: string; customFields?: Record<string, string> }[],
  inserted: { id: string; name: string }[],
): Promise<number> {
  const wanted = rows.reduce((n, r) => n + Object.keys(r.customFields ?? {}).length, 0);
  if (wanted === 0) return 0;
  const defs = await supabase.from("asset_field_definitions")
    .select("id,key,label,field_type,unit,choices,required,visibility,group_label,sort_order,retired_at")
    .eq("farm_id", farmId).is("retired_at", null);
  if (defs.error) return wanted;
  const byKey = new Map(((defs.data ?? []) as FieldDefinition[]).map((d) => [d.key, d]));
  let skipped = 0;
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i].customFields ?? {};
    const keys = Object.keys(cells);
    if (keys.length === 0) continue;
    const machine = inserted[i];
    if (!machine || machine.name !== rows[i].name) { skipped += keys.length; continue; }
    const values: Record<string, unknown> = {};
    for (const key of keys) {
      const d = byKey.get(key);
      const value = d ? valueFromSheet(d, cells[key], parseReadingDate) : undefined;
      if (!d || value === undefined) { skipped++; continue; }
      values[d.id] = value;
    }
    if (Object.keys(values).length === 0) continue;
    const { error } = await supabase.rpc("asset_field_set", { p_machine: machine.id, p_values: values });
    if (error) skipped += Object.keys(values).length;
  }
  return skipped;
}

/** Start this vehicle's next record at another of your sites. See 20261107110000. */
export async function moveMachineToSite(formData: FormData) {
  const profile = await requireRole(["owner", "manager"]);
  const id = String(formData.get("id") ?? "");
  const to = String(formData.get("to") ?? "");
  if (!id || !to) redirect(`/machines/${id}?error=missing`);

  const { error } = await createServiceClient().rpc("move_machine_to_site", {
    p_machine: id,
    p_to: to,
    p_by: profile.id,
  });
  if (error) {
    redirect(`/machines/${id}?error=${errorCode(error, "app/machines/actions:moveMachineToSite", "machine-move-failed")}`);
  }
  revalidatePath("/machines");
  revalidatePath(`/machines/${id}`);
  redirect(`/machines/${id}?moved=1`);
}
