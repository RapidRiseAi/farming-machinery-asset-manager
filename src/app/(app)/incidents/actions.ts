"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { currentFarmId, homePathFor, requireProfile, requireUsableFarm } from "@/lib/auth";
import { errorCode, reportUnlessRefused } from "@/lib/action-errors";
import {
  INCIDENT_KINDS,
  INCIDENT_STATUSES,
  requiredFor,
  type IncidentStatus,
} from "@/lib/incidents";

/**
 * Accidents and insurance claims.
 *
 * == Money here is VAT-INCLUSIVE ==============================================
 * Every other amount in this product is ex-VAT cents with a rate captured beside it.
 * These are not: an excess and a settlement are figures a person copies off a letter from
 * their broker, and a screen that re-bases them would disagree with the document it was
 * copied from on every line. The columns are named `*_incl_cents` so nobody has to
 * remember, and the form says so under the fields.
 *
 * == What this does NOT do ====================================================
 * Post anything to the books. A settlement is money coming in against a repair whose cost
 * is already on a job card, and the shape of that entry is an open founder decision
 * (`docs/BILLING.md` §11b). Recording that a claim was paid and posting a credit are two
 * different acts; doing the second by implication would leave a ledger nobody can
 * reconcile against their bank.
 *
 * == Why the required-field checks are here AND in SQL ========================
 * `incidents_lodged_ck` and `incidents_settled_ck` are the authority and stay it. These
 * mirror them so that a farmer marking a claim paid without the amount gets a sentence
 * about the amount rather than a constraint name, and `incidents.test.ts` walks every
 * status against both rules so the two cannot drift.
 */

async function requireFarmUser() {
  const profile = await requireProfile();
  if (profile.role === "rr_admin") redirect("/admin/farms");
  const farmId = await currentFarmId(profile);
  // Owner and manager capture and update; everyone else reads. RLS allows any farm member
  // to write, so this is the narrower rule and it is deliberate: an accident record is
  // evidence, and evidence a driver can edit after the fact is worth less.
  if (!farmId || !["owner", "manager"].includes(profile.role)) {
    redirect(`${homePathFor(profile.role)}?denied=1`);
  }
  await requireUsableFarm(farmId, profile);
  return { profile, farmId };
}

function bounce(code: string): never {
  redirect(`/incidents?error=${encodeURIComponent(code)}`);
}

function dateOrNull(raw: string): string | null {
  const v = raw.trim();
  if (v === "") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) bounce("incident-bad-date");
  return v;
}

/** Rands as typed, "4 500,50" or "4500.50", to VAT-inclusive cents. Blank is null. */
function centsOrNull(raw: string): number | null {
  const v = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) bounce("incident-bad-amount");
  return Math.round(n * 100);
}

function uuidOrNull(raw: string): string | null {
  const v = raw.trim();
  if (v === "") return null;
  if (!/^[0-9a-f-]{36}$/i.test(v)) bounce("incident-bad-id");
  return v;
}

/**
 * Who was driving: a person on the list, a typed name ("other"), or nobody ("none"). A name left in the box after
 * another answer was picked is not the driver. A blank answer with a name is how the page asked before 29 Dec 2026.
 */
function readDriver(formData: FormData) {
  const answer = String(formData.get("driver_user_id") ?? "").trim();
  const name = String(formData.get("driver_name") ?? "").trim() || null;
  if (answer === "none") return { driver_user_id: null, driver_name: null };
  if (answer === "other" || answer === "") return { driver_user_id: null, driver_name: name };
  return { driver_user_id: uuidOrNull(answer), driver_name: null };
}

/** The fields shared by capture and update, read once so the two cannot diverge. */
function readFields(formData: FormData) {
  const kind = String(formData.get("kind") ?? "").trim();
  const status = String(formData.get("status") ?? "reported").trim();
  if (!(INCIDENT_KINDS as readonly string[]).includes(kind)) bounce("incident-bad-kind");
  if (!(INCIDENT_STATUSES as readonly string[]).includes(status)) bounce("incident-bad-status");

  const lodgedOn = dateOrNull(String(formData.get("claim_lodged_on") ?? ""));
  const settledCents = centsOrNull(String(formData.get("settled_incl_cents") ?? ""));
  const settledOn = dateOrNull(String(formData.get("settled_on") ?? ""));

  // Asked for before the database refuses, and worded as the missing thing rather than as
  // the rule: "a claim that has been paid needs the amount and the date" is something a
  // person can act on standing at a bakkie.
  const need = requiredFor(status as IncidentStatus);
  if (need.lodgedOn && !lodgedOn) bounce("incident-need-lodged");
  if (need.settlement && (settledCents == null || !settledOn)) bounce("incident-need-settlement");

  return {
    kind,
    status,
    location: String(formData.get("location") ?? "").trim() || null,
    description: String(formData.get("description") ?? "").trim() || null,
    ...readDriver(formData),
    saps_case_number: String(formData.get("saps_case_number") ?? "").trim() || null,
    saps_station: String(formData.get("saps_station") ?? "").trim() || null,
    third_party_name: String(formData.get("third_party_name") ?? "").trim() || null,
    third_party_contact: String(formData.get("third_party_contact") ?? "").trim() || null,
    third_party_reg_no: String(formData.get("third_party_reg_no") ?? "").trim() || null,
    third_party_insurer: String(formData.get("third_party_insurer") ?? "").trim() || null,
    injuries: String(formData.get("injuries") ?? "") === "on",
    injury_notes: String(formData.get("injury_notes") ?? "").trim() || null,
    insurer: String(formData.get("insurer") ?? "").trim() || null,
    claim_number: String(formData.get("claim_number") ?? "").trim() || null,
    claim_lodged_on: lodgedOn,
    excess_incl_cents: centsOrNull(String(formData.get("excess_incl_cents") ?? "")),
    claimed_incl_cents: centsOrNull(String(formData.get("claimed_incl_cents") ?? "")),
    settled_incl_cents: settledCents,
    settled_on: settledOn,
    claim_notes: String(formData.get("claim_notes") ?? "").trim() || null,
    job_card_id: uuidOrNull(String(formData.get("job_card_id") ?? "")),
  };
}

