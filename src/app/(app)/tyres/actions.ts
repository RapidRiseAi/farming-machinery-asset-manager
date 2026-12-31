"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { reportUnlessRefused } from "@/lib/action-errors";
import { currentFarmId, homePathFor, requireRole } from "@/lib/auth";
import { backToList } from "@/lib/back-to-list";
import { canViewFarmCosts } from "@/lib/cost-visibility";
import { todayLocal } from "@/lib/format";
import { t, type Lang } from "@/lib/i18n";
import { isIsoDate, isUuid } from "@/lib/ids";
import { parseRandsToCents } from "@/lib/money";
import { runOnce } from "@/lib/request-claim";
import { safePath } from "@/lib/safe-path";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { placeKey, samePlace } from "@/lib/tyre-words";
import { typedNumber } from "@/lib/typed-number";
import { IN_STORE, OTHER_PLACE, PLACE_KEYS, TYRE_AXLES, wheelPlaces, type TyreAxle } from "@/lib/tyres";

/**
 * Buying, fitting, checking, moving and scrapping tyres.
 *
 * == One save, one step in the database =======================================
 * A set of four is written down, put on, and what stood there taken off, in `put_tyres`; a rotation is `swap_tyres`.
 * Done as separate calls from here, a save that stopped half way left a tyre in two places or in none.
 *
 * == Money and meters are typed as a person types them ========================
 * Rands, and hours or kilometres with a decimal point or a comma. Converted here once; everything below is cents and
 * numerics.
 *
 * The first four take the field names of the forms before 30 Dec 2026 too: a save kept on a phone is sent with those.
 */

const READING_MAX = 10_000_000;
const TREAD_MAX = 100;
const PRESSURE_MAX = 2000;
/** Four axles of duals and a spare for two rigs: more at once is a typing mistake. */
const MANY = 40;

type Bounce = (code: string) => never;
type Place = { axle: TyreAxle; position: string | null };

/** Who is asking, and the way back to the page the form was on: a tyre's own, a vehicle's, or the list as it was filtered. */
async function begin(formData: FormData) {
  // Fitting a tyre is workshop work; a driver reports a problem with one.
  const profile = await requireRole(["owner", "manager", "mechanic", "rr_admin"]);
  const farmId = await currentFarmId(profile);
  if (!farmId) redirect(`${homePathFor(profile.role)}?denied=1`);
  const from = safePath(String(formData.get("redirect_to") ?? ""), "/tyres");
  const back = await backToList(/^\/(tyres|machines)\/[0-9a-f-]{36}$/i.test(from) ? from : "/tyres");
  function bounce(code: string): never {
    redirect(back(`?error=${encodeURIComponent(code)}`));
  }
  return { profile, farmId, back, bounce: bounce as Bounce, supabase: await createClient() };
}

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim() || null;

/** A day that has been. */
function dayOf(formData: FormData, name: string, bounce: Bounce): string | null {
  const v = text(formData, name);
  if (v == null) return null;
  if (!isIsoDate(v)) bounce("tyre-bad-date");
  if (v > todayLocal()) bounce("fuel-future");
  return v;
}

/** A decimal a person typed: "12,5" and "12.5" are the same number. */
function numberOf(formData: FormData, name: string, max: number, bounce: Bounce): number | null {
  const v = text(formData, name);
  if (v == null) return null;
  const n = typedNumber(v);
  if (n == null || n < 0 || n > max) bounce("tyre-bad-number");
  return n;
}

/** What a tyre is, as its form has it. The price only when the form asked: somebody who may not see costs is not asked. */
function detailsOf(formData: FormData, bounce: Bounce) {
  const rands = text(formData, "purchase_cost_cents");
  const cents = rands == null ? null : parseRandsToCents(rands);
  if (rands != null && (cents == null || cents < 0 || cents > 10_000_000_000)) bounce("tyre-bad-number");
  const tread = numberOf(formData, "new_tread_mm", TREAD_MAX, bounce);
  return {
    brand: text(formData, "brand"),
    pattern: text(formData, "pattern"),
    size: text(formData, "size"),
    serial_no: text(formData, "serial_no"),
    purchase_date: dayOf(formData, "purchase_date", bounce),
    supplier: text(formData, "supplier"),
    // Nothing at all is not what a new tyre has.
    new_tread_mm: tread === 0 ? null : tread,
    notes: text(formData, "notes"),
    ...(formData.has("purchase_cost_cents") ? { purchase_cost_cents: cents } : {}),
  };
}

