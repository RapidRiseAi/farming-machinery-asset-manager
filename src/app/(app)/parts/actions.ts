"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { homePathFor, requireProfile, requireUsableFarm } from "@/lib/auth";
import { farmPermissionState } from "@/lib/permissions";
import { parseRandsToCents, exVatCents } from "@/lib/money";
import { parsePartLine } from "@/lib/parts-paste";

// Who may maintain the parts catalogue (Scope §6): farm crew for their own farm's
// rows, RR admin for the GLOBAL library. Operators/workshop are read-only.
async function requireCatalogueManager() {
  const profile = await requireProfile();
  if (profile.role === "rr_admin") return { profile, farmId: null, isAdmin: true } as const;
  const state = await farmPermissionState(profile);
  if (!state.farmId || !state.role || !["owner", "manager", "mechanic"].includes(state.role)) {
    redirect(`${homePathFor(profile.role)}?denied=1`);
  }
  await requireUsableFarm(state.farmId, profile);
  return { profile, farmId: state.farmId, isAdmin: false } as const;
}

/** Log the raw database message for us, and send the person a translated slug. */
function failed(where: string, message: string): never {
  console.error(`[parts] ${where}`, message);
  redirect("/parts?error=save-failed");
}

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

/** Resolve the cost input to ex-VAT cents (Scope §6). Catalogue costs are captured
 *  ex-VAT by default; tick incl_vat to convert a VAT-inclusive figure down. */
function costToExVat(fd: FormData): number | null {
  const cents = parseRandsToCents(String(fd.get("typical_cost") ?? ""));
  if (cents == null) return null;
  if (String(fd.get("incl_vat") ?? "") === "1") {
    const bps = Number(fd.get("vat_rate_bps")) || 1500;
    return exVatCents(cents, bps);
  }
  return cents;
}

export async function createPart(formData: FormData) {
  const { profile, farmId } = await requireCatalogueManager();
  const partNo = s(formData, "part_no");
  if (!partNo) redirect("/parts?error=Part+number+is+required");

  // RR admin (no farm) maintains the GLOBAL catalogue (farm_id null); everyone else
  // creates rows scoped to their own farm.
  const supabase = await createClient();
  const { error } = await supabase.from("parts_catalogue").insert({
    farm_id: farmId,
    part_no: partNo,
    description: s(formData, "description"),
    supplier: s(formData, "supplier"),
    category: s(formData, "category"),
    typical_cost_cents: costToExVat(formData),
    created_by: profile.id,
  });
  if (error) failed("createPart", error.message);
  revalidatePath("/parts");
  redirect("/parts?saved=1");
}

export async function updatePart(formData: FormData) {
  const { farmId, isAdmin } = await requireCatalogueManager();
  const id = String(formData.get("id") ?? "");
  const partNo = s(formData, "part_no");
  if (!id || !partNo) redirect("/parts?error=Part+number+is+required");

  const supabase = await createClient();
  // RLS restricts this to own-farm rows (or global rows for RR admin); a blocked row
  // simply updates nothing.
  let query = supabase
    .from("parts_catalogue")
    .update({
      part_no: partNo,
      description: s(formData, "description"),
      supplier: s(formData, "supplier"),
      category: s(formData, "category"),
      typical_cost_cents: costToExVat(formData),
    })
    .eq("id", id);
  query = isAdmin ? query.is("farm_id", null) : query.eq("farm_id", farmId);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) failed("updatePart", error.message);
  if (!data) redirect("/parts?error=Part+not+found");
  revalidatePath("/parts");
  redirect("/parts?saved=1");
}

export async function deletePart(formData: FormData) {
  const { profile, farmId, isAdmin } = await requireCatalogueManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/parts?error=Missing+id");
  const supabase = await createClient();
  let query = supabase
    .from("parts_catalogue")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);
  query = isAdmin ? query.is("farm_id", null) : query.eq("farm_id", farmId);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) failed("deletePart", error.message);
  if (!data) redirect("/parts?error=Part+not+found");
  revalidatePath("/parts");
  redirect("/parts?saved=1");
}

