"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { errorCode } from "@/lib/action-errors";
import { requireEntitlement, requireRole } from "@/lib/auth";
import { checkFills, fillKey, flagFills, plainReg, readFills, type FillFlag, type KnownVehicle, type PastFill } from "@/lib/fuel-cards";
import { isMonth } from "@/lib/days";
import { localDay } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { ID_CHUNK, readAll } from "@/lib/supabase/read-all";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { parseCsv } from "@/lib/csv";
import { chosenSheet } from "@/lib/sheet-chosen";
import { FUEL_CARD_CSV_MAX_BYTES } from "@/lib/limits";

const HERE = "/fuel/cards";
/** The reviewed 2 MiB fuel-card CSV cap, unchanged (src/lib/limits.ts). */
const MAX_BYTES = FUEL_CARD_CSV_MAX_BYTES;
/** How far back a fill's odometer and time are held against the ones before it. */
const LOOK_BACK_DAYS = 60;

/** Back to the month the person was looking at. */
const back = (formData: FormData, result = "") => {
  const month = String(formData.get("month") ?? "");
  const params = [isMonth(month) ? `month=${month}` : "", result].filter(Boolean).join("&");
  return params ? `${HERE}?${params}` : HERE;
};

type Db = Awaited<ReturnType<typeof createClient>>;
type VehicleRow = {
  id: string; reg_no: string | null; fuel_tank_litres: number | null;
  meter_type: string; current_reading: number | null; current_reading_date: string | null;
};
type PastRow = { machine_id: string; occurred_at: string; odometer: number | null; vehicle_ref: string | null; card_ref: string; flags: string[] };

// Support equipment never takes fuel (20261114090200), so a fill is never matched to it: the table would refuse the whole
// statement.
const VEHICLE = "id, reg_no, fuel_tank_litres, meter_type, current_reading, current_reading_date";

const known = (v: VehicleRow): KnownVehicle => ({
  id: v.id,
  regKey: plainReg(v.reg_no),
  tankLitres: v.fuel_tank_litres,
  ...(v.meter_type === "km" ? { km: v.current_reading, kmDay: v.current_reading_date } : {}),
});

const past = (h: PastRow): PastFill => ({
  machineId: h.machine_id, occurredAt: h.occurred_at, odometer: h.odometer, vehicleRef: h.vehicle_ref, cardRef: h.card_ref, flags: h.flags,
});

/** The fills already on record that the ones from `earliest` on are held against; of one vehicle when it is given. */
async function fillsBefore(db: Db, farmId: string, earliest: string, machineId?: string): Promise<PastFill[]> {
  const since = new Date(Date.parse(earliest) - LOOK_BACK_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const rows = must(
    await readAll<PastRow>(() => {
      const query = db.from("fuel_card_transactions").select("id, machine_id, occurred_at, odometer, vehicle_ref, card_ref, flags").eq("farm_id", farmId).gte("occurred_at", since);
      return machineId ? query.eq("machine_id", machineId) : query.not("machine_id", "is", null);
    }),
    "fuel-cards:history",
  );
  return (rows ?? []).map(past);
}

export async function importStatement(formData: FormData) {
  const profile = await requireRole(["owner", "manager"]);
  await requireEntitlement("fuel", "/fuel");
  const farmId = profile.farm_id;
  if (!farmId) redirect(`${HERE}?error=fuel-card-file`);

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_BYTES) redirect(`${HERE}?error=fuel-card-file`);

  const sheet = await chosenSheet(file);
  if (sheet === null) redirect(`${HERE}?error=fuel-card-file`);
  const { fills, skipped, missing } = readFills(parseCsv(sheet));
  if (missing.length > 0) redirect(`${HERE}?error=fuel-card-columns`);
  if (fills.length === 0) redirect(`${HERE}?error=fuel-card-empty`);

  const supabase = await createClient();
  const earliest = fills.map((f) => f.occurredAt).sort()[0];
  const [vehicleRes, history, memoryRes] = await Promise.all([
    readAll<VehicleRow>(() => supabase.from("machines").select(VEHICLE).eq("farm_id", farmId).eq("profile", "full").is("deleted_at", null)),
    fillsBefore(supabase, farmId, earliest),
    // Which vehicle each registration and card was before, however long ago somebody said so.
    readAll<Pick<PastRow, "machine_id" | "occurred_at" | "vehicle_ref" | "card_ref">>(() => supabase.rpc("fuel_card_memory", { p_farm: farmId })),
  ]);
  const vehicles = must(vehicleRes, "fuel-cards:vehicles") ?? [];
  const memory = (must(memoryRes, "fuel-cards:memory") ?? []).map((m) => past({ ...m, odometer: null, flags: [] }));

  const checked = checkFills(fills, vehicles.map(known), history, memory);

  const { data: statement, error: statementError } = await supabase
    .from("fuel_card_statements")
    .insert({ farm_id: farmId, file_name: file.name.slice(0, 200), uploaded_by: profile.id })
    .select("id")
    .single();
  if (statementError || !statement) {
    redirect(`${HERE}?error=${errorCode(statementError, "app/fuel/cards:statement", "fuel-card-file")}`);
  }

  // Bringing the same statement in twice adds nothing: those fills are already here.
  const { data: added, error } = await supabase
    .from("fuel_card_transactions")
    .upsert(
      checked.map((c) => ({
        farm_id: farmId,
        statement_id: statement.id,
        occurred_at: c.occurredAt,
        card_ref: c.cardRef,
        vehicle_ref: c.vehicleRef,
        machine_id: c.machineId,
        driver_ref: c.driverRef,
        merchant: c.merchant,
        litres: c.litres,
        amount_cents: c.amountCents,
        odometer: c.odometer,
        flags: c.flags,
      })),
      { onConflict: "farm_id,occurred_at,card_ref,litres,amount_cents", ignoreDuplicates: true },
    )
    .select("id");
  if (error) redirect(`${HERE}?error=${errorCode(error, "app/fuel/cards:import", "fuel-card-file")}`);

  revalidatePath(HERE);
  // The month that was brought in, not the newest one on record: an older statement is what the person wants to see.
  const month = localDay(checked.at(-1)!.occurredAt).slice(0, 7);
  redirect(`${HERE}?month=${month}&added=${added?.length ?? 0}${skipped > 0 ? `&skipped=${skipped}` : ""}`);
}