/** Say why the database refused, and hand the rest to the error report. */
function refuse(error: { code?: string; message: string }, where: string, missing: "tyre-missing" | "tyre-not-fitted", bounce: Bounce): never {
  if (error.code === "P0002") bounce(missing);
  if (error.code === "23514" && /less than it went on/.test(error.message)) bounce("tyre-runs-back");
  if (error.code === "23514" && /tyre_fitments_dates_ck/.test(error.message)) bounce("tyre-off-before-on");
  if (error.code === "23514" && /forty/.test(error.message)) bounce("tyre-too-many");
  reportUnlessRefused(error, where);
  bounce("tyre-save-failed");
}

type Begun = Awaited<ReturnType<typeof begin>>;

/** The vehicle of the form, when it is this business's and still here. */
async function vehicleOf({ supabase, farmId }: Begun, id: string, bounce: Bounce) {
  if (!isUuid(id)) bounce("tyre-need-machine");
  const machine = must(await supabase
    .from("machines").select("id, type").eq("id", id).eq("farm_id", farmId).is("deleted_at", null).maybeSingle(), "tyres:machine") as { id: string; type: string } | null;
  if (!machine) bounce("tyre-need-machine");
  return machine;
}

/** The places somebody tapped or typed, in their own words, each with its axle. */
function placesOf(formData: FormData, kind: string, lang: Lang, several: boolean, bounce: Bounce): Place[] {
  const axle = (text(formData, "axle") ?? "other") as TyreAxle;
  if (!TYRE_AXLES.includes(axle)) bounce("tyre-bad-number");
  const known = wheelPlaces(kind);
  const places: Place[] = [];
  for (const key of formData.getAll("place").map(String)) {
    if (key === OTHER_PLACE) {
      const typed = text(formData, "other_place") ?? "";
      for (const position of several ? typed.split(",") : [typed]) if (position.trim()) places.push({ axle, position: position.trim().slice(0, 40) });
    } else if (PLACE_KEYS.includes(key)) {
      places.push({ axle: known.find((p) => p.key === key)?.axle ?? "other", position: t(`tyrePlace.${key}`, lang) });
    }
  }
  // The form of before: one place, typed.
  if (places.length === 0) places.push({ axle, position: text(formData, "position_label") });
  if (places.some((a, i) => places.some((b, j) => j > i && samePlace(a.position, b.position)))) bounce("tyre-same-place");
  return places;
}

/** The tyres that stand at those places now, when the person said they come off. */
async function comingOff({ supabase }: Begun, formData: FormData, machineId: string, places: Place[], except?: string): Promise<{ off: string[]; scrap: boolean }> {
  const answer = text(formData, "replaced");
  if (answer !== "keep" && answer !== "scrap") return { off: [], scrap: false };
  const there = (must(await supabase
    .from("tyre_fitments").select("tyre_id, position_label").eq("machine_id", machineId).is("removed_on", null).is("deleted_at", null).limit(200), "tyres:standing") ?? []) as
    { tyre_id: string; position_label: string | null }[];
  return {
    off: there.filter((f) => f.tyre_id !== except && places.some((p) => samePlace(p.position, f.position_label))).map((f) => f.tyre_id),
    scrap: answer === "scrap",
  };
}

