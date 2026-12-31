"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  requireCurrentFarmRole,
  requireEntitlement,
} from "@/lib/auth";
import { parseRandsToCents } from "@/lib/money";
import { FUEL_ACTIVITIES, FUEL_FARM_LEVEL } from "@/lib/fuel";
import { todayLocal } from "@/lib/format";
import { recordFuelIssue } from "@/lib/domain/fleet-commands";
import { runOnce } from "@/lib/request-claim";
import { errorCode, reportUnlessRefused } from "@/lib/action-errors";
import { withTab } from "@/components/ui/tabs-url";
import { typedNumber } from "@/lib/typed-number";
import { backToList } from "@/lib/back-to-list";
import { isUuid } from "@/lib/ids";

/** The fuel page on the tab it was saved from. Not the vehicle a tile on another page asked for: that opens a pop-up. */
const backToFuel = () => backToList("/fuel", { without: ["machine"] });

function bounce(msg: string): never {
  redirect(`/fuel?error=${encodeURIComponent(msg)}`);
}

/** What a tank is called and holds, from its form. A size that cannot be read is said, not stored as "not known". */
function tankFields(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const typed = String(formData.get("capacity_l") ?? "").trim();
  const capacity = typedNumber(typed);
  if (!name) bounce("Enter a tank name");
  if (typed && (capacity == null || capacity < 0)) bounce("invalid-values");
  return { name, capacity_l: capacity != null && capacity > 0 ? capacity : null };
}

/** Add a storage tank (owner/manager). */
export async function addFuelTank(formData: FormData) {
  const { farmId } = await requireCurrentFarmRole(
    ["owner", "manager"],
    "/fuel?error=forbidden",
  );
  await requireEntitlement("fuel", "/fuel"); // plan gate (Professional+), not just hidden UI
  const fields = tankFields(formData);

  const supabase = await createClient();
  const { error } = await supabase.from("fuel_tanks").insert({ farm_id: farmId, ...fields });
  if (error) {
    reportUnlessRefused(error, "fuel:tank");
    bounce("save-failed");
  }
  revalidatePath("/fuel");
  redirect((await backToFuel())("?saved=tank"));
}

/** One of this farm's tanks that is still in use, for the two actions below. */
async function ownTank(formData: FormData) {
  const { profile, farmId } = await requireCurrentFarmRole(["owner", "manager"], "/fuel?error=forbidden");
  await requireEntitlement("fuel", "/fuel");
  const tankId = String(formData.get("tank_id") ?? "").trim();
  if (!isUuid(tankId)) redirect("/fuel?error=not-found");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fuel_tanks").select("id").eq("id", tankId).eq("farm_id", farmId).is("deleted_at", null).maybeSingle();
  if (error) redirect(`/fuel?error=${errorCode(error, "fuel:tank:read")}`);
  if (!data) redirect("/fuel?error=not-found");
  return { supabase, profile, farmId, tankId };
}

/** Correct a tank's name or size (owner/manager). Neither could be changed until 30 Dec 2026. */
export async function updateFuelTank(formData: FormData) {
  const { supabase, farmId, tankId } = await ownTank(formData);
  const { error } = await supabase.from("fuel_tanks").update(tankFields(formData)).eq("id", tankId).eq("farm_id", farmId);
  if (error) redirect(`/fuel?error=${errorCode(error, "fuel:tank:update")}`);
  revalidatePath("/fuel");
  redirect((await backToFuel())("?saved=tank"));
}

/** Take a tank out of use (owner/manager). What went through it stays in the costs, the reports and the logbooks. */
export async function removeFuelTank(formData: FormData) {
  const { supabase, profile, farmId, tankId } = await ownTank(formData);
  // Not asked back: the row is hidden once deleted (CLAUDE.md, soft deletes).
  const { error } = await supabase.from("fuel_tanks")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id }).eq("id", tankId).eq("farm_id", farmId);
  if (error) redirect(`/fuel?error=${errorCode(error, "fuel:tank:remove")}`);
  revalidatePath("/fuel");
  redirect((await backToFuel())("?saved=tank-removed"));
}

/** Log a delivery / fill into a tank (owner/manager). What was paid is stored as it was paid:
 *  diesel and petrol are zero-rated, so there is no VAT to take off (20261230100000). The total is
 *  kept beside the price a litre, which is what the draws are priced from. Deliveries are tank
 *  stock, they do NOT book a cost_entry (per-issue attribution model, migration 0241). */
