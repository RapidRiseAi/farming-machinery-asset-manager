"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { effectiveFarmRole, farmAllows, requireRole, requireUsableFarm, type Profile } from "@/lib/auth";
import { withTab } from "@/components/ui/tabs-url";
import { parseRandsToCents } from "@/lib/money";
import { COST_TYPES } from "@/lib/cost";
import { BUDGET_PERIODS, computePeriodBounds, type BudgetPeriodType } from "@/lib/budgets";
import { errorCode } from "@/lib/action-errors";
import { todayLocal } from "@/lib/format";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function strOrNull(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}
function periodType(fd: FormData): BudgetPeriodType {
  const v = String(fd.get("period_type") ?? "month");
  return (BUDGET_PERIODS as readonly string[]).includes(v) ? (v as BudgetPeriodType) : "month";
}
function category(fd: FormData): string | null {
  const v = String(fd.get("category") ?? "").trim();
  return v !== "" && (COST_TYPES as readonly string[]).includes(v) ? v : null;
}
/** The anchor date that selects the period; defaults to today when blank/invalid. */
function anchor(fd: FormData): string {
  const v = String(fd.get("anchor") ?? "").trim();
  return YMD.test(v) ? v : todayLocal();
}

/**
 * Budgets are Professional analytics (`tco`, 20261104220000). Every budget action is
 * decided on the BUDGET's farm: its plan, the person's role there, and that farm's stop
 * gate. `requireRole` answers for the selected farm, which for a multi-site manager is
 * not necessarily the machine's.
 */
async function budgetGate(farmId: string | null, machineId: string): Promise<Profile> {
  const profile = await requireRole(["owner", "manager"]);
  if (!farmId) redirect(withTab(`/machines/${machineId}?error=Missing+machine`, "costs"));
  const role = profile.role === "rr_admin" ? "rr_admin" : await effectiveFarmRole(farmId, profile);
  if (role !== "owner" && role !== "manager" && role !== "rr_admin") {
    redirect(withTab(`/machines/${machineId}?error=forbidden`, "costs"));
  }
  await requireUsableFarm(farmId, profile);
  if (!(await farmAllows(farmId, "tco", profile))) {
    redirect(withTab(`/machines/${machineId}?error=upgrade-required`, "costs"));
  }
  return profile;
}

/** The farm a budget belongs to, read as the person (RLS), or null. */
async function budgetFarm(id: string): Promise<string | null> {
  if (!id) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("budgets").select("farm_id").eq("id", id).maybeSingle();
  return (data as { farm_id: string } | null)?.farm_id ?? null;
}

/** Set a budget target (ex-VAT) for a machine + optional category + period (FR-10.4). */
export async function addBudget(formData: FormData) {
  const machineId = String(formData.get("machine_id") ?? "");
  const farmId = String(formData.get("farm_id") ?? "");
  await budgetGate(farmId || null, machineId);
  const amount = parseRandsToCents(strOrNull(formData, "amount"));
  if (!machineId || !farmId) redirect(withTab(`/machines/${machineId}?error=Missing+machine`, "costs"));
  if (amount == null || amount <= 0) redirect(withTab(`/machines/${machineId}?error=Budget+amount+is+required`, "costs"));

  const pt = periodType(formData);
  const { start, end } = computePeriodBounds(pt, anchor(formData));
  const supabase = await createClient();
  const { error } = await supabase.from("budgets").insert({
    farm_id: farmId,
    machine_id: machineId,
    category: category(formData),
    period_type: pt,
    period_start: start,
    period_end: end,
    amount_cents: amount,
    note: strOrNull(formData, "note"),
  });
  if (error) redirect(withTab(`/machines/${machineId}?error=${errorCode(error, "app/machines/[id]/budget-actions:addBudget")}`, "costs"));
  revalidatePath(`/machines/${machineId}`);
  redirect(withTab(`/machines/${machineId}?saved=budget`, "costs"));
}

/** Edit a budget's amount / category / period. */
export async function updateBudget(formData: FormData) {
  const machineId = String(formData.get("machine_id") ?? "");
  const id = String(formData.get("id") ?? "");
  await budgetGate(await budgetFarm(id), machineId);
  const amount = parseRandsToCents(strOrNull(formData, "amount"));
  if (!id) redirect(withTab(`/machines/${machineId}?error=Missing+id`, "costs"));
  if (amount == null || amount <= 0) redirect(withTab(`/machines/${machineId}?error=Budget+amount+is+required`, "costs"));

  const pt = periodType(formData);
  const { start, end } = computePeriodBounds(pt, anchor(formData));
  const supabase = await createClient();
  const { error } = await supabase
    .from("budgets")
    .update({
      category: category(formData),
      period_type: pt,
      period_start: start,
      period_end: end,
      amount_cents: amount,
      note: strOrNull(formData, "note"),
    })
    .eq("id", id);
  if (error) redirect(withTab(`/machines/${machineId}?error=${errorCode(error, "app/machines/[id]/budget-actions:updateBudget")}`, "costs"));
  revalidatePath(`/machines/${machineId}`);
  redirect(withTab(`/machines/${machineId}?saved=budget`, "costs"));
}

/** Soft-delete a budget. */
export async function deleteBudget(formData: FormData) {
  const machineId = String(formData.get("machine_id") ?? "");
  const id = String(formData.get("id") ?? "");
  const profile = await budgetGate(await budgetFarm(id), machineId);
  if (!id) redirect(withTab(`/machines/${machineId}?error=Missing+id`, "costs"));
  const supabase = await createClient();
  const { error } = await supabase
    .from("budgets")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);
  if (error) redirect(withTab(`/machines/${machineId}?error=${errorCode(error, "app/machines/[id]/budget-actions:deleteBudget")}`, "costs"));
  revalidatePath(`/machines/${machineId}`);
  redirect(withTab(`/machines/${machineId}?saved=budget`, "costs"));
}