/** What the quick add dialog shows after a save (12 Dec 2026). */
export type QuickAddState = { ok: boolean; error: string | null; saved: string | null; count: number };

/**
 * Add one part and stay in the dialog (founder, 12 December 2026: adding parts must be fast and
 * accurate). Returns instead of redirecting, so "Save and add another" clears the form and keeps the
 * person in it. A part number already in this business's catalogue is refused, case and spaces
 * ignored: two rows for one filter is how a store count goes wrong.
 */
export async function createPartQuick(prev: QuickAddState, formData: FormData): Promise<QuickAddState> {
  const { profile, farmId } = await requireCatalogueManager();
  const partNo = s(formData, "part_no");
  if (!partNo) return { ...prev, ok: false, error: "part-no-required", saved: null };
  const supabase = await createClient();
  let dupQuery = supabase.from("parts_catalogue").select("id, part_no").is("deleted_at", null);
  dupQuery = farmId ? dupQuery.eq("farm_id", farmId) : dupQuery.is("farm_id", null);
  const { data: existing, error: readError } = await dupQuery;
  if (readError) return { ...prev, ok: false, error: "save-failed", saved: null };
  const key = (v: string) => v.replace(/\s+/g, "").toLowerCase();
  if ((existing ?? []).some((p) => key(String(p.part_no)) === key(partNo))) {
    return { ...prev, ok: false, error: "part-duplicate", saved: null };
  }
  const { error } = await supabase.from("parts_catalogue").insert({
    farm_id: farmId,
    part_no: partNo,
    description: s(formData, "description"),
    supplier: s(formData, "supplier"),
    category: s(formData, "category"),
    typical_cost_cents: costToExVat(formData),
    created_by: profile.id,
  });
  if (error) {
    console.error("[parts] createPartQuick", error.message);
    return { ...prev, ok: false, error: "save-failed", saved: null };
  }
  revalidatePath("/parts");
  return { ok: true, error: null, saved: partNo, count: prev.count + 1 };
}

/**
 * Add many parts at once from lines pasted out of a supplier's list or a spreadsheet (12 Dec 2026).
 * A line whose part number is already in the catalogue, or twice in the paste, is skipped and
 * counted, never added twice. Costs are ex VAT unless "incl_vat" is ticked.
 */
export async function createPartsBulk(formData: FormData) {
  const { profile, farmId } = await requireCatalogueManager();
  const text = String(formData.get("lines") ?? "");
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 500);
  if (!lines.length) redirect("/parts?view=catalogue&error=parts-bulk-empty");
  const supabase = await createClient();
  let dupQuery = supabase.from("parts_catalogue").select("part_no").is("deleted_at", null);
  dupQuery = farmId ? dupQuery.eq("farm_id", farmId) : dupQuery.is("farm_id", null);
  const { data: existing, error: readError } = await dupQuery;
  if (readError) failed("createPartsBulk:read", readError.message);
  const key = (v: string) => v.replace(/\s+/g, "").toLowerCase();
  const seen = new Set((existing ?? []).map((p) => key(String(p.part_no))));
  const inclVat = String(formData.get("incl_vat") ?? "") === "1";
  const vatBps = Number(formData.get("vat_rate_bps")) || 1500;
  let skipped = 0;
  const rows = lines.flatMap((line) => {
    const p = parsePartLine(line);
    if (!p || seen.has(key(p.part_no))) { skipped++; return []; }
    seen.add(key(p.part_no));
    const cents = p.cost ? parseRandsToCents(p.cost) : null;
    return [{
      farm_id: farmId, part_no: p.part_no, description: p.description, category: p.category, supplier: p.supplier,
      typical_cost_cents: cents == null ? null : inclVat ? exVatCents(cents, vatBps) : cents,
      created_by: profile.id,
    }];
  });
  if (rows.length) {
    const { error } = await supabase.from("parts_catalogue").insert(rows);
    if (error) failed("createPartsBulk", error.message);
  }
  revalidatePath("/parts");
  redirect(`/parts?view=catalogue&saved=bulk&added=${rows.length}&skipped=${skipped}`);
}