export async function addFuelDelivery(formData: FormData) {
  return runOnce(
    formData,
    "fuel:delivery",
    async () => {
      const { profile, farmId } = await requireCurrentFarmRole(
        ["owner", "manager"],
        "/fuel?error=forbidden",
      );
      await requireEntitlement("fuel", "/fuel"); // plan gate (Professional+)
      const tankId = String(formData.get("tank_id") ?? "").trim();
      const dateRaw = String(formData.get("date") ?? "").trim();
      const litres = typedNumber(formData.get("litres")) ?? 0;
      const supplier = String(formData.get("supplier") ?? "").trim() || null;
      const invoiceNo = String(formData.get("invoice_no") ?? "").trim() || null;
      const costRaw = String(formData.get("cost") ?? "").trim();
      const paidCents = parseRandsToCents(costRaw);
      if (!tankId || litres <= 0) bounce("Enter a tank and litres");
      if (costRaw && (paidCents == null || paidCents < 0)) bounce("invalid-values");
      if (dateRaw > todayLocal()) bounce("fuel-future");

      const supabase = await createClient();
      const { data: tank, error: tankError } = await supabase
        .from("fuel_tanks")
        .select("id")
        .eq("id", tankId)
        .eq("farm_id", farmId)
        .is("deleted_at", null)
        .maybeSingle();
      if (tankError) redirect(`/fuel?error=${errorCode(tankError, "fuel:delivery:tank")}`);
      if (!tank) bounce("Pick a tank");
      const { error } = await supabase.from("fuel_deliveries").insert({
        farm_id: farmId,
        tank_id: tankId,
        date: dateRaw || todayLocal(),
        litres,
        cost_cents: paidCents,
        price_per_l_cents: paidCents != null ? Math.round(paidCents / litres) : null,
        vat_rate_bps: paidCents != null ? 0 : null,
        supplier,
        invoice_no: invoiceNo,
        by_user: profile.id,
      });
      if (error) {
        reportUnlessRefused(error, "fuel:delivery");
        bounce("save-failed");
      }
      revalidatePath("/fuel");
      return (await backToFuel())("?saved=delivery");
    },
    { whileRunning: "/fuel?error=still-saving" },
  );
}

/** Log a per-machine draw (owner/manager/mechanic/operator). What it cost is stored as it was
 *  typed, without VAT to take off (20261230100000); the issue is the authoritative per-machine fuel
 *  cost (→ cost_entries, migration 0241). Also writes a driver-usage log when a driver + meter are
 *  known (FR-13.1). */
