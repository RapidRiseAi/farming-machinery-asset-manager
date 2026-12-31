"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { currentFarmId, farmAllows, requireProfile, requireUsableFarm } from "@/lib/auth";
import { typedNumber } from "@/lib/typed-number";
import { parseRandsToCents } from "@/lib/money";
import { backToList } from "@/lib/back-to-list";
import { readBookValues } from "@/lib/depreciation";
import { isUuid } from "@/lib/ids";

/**
 * Set one machine's book-value policy.
 *
 * == Why this writes through an RPC and not through the table =================
 * The columns it sets live on `machines` beside `purchase_price_cents`, which
 * 20260903074350 withheld from `authenticated` at the COLUMN level. Granting UPDATE here
 * would hand every signed-in user a write on that row. `public.set_machine_depreciation`
 * is SECURITY DEFINER and checks the farm AND the role itself, `has_farm_access` alone
 * would let a linked workshop set a customer's policy, so this action carries no
 * authority of its own beyond being signed in.
 *
 * == Blank means blank ========================================================
 * Switching to a different method clears the other method's input rather than leaving a
 * rate on the row that no longer applies. The RPC does that, deliberately, so it is true
 * however the policy is set and not only when it is set from this screen.
 */

const METHODS = ["none", "straight_line", "reducing_balance"] as const;

function bounce(code: string): never {
  redirect(`/reports/assets?error=${encodeURIComponent(code)}`);
}

/** What the form asks for, refused here with the reason; the database checks the person and the vehicle. */
function readPolicy(formData: FormData) {
  const method = String(formData.get("method") ?? "").trim();
  if (!(METHODS as readonly string[]).includes(method)) bounce("depreciation-bad-method");

  // Percent on screen, basis points in the database, the farm says "20%", the engine
  // stores 2000, and neither has to know about the other.
  let rateBps: number | null = null;
  if (method === "reducing_balance") {
    const n = typedNumber(formData.get("rate"));
    if (n == null || n <= 0 || n > 100) bounce("depreciation-bad-rate");
    rateBps = Math.round(n * 100);
    if (rateBps < 1) bounce("depreciation-bad-rate");
  }

  let lifeMonths: number | null = null;
  if (method === "straight_line") {
    // Asked for in YEARS, because that is how a policy is written down and said out loud.
    const n = typedNumber(formData.get("years"));
    if (n == null || n <= 0 || n > 100) bounce("depreciation-bad-life");
    lifeMonths = Math.round(n * 12);
    if (lifeMonths < 1) bounce("depreciation-bad-life");
  }

  let residualCents: number | null = null;
  const residualRaw = String(formData.get("residual") ?? "").trim();
  if (residualRaw !== "" && method !== "none") {
    residualCents = parseRandsToCents(residualRaw);
    if (residualCents == null || residualCents < 0) bounce("depreciation-bad-residual");
  }

  let start: string | null = null;
  const startRaw = String(formData.get("start") ?? "").trim();
  if (startRaw !== "" && method !== "none") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startRaw)) bounce("depreciation-bad-date");
    start = startRaw;
  }
  return { p_method: method, p_rate_bps: rateBps, p_life_months: lifeMonths, p_residual_cents: residualCents, p_start: start };
}

export async function setDepreciationPolicy(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  await requireUsableFarm(await currentFarmId(profile), profile);

  const machineId = String(formData.get("machine_id") ?? "").trim();
  if (!isUuid(machineId)) bounce("depreciation-missing");
  const policy = readPolicy(formData);

  const supabase = await createClient();
  // The stop gate on the machine's own farm as well as the farm in use (review round 5,
  // finding gate-2): any machine the person can see was accepted here. Read through their
  // own client, so RLS decides; a machine they cannot see is the RPC's to refuse.
  const { data: machine, error: machineError } = await supabase
    .from("machines")
    .select("farm_id")
    .eq("id", machineId)
    .maybeSingle();
  if (machineError) bounce("depreciation-save-failed");
  const machineFarm = (machine as { farm_id: string } | null)?.farm_id;
  if (machineFarm) await requireUsableFarm(machineFarm, profile);
  // Depreciation policy feeds the book value register, Professional analytics
  // (20261104220000), on the machine's own farm.
  if (machineFarm && !(await farmAllows(machineFarm, "tco", profile))) bounce("upgrade-required");

  const { error } = await supabase.rpc("set_machine_depreciation", { p_machine: machineId, ...policy });
  if (error) {
    // The RPC raises 42501 for "not your farm, or not your role". Told apart from a save
    // failure because the two need different sentences: one is "ask the owner", the other
    // is "try again".
    bounce(error.code === "42501" ? "forbidden" : "depreciation-save-failed");
  }

  revalidatePath("/reports/assets");
  redirect((await backToList("/reports/assets", { without: ["edit"] }))("?saved=1"));
}

/**
 * One answer for every vehicle that has a price and nothing set (31 Dec 2026, open request 48): the register said "five are
 * still carried at what they cost" and left the owner to open five pop-ups. Each is written on its own, so when one is
 * refused the rest are in, and pressing again does only what is left.
 */
export async function setDepreciationForAll(formData: FormData): Promise<void> {
  const profile = await requireProfile();
  const farmId = await currentFarmId(profile);
  await requireUsableFarm(farmId, profile);
  if (!(await farmAllows(farmId, "tco", profile))) bounce("upgrade-required");

  const policy = readPolicy(formData);
  if (policy.p_method === "none") bounce("depreciation-bad-method");

  const supabase = await createClient();
  const left = (await readBookValues(supabase, farmId)).filter((r) => r.method === "none" && (r.purchase_price_cents ?? 0) > 0);
  let refused: string | null = null;
  for (let i = 0; i < left.length; i += 8) {
    const answers = await Promise.all(
      left.slice(i, i + 8).map((r) => supabase.rpc("set_machine_depreciation", { p_machine: r.machine_id, ...policy })),
    );
    for (const { error } of answers) if (error) refused = error.code === "42501" ? "forbidden" : "depreciation-save-failed";
    if (refused) break;
  }

  revalidatePath("/reports/assets");
  if (refused) bounce(refused);
  redirect((await backToList("/reports/assets", { without: ["edit"] }))("?saved=1"));
}