type FillRow = {
  id: string; occurred_at: string; card_ref: string; vehicle_ref: string | null; machine_id: string | null;
  litres: number; amount_cents: number; odometer: number | null; flags: string[];
};
const FILL = "id, occurred_at, card_ref, vehicle_ref, machine_id, litres, amount_cents, odometer, flags";

/** The fill in the form and, when it asks for them, every other one the statement calls by the same registration or card. */
async function fillsMeant(db: Db, farmId: string, formData: FormData, waiting: boolean): Promise<FillRow[]> {
  const id = String(formData.get("id") ?? "");
  if (!isUuid(id)) return [];
  const one = must(await db.from("fuel_card_transactions").select(FILL).eq("id", id).eq("farm_id", farmId).maybeSingle(), "fuel-cards:fill") as FillRow | null;
  if (!one) return [];
  const key = fillKey({ vehicleRef: one.vehicle_ref, cardRef: one.card_ref });
  if (!key || formData.get("same") !== "1") return [one];
  const rows = must(
    await readAll<FillRow>(() => {
      const query = db.from("fuel_card_transactions").select(FILL).eq("farm_id", farmId);
      const same = one.machine_id ? query.eq("machine_id", one.machine_id) : query.is("machine_id", null);
      return waiting ? same.is("checked_at", null) : same;
    }),
    "fuel-cards:same",
  );
  return (rows ?? []).filter((r) => fillKey({ vehicleRef: r.vehicle_ref, cardRef: r.card_ref }) === key);
}

/** Somebody looked at a flagged fill, or at every one of a kind. They stay on record, marked as dealt with. */
export async function markFillChecked(formData: FormData) {
  const profile = await requireRole(["owner", "manager"]);
  if (!profile.farm_id) redirect(HERE);
  const supabase = await createClient();
  const ids = (await fillsMeant(supabase, profile.farm_id, formData, true)).map((f) => f.id);
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { error } = await supabase
      .from("fuel_card_transactions")
      .update({ checked_by: profile.id, checked_at: new Date().toISOString() })
      .in("id", ids.slice(i, i + ID_CHUNK))
      .eq("farm_id", profile.farm_id);
    if (error) redirect(back(formData, `error=${errorCode(error, "app/fuel/cards:check")}`));
  }
  revalidatePath(HERE);
  redirect(back(formData, "saved=1"));
}

/**
 * Which vehicle a fill was, for one the statement did not say or got wrong. The database moves its cost, its kilometres
 * and its litres to that vehicle (20261229130000); here it is checked against that vehicle's own fills, as it would have
 * been on the way in. The next statement knows the registration or the card (`rememberedVehicles`).
 */
export async function assignFill(formData: FormData) {
  const profile = await requireRole(["owner", "manager"]);
  await requireEntitlement("fuel", "/fuel");
  const farmId = profile.farm_id;
  if (!farmId) redirect(HERE);
  const machineId = String(formData.get("machine_id") ?? "");
  if (!isUuid(machineId)) redirect(back(formData, "error=fuel-card-vehicle"));

  const supabase = await createClient();
  const vehicle = must(
    await supabase.from("machines").select(VEHICLE).eq("id", machineId).eq("farm_id", farmId).eq("profile", "full").is("deleted_at", null).maybeSingle(),
    "fuel-cards:vehicle",
  ) as VehicleRow | null;
  if (!vehicle) redirect(back(formData, "error=fuel-card-vehicle"));

  const fills = (await fillsMeant(supabase, farmId, formData, false))
    .filter((f) => f.machine_id !== vehicle.id)
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  if (fills.length === 0) redirect(back(formData));

  const flags = flagFills(
    fills.map((f) => ({
      occurredAt: f.occurred_at, cardRef: f.card_ref, vehicleRef: f.vehicle_ref, driverRef: null, merchant: null,
      litres: Number(f.litres), amountCents: Number(f.amount_cents), odometer: f.odometer == null ? null : Number(f.odometer),
    })),
    known(vehicle),
    await fillsBefore(supabase, farmId, fills[0].occurred_at, vehicle.id),
  );
  const alike = new Map<string, { flags: FillFlag[]; ids: string[] }>();
  fills.forEach((fill, i) => {
    const entry = alike.get(flags[i].join()) ?? { flags: flags[i], ids: [] };
    entry.ids.push(fill.id);
    alike.set(flags[i].join(), entry);
  });
  for (const { flags: found, ids } of alike.values()) {
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const { error } = await supabase
        .from("fuel_card_transactions")
        // Something wrong with it on this vehicle has not been looked at yet, whatever was said of it before.
        .update({ machine_id: vehicle.id, flags: found, checked_by: null, checked_at: null })
        .in("id", ids.slice(i, i + ID_CHUNK))
        .eq("farm_id", farmId);
      if (error) redirect(back(formData, `error=${errorCode(error, "app/fuel/cards:assign", "fuel-card-vehicle")}`));
    }
  }
  revalidatePath(HERE);
  revalidatePath(`/machines/${vehicle.id}`);
  redirect(back(formData, `matched=${fills.length}`));
}