export async function addFuelIssue(formData: FormData) {
  return runOnce(
    formData,
    "fuel:draw",
    async () => {
      const { profile, farmId } = await requireCurrentFarmRole(
        ["owner", "manager", "mechanic", "operator"],
        "/fuel?error=forbidden",
      );
      await requireEntitlement("fuel", "/fuel"); // plan gate (Professional+)
      // Return to the originating machine page when asked, else the fuel page.
      const rawBack = String(formData.get("redirect_to") ?? "");
      const back = rawBack.startsWith("/machines/") ? rawBack : "/fuel";
      // The machine page keeps its fuel under History: go back to the tab the form was on.
      const toFuel = await backToFuel();
      const land = (query: string) => (back === "/fuel" ? toFuel(`?${query}`) : withTab(`${back}?${query}`, "history"));
      const fail = (msg: string): never => redirect(land(`error=${encodeURIComponent(msg)}`));
      const tankId = String(formData.get("tank_id") ?? "").trim();
      const machineRaw = String(formData.get("machine_id") ?? "").trim();
      const dateRaw = String(formData.get("date") ?? "").trim();
      const litres = typedNumber(formData.get("litres")) ?? 0;
      const meterRaw = String(formData.get("meter_reading") ?? "").trim();
      const meter = typedNumber(meterRaw);
      const activityRaw = String(formData.get("activity") ?? "").trim();
      const activity = (FUEL_ACTIVITIES as readonly string[]).includes(activityRaw) ? activityRaw : null;
      const costRaw = String(formData.get("cost") ?? "").trim();
      const costCents = parseRandsToCents(costRaw);
      if (!tankId || litres <= 0) fail("Enter a tank and litres");
      if (meterRaw !== "" && (meter == null || meter < 0)) fail("Enter a valid meter reading");
      if (costRaw && (costCents == null || costCents < 0)) fail("invalid-values");
      if (dateRaw > todayLocal()) fail("fuel-future");

      const supabase = await createClient();
      const { data: tank, error: tankError } = await supabase
        .from("fuel_tanks")
        .select("id")
        .eq("id", tankId)
        .eq("farm_id", farmId)
        .is("deleted_at", null)
        .maybeSingle();
      if (tankError) redirect(land(`error=${errorCode(tankError, "fuel:draw:tank")}`));
      if (!tank) fail("Pick a tank");

      // Validate the machine belongs to this farm (or allow farm-level: no machine). The
      // dialog posts FUEL_FARM_LEVEL for an explicit "Whole farm" choice, so an empty value
      // can be a placeholder the browser refuses rather than a silent farm-level draw.
      let machineId: string | null = null;
      if (machineRaw && machineRaw !== FUEL_FARM_LEVEL) {
        const { data: m, error: machineError } = await supabase
          .from("machines").select("id").eq("id", machineRaw).eq("farm_id", farmId).is("deleted_at", null).maybeSingle();
        if (machineError) redirect(land(`error=${errorCode(machineError, "fuel:draw:machine")}`));
        if (!m) fail("Pick a machine");
        machineId = machineRaw;
      }

      // Resolve the driver: an explicitly-chosen active farm user, else the person capturing.
      const driverRaw = String(formData.get("driver_user_id") ?? "").trim() || null;
      let driverId = profile.id;
      if (driverRaw) {
        const { data: isMember, error: memberError } = await supabase.rpc(
          "is_active_farm_member",
          { p_farm: farmId, p_user: driverRaw },
        );
        // A failed check is not "that driver is not on the farm".
        if (memberError) redirect(land(`error=${errorCode(memberError, "fuel:draw:driver")}`));
        if (isMember !== true) fail("not-found");
        driverId = driverRaw;
      }

      const date = dateRaw || todayLocal();

      // ONE transaction. This used to be two inserts, the draw, then the driver-usage log
      // whose result was never read, so a failure on the second left the litres and the cost
      // recorded and the driver's utilisation history quietly missing (the 11 September 2026
      // audit listed it). `record_fuel_issue` writes both or neither, and re-checks the role and
      // the plan in the database.
      try {
        await recordFuelIssue(supabase, {
          farmId,
          tankId,
          machineId,
          date,
          litres,
          meterReading: meter,
          costInclCents: costCents,
          activity,
          driverUserId: driverId,
        });
      } catch (e) {
        // Nothing was written (one transaction), so going back is safe. Never the database's
        // words in the URL: a refusal our SQL raises keeps its own, anything else is reported.
        redirect(land(`error=${errorCode(e as Error, "fuel:draw")}`));
      }

      revalidatePath("/fuel");
      if (machineId) revalidatePath(`/machines/${machineId}`);
      return land("saved=draw");
    },
    { whileRunning: "/fuel?error=still-saving" },
  );
}

/**
 * Record what the tank actually holds (SCOPE §9).
 *
 * The count is only ever as good as the captures behind it: diesel that leaves without a draw being
 * logged appears nowhere until somebody puts a stick in the tank. From this measurement the count
 * goes on (20261230090000), and what it differed from the count before it is said on the tank's
 * card. Nothing is written to make the two agree: the difference is a question for a person.
 */
export async function addFuelDip(formData: FormData) {
  return runOnce(
    formData,
    "fuel:dip",
    async () => {
      const { profile, farmId } = await requireCurrentFarmRole(
        ["owner", "manager", "mechanic", "operator"],
        "/fuel?error=forbidden",
      );
      await requireEntitlement("fuel", "/fuel");
      const tankId = String(formData.get("tank_id") ?? "").trim();
      const litres = typedNumber(formData.get("litres"));
      const dippedOn = String(formData.get("dipped_on") ?? "").trim() || todayLocal();
      const note = String(formData.get("note") ?? "").trim().slice(0, 300) || null;
      if (!isUuid(tankId) || litres == null || litres < 0) redirect("/fuel?error=invalid-values");
      if (dippedOn > todayLocal()) redirect("/fuel?error=fuel-future");

      const supabase = await createClient();
      const { error } = await supabase.from("fuel_dips").insert({
        farm_id: farmId,
        tank_id: tankId,
        dipped_on: dippedOn,
        litres,
        note,
        by_user: profile.id,
      });
      if (error) {
        reportUnlessRefused(error, "fuel:dip");
        redirect("/fuel?error=save-failed");
      }

      revalidatePath("/fuel");
      // Which tank: the page answers with what the measurement found.
      return (await backToFuel())(`?saved=dip&measured=${tankId}`);
    },
    { whileRunning: "/fuel?error=still-saving" },
  );
}