/** Tyres bought: into the store, or straight onto a vehicle, one for each place. */
export async function addTyre(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { profile, farmId, back, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  await runOnce(formData, "tyres:add", async () => {
    const details = detailsOf(formData, bounce);
    const where = text(formData, "machine_id") ?? IN_STORE;
    let put = {};
    let count = 1;
    if (where === IN_STORE) {
      const many = text(formData, "how_many");
      count = many == null ? 1 : Number(many);
      if (!Number.isInteger(count) || count < 1) bounce("tyre-bad-number");
    } else {
      const machine = await vehicleOf(begun, where, bounce);
      const places = placesOf(formData, machine.type, profile.lang, true, bounce);
      const { off, scrap } = await comingOff(begun, formData, machine.id, places);
      count = places.length;
      put = {
        p_machine: machine.id, p_places: places, p_off: off, p_scrap: scrap,
        p_on: dayOf(formData, "fitted_on", bounce), p_reading: numberOf(formData, "fitted_reading", READING_MAX, bounce),
      };
    }
    if (count > MANY) bounce("tyre-too-many");
    const { error } = await supabase.rpc("put_tyres", { p_farm: farmId, p_tyre: details, p_count: count, ...put });
    if (error) refuse(error, "tyres:add", "tyre-not-fitted", bounce);
    revalidatePath("/tyres");
    // A search or a filter left on could hide what was just added: on the list it goes to all of them.
    return where === IN_STORE || !text(formData, "redirect_to")?.startsWith("/machines/") ? "/tyres?saved=added" : back("?saved=added");
  }, { whileRunning: back("?error=still-saving") });
}

/** One tyre onto a vehicle, or to another place on it. */
export async function fitTyre(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { profile, farmId, back, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  await runOnce(formData, "tyres:fit", async () => {
    const tyre = text(formData, "tyre_id");
    if (!isUuid(tyre)) bounce("tyre-missing");
    const machine = await vehicleOf(begun, text(formData, "machine_id") ?? "", bounce);
    const places = placesOf(formData, machine.type, profile.lang, false, bounce).slice(0, 1);
    const { off, scrap } = await comingOff(begun, formData, machine.id, places, tyre!);
    const { error } = await supabase.rpc("put_tyres", {
      p_farm: farmId, p_tyre: { id: tyre }, p_machine: machine.id, p_places: places, p_off: off, p_scrap: scrap,
      p_on: dayOf(formData, "fitted_on", bounce), p_reading: numberOf(formData, "fitted_reading", READING_MAX, bounce),
    });
    if (error) refuse(error, "tyres:fit", "tyre-missing", bounce);
    revalidatePath("/tyres");
    return back("?saved=fitted");
  }, { whileRunning: back("?error=still-saving") });
}

/** Several tyres of one vehicle that change places. */
export async function swapTyres(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { farmId, back, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  await runOnce(formData, "tyres:swap", async () => {
    const machine = await vehicleOf(begun, text(formData, "machine_id") ?? "", bounce);
    const standing = (must(await supabase
      .from("tyre_fitments").select("tyre_id, position_label, axle").eq("farm_id", farmId).eq("machine_id", machine.id)
      .is("removed_on", null).is("deleted_at", null).limit(200), "tyres:swap:read") ?? []) as { tyre_id: string; position_label: string | null; axle: TyreAxle }[];
    const known = wheelPlaces(machine.type);
    const after = standing.map((f) => ({ ...f, to: text(formData, `to_${f.tyre_id}`) ?? f.position_label }));
    if (after.some((a, i) => after.some((b, j) => j > i && samePlace(a.to, b.to)))) bounce("tyre-same-place");
    const moves = after.filter((f) => f.to && !samePlace(f.to, f.position_label)).map((f) => ({
      id: f.tyre_id, position: f.to,
      // The axle goes with the place: by its word, else as the tyre that stood there had it.
      axle: known.find((p) => p.key === placeKey(f.to))?.axle ?? standing.find((s) => samePlace(s.position_label, f.to))?.axle ?? f.axle,
    }));
    if (moves.length === 0) return back("");
    const { error } = await supabase.rpc("swap_tyres", {
      p_machine: machine.id, p_moves: moves, p_on: dayOf(formData, "fitted_on", bounce), p_reading: numberOf(formData, "fitted_reading", READING_MAX, bounce),
    });
    if (error) refuse(error, "tyres:swap", "tyre-not-fitted", bounce);
    revalidatePath("/tyres");
    return back("?saved=moved");
  }, { whileRunning: back("?error=still-saving") });
}

export async function removeTyre(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { back, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  const tyre = text(formData, "tyre_id");
  if (!isUuid(tyre)) bounce("tyre-missing");
  const { error } = await supabase.rpc("remove_tyre", {
    p_tyre: tyre, p_reason: text(formData, "removal_reason"), p_on: dayOf(formData, "removed_on", bounce),
    p_reading: numberOf(formData, "removed_reading", READING_MAX, bounce), p_scrap: formData.get("scrap") === "on",
  });
  if (error) refuse(error, "tyres:remove", "tyre-not-fitted", bounce);
  revalidatePath("/tyres");
  redirect(back("?saved=removed"));
}

/** What was measured: one tyre, or every tyre of a vehicle in one go. */
export async function recordTyreCheck(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { profile, farmId, back, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  await runOnce(formData, "tyres:check", async () => {
    const ids = [...new Set([...formData.keys()].map((k) => /^(?:tread|kpa)_([0-9a-f-]{36})$/i.exec(k)?.[1]).filter((id): id is string => !!id))];
    const measured = ids.map((id) => ({
      tyre_id: id, tread_mm: numberOf(formData, `tread_${id}`, TREAD_MAX, bounce), pressure_kpa: numberOf(formData, `kpa_${id}`, PRESSURE_MAX, bounce),
    }));
    // The form of before: one tyre, without its id in the names.
    const one = text(formData, "tyre_id");
    if (isUuid(one)) {
      measured.push({ tyre_id: one!, tread_mm: numberOf(formData, "tread_mm", TREAD_MAX, bounce), pressure_kpa: numberOf(formData, "pressure_kpa", PRESSURE_MAX, bounce) });
    }
    const rows = measured.filter((m) => m.tread_mm != null || m.pressure_kpa != null);
    if (rows.length === 0) bounce("tyre-nothing-measured");
    const checked = { checked_on: dayOf(formData, "checked_on", bounce) ?? todayLocal(), reading: numberOf(formData, "reading", READING_MAX, bounce), notes: text(formData, "notes") };
    const { error } = await supabase.from("tyre_checks").insert(rows.map((r) => ({ farm_id: farmId, checked_by: profile.id, ...checked, ...r })));
    if (error) refuse(error, "tyres:check", "tyre-missing", bounce);
    revalidatePath("/tyres");
    return back("?saved=checked");
  }, { whileRunning: back("?error=still-saving") });
}

/** What a tyre is, written down wrong or not at all. */
export async function updateTyre(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { farmId, back, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  const id = await ownTyre(begun, formData, bounce);
  const { purchase_cost_cents: cost, ...details } = detailsOf(formData, bounce);
  const { error } = await supabase.from("tyres")
    .update({ ...details, ...(cost !== undefined && await canViewFarmCosts(supabase, farmId) ? { purchase_cost_cents: cost } : {}) })
    .eq("id", id).eq("farm_id", farmId);
  if (error) refuse(error, "tyres:edit", "tyre-missing", bounce);
  revalidatePath("/tyres");
  redirect(back("?saved=edited"));
}

/** The tyre of the form, when it is this business's and still here. */
async function ownTyre({ supabase, farmId }: Begun, formData: FormData, bounce: Bounce): Promise<string> {
  const id = text(formData, "tyre_id");
  if (!isUuid(id)) bounce("tyre-missing");
  const row = must(await supabase.from("tyres").select("id").eq("id", id!).eq("farm_id", farmId).is("deleted_at", null).maybeSingle(), "tyres:tyre");
  if (!row) bounce("tyre-missing");
  return id!;
}

/** A tyre written down wrong. One that is worn out is taken off and scrapped: what it cost still counts then. */
export async function deleteTyre(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { profile, farmId, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  const id = await ownTyre(begun, formData, bounce);
  // Not asked back: the row is hidden once deleted (CLAUDE.md, soft deletes).
  const { error } = await supabase.from("tyres").update({ deleted_at: new Date().toISOString(), deleted_by: profile.id }).eq("id", id).eq("farm_id", farmId);
  if (error) refuse(error, "tyres:delete", "tyre-missing", bounce);
  revalidatePath("/tyres");
  redirect("/tyres?saved=gone");
}

/** One measurement taken back. The one before it counts again. */
export async function removeTyreCheck(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { profile, farmId, back, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  const id = text(formData, "check_id");
  if (!isUuid(id)) bounce("tyre-missing");
  const { error } = await supabase.from("tyre_checks").update({ deleted_at: new Date().toISOString(), deleted_by: profile.id }).eq("id", id!).eq("farm_id", farmId);
  if (error) refuse(error, "tyres:check:remove", "tyre-missing", bounce);
  revalidatePath("/tyres");
  redirect(back("?saved=check-gone"));
}

/** Where a tyre was, from when and at what reading: one figure typed wrong made everything it ran after that wrong. */
export async function correctTyrePlace(formData: FormData): Promise<void> {
  const begun = await begin(formData);
  const { farmId, back, supabase } = begun;
  const bounce: Bounce = begun.bounce;
  const id = text(formData, "fitment_id");
  if (!isUuid(id)) bounce("tyre-missing");
  const was = must(await supabase
    .from("tyre_fitments").select("id, axle, position_label, removed_on, machines(type)").eq("id", id!).eq("farm_id", farmId).is("deleted_at", null).maybeSingle(),
  "tyres:fitment") as { id: string; axle: TyreAxle; position_label: string | null; removed_on: string | null; machines: { type: string } | null } | null;
  if (!was) bounce("tyre-missing");
  const position = text(formData, "position_label");
  const on = dayOf(formData, "fitted_on", bounce);
  const off = dayOf(formData, "removed_on", bounce);
  if (!on || (was.removed_on && !off)) bounce("tyre-bad-date");
  const { error } = await supabase.from("tyre_fitments").update({
    position_label: position, fitted_on: on, fitted_reading: numberOf(formData, "fitted_reading", READING_MAX, bounce),
    // Another place may be on another axle; the spare does not run.
    axle: samePlace(position, was.position_label) ? was.axle : wheelPlaces(was.machines?.type).find((p) => p.key === placeKey(position))?.axle ?? was.axle,
    ...(was.removed_on ? { removed_on: off, removed_reading: numberOf(formData, "removed_reading", READING_MAX, bounce) } : {}),
  }).eq("id", was.id).eq("farm_id", farmId);
  if (error) refuse(error, "tyres:correct", "tyre-missing", bounce);
  revalidatePath("/tyres");
  redirect(back("?saved=edited"));
}
