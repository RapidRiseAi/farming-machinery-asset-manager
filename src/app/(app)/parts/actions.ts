"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { homePathFor, requireProfile, requireUsableFarm } from "@/lib/auth";
import { farmPermissionState } from "@/lib/permissions";
import { parseRandsToCents, exVatCents } from "@/lib/money";
import { partRowsFrom, planPartRows } from "@/lib/parts-many";
import { runOnce } from "@/lib/request-claim";
import { backToList } from "@/lib/back-to-list";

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
function failed(where: string, message: string, back?: (result: string) => string): never {
  console.error(`[parts] ${where}`, message);
  redirect(back ? back("?error=save-failed") : "/parts?error=save-failed");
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
  const back = await backToList("/parts");
  const id = String(formData.get("id") ?? "");
  const partNo = s(formData, "part_no");
  if (!id || !partNo) redirect(back("?error=Part+number+is+required"));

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
  if (error) failed("updatePart", error.message, back);
  if (!data) redirect(back("?error=Part+not+found"));
  revalidatePath("/parts");
  redirect(back("?saved=1"));
}

export async function deletePart(formData: FormData) {
  const { profile, farmId, isAdmin } = await requireCatalogueManager();
  const back = await backToList("/parts");
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(back("?error=Missing+id"));
  const supabase = await createClient();
  let query = supabase
    .from("parts_catalogue")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);
  query = isAdmin ? query.is("farm_id", null) : query.eq("farm_id", farmId);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) failed("deletePart", error.message, back);
  if (!data) redirect(back("?error=Part+not+found"));
  revalidatePath("/parts");
  redirect(back("?saved=1"));
}

/**
 * Add one part or several from the Add part form (28 Dec 2026, open request 46: "the option to add another ... fast
 * and easy ... to add more than one"). One row per part, posted side by side (lib/parts-many.ts); the supplier and
 * "prices include VAT" are asked once for them all. A part number already in the catalogue, or twice in the list, is
 * skipped and counted. Once per request: a double tap never adds the list twice.
 */
export async function createPartsMany(formData: FormData) {
  return runOnce(
    formData,
    "parts:add-many",
    async () => {
      const { profile, farmId } = await requireCatalogueManager();
      const rows = partRowsFrom(formData);
      if (!rows.length) return "/parts?view=catalogue&error=parts-bulk-empty";
      const supabase = await createClient();
      let dupQuery = supabase.from("parts_catalogue").select("part_no").is("deleted_at", null);
      dupQuery = farmId ? dupQuery.eq("farm_id", farmId) : dupQuery.is("farm_id", null);
      const { data: existing, error: readError } = await dupQuery;
      if (readError) failed("createPartsMany:read", readError.message);
      const { keep, skipped } = planPartRows(rows, (existing ?? []).map((p) => String(p.part_no)));
      const supplier = s(formData, "supplier");
      const inclVat = String(formData.get("incl_vat") ?? "") === "1";
      const vatBps = Number(formData.get("vat_rate_bps")) || 1500;
      if (keep.length) {
        const { error } = await supabase.from("parts_catalogue").insert(keep.map((row) => {
          const cents = row.cost ? parseRandsToCents(row.cost) : null;
          return {
            farm_id: farmId, part_no: row.part_no, description: row.description, category: row.category, supplier,
            typical_cost_cents: cents == null ? null : inclVat ? exVatCents(cents, vatBps) : cents,
            created_by: profile.id,
          };
        }));
        if (error) failed("createPartsMany", error.message);
      }
      revalidatePath("/parts");
      return `/parts?view=catalogue&saved=bulk&added=${keep.length}&skipped=${skipped}`;
    },
    { whileRunning: "/parts?view=catalogue&error=still-saving" },
  );
}
