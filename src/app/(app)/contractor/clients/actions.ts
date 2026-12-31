"use server";

import { revalidatePath } from "next/cache";
import { chosenRecordId, idTaken } from "@/lib/record-id";
import { redirect } from "next/navigation";
import { vehicleSlotsFree } from "@/lib/billing/service";
import { createClient } from "@/lib/supabase/server";
import { parseRandsToCents } from "@/lib/money";
import { createServiceClient } from "@/lib/supabase/service";
import { requireRole } from "@/lib/auth";
import { runOnce } from "@/lib/request-claim";
import { classifyFailure, errorCode } from "@/lib/action-errors";
import { captureError } from "@/lib/observability";

/**
 * A partner's own client book, and the road from it to a real FLEETWISE farm (F15).
 *
 * Everything here is scoped to the caller's own workshop by RLS (0390), so no action
 * needs to prove which workshop it is acting for, the database will not let it act for
 * another one. The interesting parts are the two that cross the tenant boundary:
 *
 *   requestClientLink, raises a PENDING workshop_link. That grants nothing:
 *     `app.has_farm_access` counts only 'active', and only the farm's own owner/manager
 *     can promote it. It also never tells the partner whether the customer has a
 *     FLEETWISE account, because "does this address have an account here" is not a
 *     question any partner should be able to ask of the whole customer base. The reply
 *     is the same either way.
 *
 *   syncClientVehicles, copies the partner's notebook vehicles into the now-linked
 *     farm's real fleet. Runs through the RLS client, so it succeeds only because the
 *     link is active; a revoked partner writing to a farm they no longer serve is
 *     rejected by the same policy that governs every other machine insert.
 */

/** A bounded integer from the form, or null when it was left blank. */
function intOrNull(fd: FormData, k: string, min: number, max: number): number | null {
  const raw = String(fd.get(k) ?? "").trim();
  if (raw === "") return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
}

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

async function ownWorkshopId(): Promise<string> {
  const profile = await requireRole(["workshop"]);
  if (!profile.workshop_id) redirect("/contractor?error=no-workshop");
  return profile.workshop_id;
}

// == The book =================================================================

export async function createClientRecord(formData: FormData) {
  // Once per request (offline-first, phase 4): a save kept on a phone and sent again, or a retry
  // after a lost answer, must not make the same record twice.
  return runOnce(
    formData,
    "clients:create",
    async () => {
      const workshopId = await ownWorkshopId();
      const name = String(formData.get("name") ?? "").trim();
      if (!name) redirect("/contractor/clients?error=need-name");

      const supabase = await createClient();

      /*
       * "Add to my book" on a farm this partner is ALREADY connected to must produce a
       * connected record, not a stray unlinked one filed under "everyone else", that was
       * the whole point of the control. The farm id is taken from the form but VERIFIED
       * against a live active link before it is used, so a hand-edited value cannot bind a
       * record to a farm the partner does not serve.
       */
      const claimedFarm = String(formData.get("farm_id") ?? "").trim();
      let linkedFarmId: string | null = null;
      if (claimedFarm) {
        const { data: link, error: linkError } = await supabase
          .from("workshop_links")
          .select("farm_id")
          .eq("workshop_id", workshopId)
          .eq("farm_id", claimedFarm)
          .eq("status", "active")
          .is("deleted_at", null)
          .maybeSingle();
        // Unread is not "not connected": saving on it would file the stray unlinked record above.
        if (linkError) redirect(`/contractor/clients?error=${errorCode(linkError, "app/contractor/clients/actions:createClientRecord:link")}`);
        linkedFarmId = (link as { farm_id: string } | null)?.farm_id ?? null;
      }

      // The id the phone chose (a client made offline opens there before it arrives).
      const chosen = chosenRecordId(formData);
      const insertClient = (id: string | null) => supabase
        .from("partner_clients")
        .insert({
          ...(id ? { id } : {}),
          workshop_id: workshopId,
          name,
          farm_id: linkedFarmId,
          link_status: linkedFarmId ? "linked" : "unlinked",
          linked_at: linkedFarmId ? new Date().toISOString() : null,
          contact_name: s(formData, "contact_name"),
          phone: s(formData, "phone"),
          whatsapp: s(formData, "whatsapp"),
          email: s(formData, "email"),
          address: s(formData, "address"),
          notes: s(formData, "notes"),
        })
        .select("id")
        .single();
      let { data, error } = await insertClient(chosen);
      if (chosen && idTaken(error)) ({ data, error } = await insertClient(null));

      if (error) redirect(`/contractor/clients?error=${errorCode(error, "app/contractor/clients/actions:createClientRecord")}`);
      revalidatePath("/contractor/clients");
      // Land on the new record WITH the confirmation, so the save is not silent.
      return `/contractor/clients/${(data as { id: string }).id}?saved=1`;
    },
    { whileRunning: "/contractor/clients?error=still-saving" },
  );
}