/** Move diesel from one tank into another: the storage tank into the bowser (post 11,
 *  20261211110000). Whoever may draw diesel may move it. The litres leave one tank and arrive
 *  in the other; the database gives the move the source tank's price, so a draw from the bowser
 *  costs what the diesel cost. A move is never a cost of its own. */
export async function addFuelTransfer(formData: FormData) {
  return runOnce(
    formData,
    "fuel:transfer",
    async () => {
      const { profile, farmId } = await requireCurrentFarmRole(
        ["owner", "manager", "mechanic", "operator"],
        "/fuel?error=forbidden",
      );
      await requireEntitlement("fuel", "/fuel");
      const fromId = String(formData.get("from_tank_id") ?? "").trim();
      const toId = String(formData.get("to_tank_id") ?? "").trim();
      const dateRaw = String(formData.get("date") ?? "").trim();
      const litres = typedNumber(formData.get("litres")) ?? 0;
      const note = String(formData.get("note") ?? "").trim().slice(0, 500) || null;
      if (!fromId || !toId || litres <= 0) redirect("/fuel?error=transfer-invalid");
      if (fromId === toId) redirect("/fuel?error=transfer-same-tank");
      if (dateRaw && dateRaw > todayLocal()) redirect("/fuel?error=transfer-future");

      const supabase = await createClient();
      const { data: tanks, error: tankError } = await supabase
        .from("fuel_tanks")
        .select("id")
        .in("id", [fromId, toId])
        .eq("farm_id", farmId)
        .is("deleted_at", null);
      if (tankError) redirect(`/fuel?error=${errorCode(tankError, "fuel:transfer:tanks")}`);
      if ((tanks ?? []).length !== 2) redirect("/fuel?error=transfer-invalid");

      const { error } = await supabase.from("fuel_transfers").insert({
        farm_id: farmId,
        from_tank_id: fromId,
        to_tank_id: toId,
        date: dateRaw || todayLocal(),
        litres: Math.round(litres * 10) / 10,
        note,
        by_user: profile.id,
      });
      if (error) {
        reportUnlessRefused(error, "fuel:transfer");
        redirect(`/fuel?error=${errorCode(error, "fuel:transfer")}`);
      }
      revalidatePath("/fuel");
      return (await backToFuel())("?saved=transfer");
    },
    { whileRunning: "/fuel?error=still-saving" },
  );
}

/** The tables a record about diesel is in, by its kind in the list. A fill on a card belongs to its statement. */
const RECORD_TABLE: Record<string, string> = { in: "fuel_deliveries", out: "fuel_issues", move: "fuel_transfers", dip: "fuel_dips" };

/**
 * Take back what was written down wrong or twice (owner/manager): a delivery, a draw, a move or a measurement.
 *
 * The database undoes what came with it: a draw's cost, its meter reading and its line in the driver's log, the prices
 * of the draws after a delivery or a move, and the open question about the record (20261230090000). A wrong move could be
 * taken back before; for the other three the only way was a second wrong record to make up for the first.
 */
export async function removeFuelRecord(formData: FormData) {
  const { profile, farmId } = await requireCurrentFarmRole(["owner", "manager"], "/fuel?error=forbidden");
  await requireEntitlement("fuel", "/fuel");
  const table = RECORD_TABLE[String(formData.get("kind") ?? "")];
  // "id" is what the old "Take this move back" sent; a save kept on a phone still does.
  const id = String(formData.get("record_id") ?? formData.get("id") ?? "").trim();
  if (!table || !isUuid(id)) redirect("/fuel?error=not-found");
  const supabase = await createClient();
  // Read first: a second tap finds it gone and says so, and the update itself is never asked to give the row back.
  const { data: row, error: readError } = await supabase
    .from(table).select("id").eq("id", id).eq("farm_id", farmId).is("deleted_at", null).maybeSingle();
  if (readError) redirect(`/fuel?error=${errorCode(readError, "fuel:record:read")}`);
  if (!row) redirect("/fuel?error=not-found");
  const { error } = await supabase.from(table)
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id }).eq("id", id).eq("farm_id", farmId);
  if (error) redirect(`/fuel?error=${errorCode(error, "fuel:record:remove")}`);
  revalidatePath("/fuel");
  revalidatePath("/machines", "layout");
  redirect((await backToFuel())("?saved=record-removed"));
}

/** The action pages drawn before 30 Dec 2026 call for a move. */
export async function deleteFuelTransfer(formData: FormData) {
  formData.set("kind", "move");
  return removeFuelRecord(formData);
}