export async function recordIncident(formData: FormData): Promise<void> {
  const { profile, farmId } = await requireFarmUser();

  const machineId = uuidOrNull(String(formData.get("machine_id") ?? ""));
  if (!machineId) bounce("missing-machine");

  // Datetime-local posts "2026-06-14T09:30" with no zone. Read as the farm's own wall
  // clock, which is what somebody standing at the scene typed: South African time,
  // +02:00 all year (no daylight saving). `new Date(whenRaw)` read it in the SERVER's
  // zone, and Vercel runs UTC, so every new accident was stored two hours late.
  // Existing rows are left as they are. An unparseable value used to throw a
  // RangeError from `toISOString()` before the check below could bounce it.
  const whenRaw = String(formData.get("occurred_at") ?? "").trim();
  let occurredAt = new Date().toISOString();
  if (whenRaw !== "") {
    const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(whenRaw) ? `${whenRaw}:00` : whenRaw;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?$/.test(local)) bounce("incident-bad-date");
    const when = new Date(`${local}+02:00`);
    if (Number.isNaN(when.getTime())) bounce("incident-bad-date");
    occurredAt = when.toISOString();
  }

  const supabase = await createClient();
  const { error } = await supabase.from("incidents").insert({
    farm_id: farmId,
    machine_id: machineId,
    occurred_at: occurredAt,
    reported_by: profile.id,
    ...readFields(formData),
  });
  if (error) {
    reportUnlessRefused(error, "incidents:recordIncident");
    bounce("incident-save-failed");
  }

  revalidatePath("/incidents");
  redirect("/incidents?saved=incident-added");
}

export async function updateIncident(formData: FormData): Promise<void> {
  await requireFarmUser();

  const id = uuidOrNull(String(formData.get("id") ?? ""));
  if (!id) bounce("incident-missing");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("incidents")
    // `machine_id` and `occurred_at` are NOT in the update path. Re-pointing an accident at
    // a different vehicle or a different day changes what the record says happened, on a
    // row a farm may later hand to an insurer or a court. A mistake is removed and
    // recaptured, which leaves both acts in `audit_log`.
    .update(readFields(formData))
    .eq("id", id)
    .is("deleted_at", null)
    .select("id");
  if (error) {
    reportUnlessRefused(error, "incidents:updateIncident");
    bounce("incident-save-failed");
  }
  // RLS answers success with zero rows to somebody it refuses. Saying "saved" there would
  // be the screen reporting a change the database declined to make.
  if (!data || data.length === 0) bounce("incident-missing");

  revalidatePath("/incidents");
  redirect("/incidents?saved=incident-updated");
}

/** Soft delete, per the global convention: off the screen, not out of the history. */
export async function removeIncident(formData: FormData): Promise<void> {
  const { profile } = await requireFarmUser();

  const id = uuidOrNull(String(formData.get("id") ?? ""));
  if (!id) bounce("incident-missing");

  const supabase = await createClient();
  // Checked BEFORE the write. A soft delete makes the row fail its own SELECT policy, so
  // asking the update to return it asks for the row the policy has just been told to hide.
  const { data: found, error: foundError } = await supabase
    .from("incidents")
    .select("id")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (foundError) redirect(`/incidents?error=${errorCode(foundError, "incidents:remove:find")}`);
  if (!found) bounce("incident-missing");

  const { error } = await supabase
    .from("incidents")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id)
    .is("deleted_at", null);
  if (error) {
    reportUnlessRefused(error, "incidents:removeIncident");
    bounce("incident-save-failed");
  }

  revalidatePath("/incidents");
  redirect("/incidents?saved=incident-removed");
}