export async function updateClientRecord(formData: FormData) {
  await ownWorkshopId();
  const id = String(formData.get("client_id") ?? "");
  const limit = s(formData, "credit_limit");
  const limitCents = parseRandsToCents(limit ?? "");
  if (limit && (limitCents == null || limitCents < 0)) redirect(`/contractor/clients/${id}?error=need-amount`);
  const supabase = await createClient();

  const { error } = await supabase
    .from("partner_clients")
    .update({
      name: String(formData.get("name") ?? "").trim() || undefined,
      contact_name: s(formData, "contact_name"),
      phone: s(formData, "phone"),
      whatsapp: s(formData, "whatsapp"),
      email: s(formData, "email"),
      address: s(formData, "address"),
      // Billing identity (0410). A client record was an address-book entry; commercial
      // terms were retyped on every document, which is how they drift.
      trading_name: s(formData, "trading_name"),
      reg_number: s(formData, "reg_number"),
      vat_number: s(formData, "vat_number"),
      payment_terms_days: intOrNull(formData, "payment_terms_days", 0, 365),
      credit_limit_cents: limitCents,
      notes: s(formData, "notes"),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) redirect(`/contractor/clients/${id}?error=${errorCode(error, "app/contractor/clients/actions:updateClientRecord")}`);
  revalidatePath(`/contractor/clients/${id}`);
  redirect(`/contractor/clients/${id}?saved=1`);
}

export async function removeClientRecord(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const id = String(formData.get("client_id") ?? "");
  const supabase = await createClient();
  const { error } = await supabase
    .from("partner_clients")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);
  if (error) redirect(`/contractor/clients/${id}?error=${errorCode(error, "app/contractor/clients/actions:removeClientRecord")}`);
  revalidatePath("/contractor/clients");
  redirect("/contractor/clients?removed=1");
}

// == The notebook vehicles ====================================================

export async function addClientVehicle(formData: FormData) {
  // Once per request (offline-first, phase 4): a save kept on a phone and sent again, or a retry
  // after a lost answer, must not make the same record twice.
  return runOnce(
    formData,
    "clients:add-vehicle",
    async () => {
      const workshopId = await ownWorkshopId();
      const clientId = String(formData.get("client_id") ?? "");
      const name = String(formData.get("name") ?? "").trim();
      if (!clientId || !name) redirect(`/contractor/clients/${clientId}?error=need-name`);

      const yearRaw = Number.parseInt(String(formData.get("year") ?? ""), 10);
      const supabase = await createClient();
      const chosen = chosenRecordId(formData);
      const insertVehicle = (id: string | null) => supabase.from("partner_client_vehicles").insert({
        ...(id ? { id } : {}),
        workshop_id: workshopId,
        client_id: clientId,
        name,
        make: s(formData, "make"),
        model: s(formData, "model"),
        reg_no: s(formData, "reg_no"),
        serial_no: s(formData, "serial_no"),
        year: Number.isFinite(yearRaw) && yearRaw > 1900 && yearRaw < 2200 ? yearRaw : null,
        notes: s(formData, "notes"),
      });
      let { error } = await insertVehicle(chosen);
      if (chosen && idTaken(error)) ({ error } = await insertVehicle(null));

      if (error) redirect(`/contractor/clients/${clientId}?error=${errorCode(error, "app/contractor/clients/actions:addClientVehicle")}`);
      revalidatePath(`/contractor/clients/${clientId}`);
      return `/contractor/clients/${clientId}?added=1`;
    },
    { whileRunning: `/contractor/clients/${String(formData.get("client_id") ?? "")}?error=still-saving` },
  );
}

export async function removeClientVehicle(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const clientId = String(formData.get("client_id") ?? "");
  const vehicleId = String(formData.get("vehicle_id") ?? "");
  const supabase = await createClient();
  const { error } = await supabase
    .from("partner_client_vehicles")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", vehicleId)
    .eq("client_id", clientId);
  if (error) redirect(`/contractor/clients/${clientId}?error=${errorCode(error, "app/contractor/clients/actions:removeClientVehicle")}`);
  revalidatePath(`/contractor/clients/${clientId}`);
  redirect(`/contractor/clients/${clientId}`);
}

