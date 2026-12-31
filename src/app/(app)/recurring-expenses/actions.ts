"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole, currentWorkshop, requireWorkshopEntitlement } from "@/lib/auth";
import { todayLocal } from "@/lib/format";
import { CADENCES, type Cadence } from "@/lib/recurring-expenses";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";
import { expenseCategory, expenseMoney } from "@/lib/expense-form";

/**
 * Standing costs (G19).
 *
 * These rows are workshop-scoped and RLS enforces it, so every write here goes through
 * the ordinary RLS client, never the service role, and a partner cannot touch another
 * workshop's schedules even by guessing an id. The `workshop_id` is taken from the
 * session, never from the form.
 *
 * Money is captured exactly the way `/expenses` captures it (`expenseMoney`): the amount on the bill, with its VAT in.
 */

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

function cadence(fd: FormData): Cadence {
  const raw = String(fd.get("cadence") ?? "monthly");
  return (CADENCES as readonly string[]).includes(raw) ? (raw as Cadence) : "monthly";
}

const today = () => todayLocal();

export async function createExpenseSchedule(formData: FormData) {
  return runOnce(
    formData,
    "recurring-expenses:create",
    async () => {
      const profile = await requireRole(["workshop"]);
      const { workshop } = await currentWorkshop(profile);
      if (!workshop) redirect("/contractor?error=no-workshop");
      await requireWorkshopEntitlement("financials", "/recurring-expenses");

      const name = s(formData, "name");
      if (!name) redirect("/recurring-expenses?error=need-name");
      // Free text, and it stays free text: making a partner file a supplier record before
      // they can record that the rent goes off every month is a filing step in front of the
      // one thing this feature exists to stop them forgetting.
      const supplier = s(formData, "supplier_name");
      if (!supplier) redirect("/recurring-expenses?error=need-supplier");

      const money = expenseMoney(formData);
      if (!money) redirect("/recurring-expenses?error=need-amount");

      const supabase = await createClient();
      const { data: created, error } = await supabase
        .from("recurring_expenses")
        .insert({
          workshop_id: workshop.id,
          name,
          supplier_name: supplier,
          supplier_vat_number: s(formData, "supplier_vat_number"),
          reference: s(formData, "reference"),
          description: s(formData, "description"),
          category: expenseCategory(formData),
          ...money,
          // Unticked means "I cannot claim this back", entertainment, a passenger car,
          // club fees (VAT Act s17(2)). On a standing charge this is set once and then
          // applies every month, which is exactly why it is worth asking about here.
          vat_claimable: formData.get("vat_claimable") != null,
          cadence: cadence(formData),
          next_due_date: s(formData, "next_due_date") ?? today(),
          ends_on: s(formData, "ends_on"),
          auto_paid: formData.get("auto_paid") != null,
          created_by: profile.id,
        })
        .select("id")
        .single();

      if (error) redirect(`/recurring-expenses?error=${errorCode(error, "app/recurring-expenses/actions:createExpenseSchedule")}`);

      revalidatePath("/recurring-expenses");
      return `/recurring-expenses/${(created as { id: string }).id}?saved=1`;
    },
    { whileRunning: "/recurring-expenses?error=still-saving" },
  );
}

export async function updateExpenseSchedule(formData: FormData) {
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/recurring-expenses");
  const id = String(formData.get("schedule_id") ?? "");
  if (!id) redirect("/recurring-expenses?error=not-found");

  const money = expenseMoney(formData);
  if (!money) redirect(`/recurring-expenses/${id}?error=need-amount`);

  const supabase = await createClient();
  // No workshop filter on the update: RLS already scopes `recurring_expenses`, so a
  // guessed id from another workshop matches zero rows rather than someone else's books.
  const { error } = await supabase
    .from("recurring_expenses")
    .update({
      name: s(formData, "name") ?? "-",
      supplier_name: s(formData, "supplier_name") ?? "-",
      supplier_vat_number: s(formData, "supplier_vat_number"),
      reference: s(formData, "reference"),
      description: s(formData, "description"),
      category: expenseCategory(formData),
      ...money,
      vat_claimable: formData.get("vat_claimable") != null,
      cadence: cadence(formData),
      next_due_date: s(formData, "next_due_date") ?? today(),
      ends_on: s(formData, "ends_on"),
      auto_paid: formData.get("auto_paid") != null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) redirect(`/recurring-expenses/${id}?error=${errorCode(error, "app/recurring-expenses/actions:updateExpenseSchedule")}`);
  revalidatePath(`/recurring-expenses/${id}`);
  redirect(`/recurring-expenses/${id}?saved=1`);
}

/**
 * Pause or restart a schedule, the one thing a partner does to one most often.
 *
 * Pausing is the honest answer to "we have stopped paying for this": deleting it would
 * lose the record of what was being paid and when it stopped, and editing the end date
 * requires knowing a date. It changes nothing already captured.
 */
export async function toggleExpenseSchedule(formData: FormData) {
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/recurring-expenses");
  const id = String(formData.get("schedule_id") ?? "");
  const active = String(formData.get("active") ?? "") === "1";
  const supabase = await createClient();
  const { error } = await supabase
    .from("recurring_expenses")
    .update({ active, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) redirect(`/recurring-expenses/${id}?error=${errorCode(error, "app/recurring-expenses/actions:toggleExpenseSchedule")}`);
  revalidatePath("/recurring-expenses");
  redirect(`/recurring-expenses/${id}?saved=1`);
}

/**
 * Capture this schedule's expense now, rather than waiting for the night.
 *
 * `run_recurring_expense` checks ownership itself, the generator underneath is SECURITY
 * DEFINER and would otherwise honour any id handed to it. It is also the same code path
 * the cron uses, including the same "already done this period" guard, so pressing it
 * twice cannot book the same month's rent twice. A return of 0 is therefore a normal
 * answer, not a failure, and the screen says which happened.
 */
export async function runExpenseScheduleNow(formData: FormData) {
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/recurring-expenses");
  const id = String(formData.get("schedule_id") ?? "");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("run_recurring_expense", { p_id: id });
  if (error) redirect(`/recurring-expenses/${id}?error=${errorCode(error, "app/recurring-expenses/actions:runExpenseScheduleNow")}`);

  revalidatePath("/recurring-expenses");
  revalidatePath("/expenses");
  revalidatePath("/money");
  revalidatePath("/vat");
  redirect(`/recurring-expenses/${id}?${Number(data) > 0 ? "captured=1" : "nothing=1"}`);
}

/**
 * Soft delete, like everything else in this schema. Expenses ALREADY captured are left
 * exactly where they are, they are real costs that were really incurred, and removing
 * them would restate a VAT period that may already have been filed. Only the future
 * stops.
 */
export async function deleteExpenseSchedule(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/recurring-expenses");
  const id = String(formData.get("schedule_id") ?? "");
  const supabase = await createClient();
  // Checked: "deleted" over a schedule still live kept capturing an expense every period.
  const { error } = await supabase
    .from("recurring_expenses")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id, active: false })
    .eq("id", id);
  if (error) redirect(`/recurring-expenses/${id}?error=${errorCode(error, "recurring-expenses:delete")}`);
  revalidatePath("/recurring-expenses");
  redirect("/recurring-expenses?deleted=1");
}