// == Connect ==================================================================

/**
 * Ask a client to connect their FLEETWISE farm to this partner.
 *
 * If the email belongs to a farm owner/manager, this raises a PENDING `workshop_link`
 * that appears on their Partners screen for approval. If it does not, nothing is raised
 * and the partner is given a sign-up link to share. **The partner sees the same
 * confirmation in both cases**, deliberately, so this cannot be used to test whether an
 * address has an account.
 *
 * The lookup runs under the service role because a partner has no business reading the
 * user table; the only thing that escapes it is a pending request, which grants nothing.
 */
export async function requestClientLink(formData: FormData) {
  const workshopId = await ownWorkshopId();
  const clientId = String(formData.get("client_id") ?? "");
  const supabase = await createClient();

  const { data: clientData, error: clientError } = await supabase
    .from("partner_clients")
    .select("id, email, farm_id, link_status")
    .eq("id", clientId)
    .maybeSingle();
  if (clientError) redirect(`/contractor/clients/${clientId}?error=${errorCode(clientError, "app/contractor/clients/actions:requestClientLink:client")}`);
  const client = clientData as { id: string; email: string | null; farm_id: string | null; link_status: string } | null;
  if (!client) redirect("/contractor/clients?error=not-found");
  if (client.farm_id) redirect(`/contractor/clients/${clientId}?error=already-linked`);

  const email = (client.email ?? "").trim().toLowerCase();
  if (!email) redirect(`/contractor/clients/${clientId}?error=need-email`);

  const svc = createServiceClient();
  const { data: userData, error: userError } = await svc
    .from("users")
    .select("farm_id, role")
    .ilike("email", email)
    .in("role", ["owner", "manager"])
    .eq("active", true)
    .is("deleted_at", null)
    .limit(1);
  // A failed lookup is not "not on FLEETWISE": the request would never reach a farm that
  // is. Saying so reveals nothing about the address, only that we failed.
  if (userError) redirect(`/contractor/clients/${clientId}?error=${errorCode(userError, "app/contractor/clients/actions:requestClientLink:lookup")}`);

  const match = ((userData ?? []) as { farm_id: string | null }[])[0];

  if (match?.farm_id) {
    /*
     * There may already be a row for this pair, and its status decides what happens.
     * An earlier version upserted with `ignoreDuplicates`, which meant a REVOKED
     * relationship could never be reopened: the insert silently did nothing while the
     * screen said "asked", and no request ever reached the farm.
     */
    const { data: existing, error: existingError } = await supabase
      .from("workshop_links")
      .select("status")
      .eq("workshop_id", workshopId)
      .eq("farm_id", match.farm_id)
      .maybeSingle();
    if (existingError) redirect(`/contractor/clients/${clientId}?error=${errorCode(existingError, "app/contractor/clients/actions:requestClientLink:existing")}`);
    const current = (existing as { status: string } | null)?.status ?? null;

    if (current === "active") {
      // Already connected, the request is moot; bind the record and say so.
      const { error: bindError } = await supabase
        .from("partner_clients")
        .update({
          farm_id: match.farm_id,
          link_status: "linked",
          linked_at: new Date().toISOString(),
        })
        .eq("id", clientId);
      if (bindError) redirect(`/contractor/clients/${clientId}?error=${errorCode(bindError, "app/contractor/clients/actions:requestClientLink:bind")}`);
      revalidatePath(`/contractor/clients/${clientId}`);
      redirect(`/contractor/clients/${clientId}?connected=1`);
    }

    // Pending grants nothing, `has_farm_access` counts only active, so raising or
    // reopening one is safe. A revoked row is set back to pending so a relationship can
    // be restarted; the farm still has to approve it.
    //
    // The test fence (20261014120000) refuses a link between a test workshop and a real
    // farm, or the other way round. To this partner that farm is not on FLEETWISE: the
    // reply is the same "asked" as for an unknown address, since "forbidden" would tell a
    // test account which addresses have real farms, and nothing is reported, because the
    // refusal is the design working. Any other refusal is still an error.
    let fenced = false;
    const isFence = (e: { code?: string; message?: string }) =>
      e.code === "42501" && /^Test and real never mix/.test(e.message ?? "");
    if (current === null) {
      const { error: raiseError } = await supabase
        .from("workshop_links")
        .insert({ workshop_id: workshopId, farm_id: match.farm_id, status: "pending" });
      // "Asked" over a failed insert is the silent no-request this action was rewritten to end.
      if (raiseError && isFence(raiseError)) fenced = true;
      else if (raiseError) redirect(`/contractor/clients/${clientId}?error=${errorCode(raiseError, "app/contractor/clients/actions:requestClientLink:raise")}`);
    } else if (current === "revoked") {
      // Through the service role, narrowly: `wl_upd` (0403) lets only the farm's owner or
      // manager update a link, so a partner may never approve itself, and through the
      // partner's own client this update matched zero rows, returned no error, and said
      // "asked" while no request reached the farm. Only revoked -> pending is written here,
      // which grants nothing; the farm still has to approve it. The extras the farm once
      // granted (0400) are cleared with it: a disconnect changes only the status, and a
      // reopened request approved as new would otherwise hand back costs and the team's
      // phone numbers that nobody chose again. It starts where a new request starts.
      const { data: reopened, error: reopenError } = await svc
        .from("workshop_links")
        .update({ status: "pending", see_all_vehicles: false, see_service_history: false, see_costs: false, see_team: false })
        .eq("workshop_id", workshopId)
        .eq("farm_id", match.farm_id)
        .eq("status", "revoked")
        .select("workshop_id");
      if (reopenError && isFence(reopenError)) fenced = true;
      else if (reopenError) redirect(`/contractor/clients/${clientId}?error=${errorCode(reopenError, "app/contractor/clients/actions:requestClientLink:reopen")}`);
      // No row: the link changed since it was read (the farm acted meanwhile). Not "asked".
      else if (!reopened?.length) {
        captureError(new Error("requestClientLink:reopen matched no revoked link"), { where: "contractor-clients:reopen", workshopId });
        redirect(`/contractor/clients/${clientId}?error=try-again`);
      }
    }

    const { error: markError } = await supabase
      .from("partner_clients")
      .update({
        link_status: "requested",
        requested_at: new Date().toISOString(),
        // Which farm this request is aimed at, so an approval binds exactly this record
        // and not another of the workshop's outstanding requests (0392). None across the
        // fence: no request reached that farm, so there is nothing for it to approve.
        ...(fenced ? {} : { requested_farm_id: match.farm_id }),
      })
      .eq("id", clientId);
    // Without `requested_farm_id` the farm's approval cannot bind this record.
    if (markError) redirect(`/contractor/clients/${clientId}?error=${errorCode(markError, "app/contractor/clients/actions:requestClientLink:mark-farm")}`);
  } else {
    // Not on FLEETWISE (or not an owner/manager). Record that we asked, so the partner's
    // own list shows they have chased it, and hand them a link to share.
    const { error: markError } = await supabase
      .from("partner_clients")
      .update({ link_status: "requested", requested_at: new Date().toISOString() })
      .eq("id", clientId);
    if (markError) redirect(`/contractor/clients/${clientId}?error=${errorCode(markError, "app/contractor/clients/actions:requestClientLink:mark")}`);
  }

  revalidatePath(`/contractor/clients/${clientId}`);
  // Same destination either way, the partner is not told which branch ran.
  redirect(`/contractor/clients/${clientId}?asked=1`);
}

/**
 * Copy this client's notebook vehicles into the linked farm's real fleet.
 *
 * Only offered once the link is ACTIVE, and only once, `synced_at` closes the offer, so
 * pressing twice cannot duplicate a fleet. Each copied row records the `machine_id` it
 * became, so the notebook entry and the real asset stay traceable to each other.
 *
 * Written through the RLS client on purpose: it succeeds because the partner currently
 * has access to that farm, and stops succeeding the moment that access is revoked.
 */
export async function syncClientVehicles(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const clientId = String(formData.get("client_id") ?? "");
  const supabase = await createClient();

  const { data: clientData, error: clientError } = await supabase
    .from("partner_clients")
    .select("id, farm_id, synced_at")
    .eq("id", clientId)
    .maybeSingle();
  if (clientError) redirect(`/contractor/clients/${clientId}?error=${errorCode(clientError, "app/contractor/clients/actions:syncClientVehicles:client")}`);
  const client = clientData as { id: string; farm_id: string | null; synced_at: string | null } | null;
  if (!client?.farm_id) redirect(`/contractor/clients/${clientId}?error=not-linked`);
  if (client.synced_at) redirect(`/contractor/clients/${clientId}?error=already-synced`);

  const { data: vData, error: vError } = await supabase
    .from("partner_client_vehicles")
    .select("id, name, make, model, reg_no, serial_no, year, notes")
    .eq("client_id", clientId)
    .is("machine_id", null)
    .is("deleted_at", null);
  // Unread is not "nothing to copy": with no failures counted, `synced_at` below would
  // close the offer on a fleet that never moved.
  if (vError) redirect(`/contractor/clients/${clientId}?error=${errorCode(vError, "app/contractor/clients/actions:syncClientVehicles:vehicles")}`);

  const vehicles = (vData ?? []) as {
    id: string; name: string; make: string | null; model: string | null;
    reg_no: string | null; serial_no: string | null; year: number | null; notes: string | null;
  }[];

  // The farm's vehicle ceiling applies here too, and this is the path where the wording
  // matters most: the person pressing the button is the CONTRACTOR, who is not the one
  // paying and cannot fix it. "Upgrade your plan" would be nonsense to them.
  //
  // Refused before any copy, because a partial sync is the worst outcome, `synced_at`
  // closes the offer, so the farmer would be left with half a fleet and the contractor
  // with no way to finish it.
  const slotsFree = await vehicleSlotsFree(supabase, client.farm_id);
  if (slotsFree !== null && vehicles.length > slotsFree) {
    redirect(`/contractor/clients/${clientId}?error=vehicle-limit-client`);
  }

  // THE CLAIM (repeat-tap follow-up). Two presses both read `synced_at` empty above and
  // both copied the whole fleet. Only the press that sets it first goes on; it is released
  // again below if anything failed, so the offer reopens for what is left.
  const { data: claimed, error: claimError } = await supabase
    .from("partner_clients")
    .update({ synced_at: new Date().toISOString() })
    .eq("id", clientId)
    .is("synced_at", null)
    .select("id")
    .maybeSingle();
  if (claimError) redirect(`/contractor/clients/${clientId}?error=${errorCode(claimError, "app/contractor/clients/actions:syncClientVehicles:claim")}`);
  if (!claimed) redirect(`/contractor/clients/${clientId}?error=already-synced`);

  let copied = 0;
  let failed = 0;
  for (const v of vehicles) {
    const { data: created, error } = await supabase
      .from("machines")
      .insert({
        farm_id: client.farm_id,
        name: v.name,
        // The notebook does not ask for a machine type, and guessing one from a
        // free-text make would put a wrong label on someone's asset. `atv_other` is the
        // catch-all the enum already has; the farm corrects it in one tap.
        type: "atv_other",
        make: v.make,
        model: v.model,
        reg_no: v.reg_no,
        serial_no: v.serial_no,
        year: v.year,
        notes: v.notes,
        status: "active",
        created_by: profile.id,
      })
      .select("id")
      .single();

    if (error || !created) {
      failed += 1;
      // The count tells the partner; a refusal our SQL raises on purpose (the vehicle
      // ceiling, a duplicate registration) is theirs to fix, anything else is ours to hear of.
      if (error && classifyFailure(error).report) captureError(error, { where: "contractor-clients:sync:copy" });
      continue;
    }
    const { error: traceError } = await supabase
      .from("partner_client_vehicles")
      .update({ machine_id: (created as { id: string }).id })
      .eq("id", v.id);
    // The machine exists, so it counts as copied; counting it failed would keep the offer
    // open and a second press would copy it again. We hear that the trace is missing.
    if (traceError) captureError(traceError, { where: "contractor-clients:sync:trace" });
    copied += 1;
  }

  /*
   * Only close the offer when everything intended actually landed. `synced_at` hides the
   * "copy them across" button for good, so setting it after a partial copy would strand
   * the rest, a revoked link, a rejected row or a dropped connection would silently cost
   * the partner vehicles they believed they had moved, with no way back to the button.
   */
  if (failed > 0) {
    // Reopen the offer for what did not land (the claim above closed it). Left closed, the
    // rest would be stranded with no button; reopened, a second press finds only the
    // vehicles without a trace. One whose trace update also failed would be copied again,
    // which is why both failures are reported.
    const { error: reopenError } = await supabase
      .from("partner_clients")
      .update({ synced_at: null })
      .eq("id", clientId);
    if (reopenError) captureError(reopenError, { where: "contractor-clients:sync:reopen" });
  }

  revalidatePath(`/contractor/clients/${clientId}`);
  revalidatePath("/machines");
  redirect(
    failed === 0
      ? `/contractor/clients/${clientId}?synced=${copied}`
      : `/contractor/clients/${clientId}?synced=${copied}&failed=${failed}`,
  );
}
