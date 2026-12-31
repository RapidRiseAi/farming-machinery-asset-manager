"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole, currentWorkshop, requireWorkshopEntitlement } from "@/lib/auth";
import { todayLocal } from "@/lib/format";
import { isDuplicatePurchase } from "@/lib/expenses";
import { uploadReceipt, keepPostedReceipt } from "@/lib/receipt-media";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";
import { commitUpload, verifiedIntentFor } from "@/lib/upload/server";
import { expenseCategory, expenseMoney } from "@/lib/expense-form";
import { chosenSupplier } from "@/lib/supplier-choice";
import { isUuid } from "@/lib/ids";
import { backToList } from "@/lib/back-to-list";

/**
 * What the partner bought (G6).
 *
 * These rows are workshop-scoped and RLS enforces it, so every write here goes through
 * the ordinary RLS client and a partner cannot touch another workshop's books even by
 * guessing an id. The `workshop_id` is taken from the session, never from the form.
 *
 * The one judgement in here is how money is captured: the number on the paper, with its VAT in it, is what the form asks
 * for, and `expenseMoney` splits it. The VAT their own paper says wins over the rate, and the total stays what was paid.
 */

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

export async function createExpense(formData: FormData) {
  const back = await backToList("/expenses");
  return runOnce(
    formData,
    "expenses:create",
    async () => {
      const profile = await requireRole(["workshop"]);
      const { workshop } = await currentWorkshop(profile);
      if (!workshop) redirect("/contractor?error=no-workshop");
      await requireWorkshopEntitlement("financials", "/expenses");

      const money = expenseMoney(formData);
      if (!money) redirect(back("?error=purchase-money"));

      const supabase = await createClient();
      const { supplier, error: supplierError } = await chosenSupplier(supabase, formData);
      if (supplierError) redirect(back(`?error=${errorCode(supplierError, "expenses:supplier")}`));
      if (!supplier) redirect(back("?error=need-supplier"));

      const { data: created, error } = await supabase
        .from("partner_expenses")
        .insert({
          workshop_id: workshop.id,
          // Both are written even when one was derived from the other: the id is what the
          // payables ageing groups by, and the name is what every screen and PDF prints. The
          // 0481 trigger fills the id in for typed text when a record of that name exists.
          supplier_name: supplier.name,
          supplier_id: supplier.id,
          supplier_vat_number: s(formData, "supplier_vat_number"),
          reference: s(formData, "reference"),
          category: expenseCategory(formData),
          description: s(formData, "description"),
          expense_date: s(formData, "expense_date") ?? todayLocal(),
          paid_on: s(formData, "paid_on"),
          ...money,
          // Unticked means "I cannot claim this back", entertainment, a passenger car,
          // club fees (VAT Act s17(2)).
          vat_claimable: formData.get("vat_claimable") != null,
          created_by: profile.id,
        })
        .select("id")
        .single();

      if (error) redirect(back(`?error=${isDuplicatePurchase(error) ? "purchase-twice" : errorCode(error, "app/expenses/actions:createExpense")}`));

      // The purchase stands whether or not its photo stuck: the row asks for one until it is there.
      const receipt = await keepPostedReceipt(supabase, formData.get("receipt"), {
        expenseId: (created as { id: string }).id, workshopId: workshop.id, userId: profile.id,
      });
      revalidatePath("/expenses");
      revalidatePath("/vat");
      // The whole list: a filter left on could hide the one that was just written down.
      return `/expenses?saved=1${receipt ? `&error=${receipt}` : ""}`;
    },
    { whileRunning: back("?error=still-saving") },
  );
}

/**
 * A purchase that was written down wrong, put right: who, how much, when, what for. Its photo has saves of its own.
 *
 * One matched to a bank line keeps its amount and the day it was paid, because the statement says what left the account
 * and when; how much of it is VAT can still be put right. (Bank and bill may already differ, by a bill typed without its
 * VAT: then the bank's amount is accepted too, and is the one that is right.)
 */
export async function updateExpense(formData: FormData) {
  const back = await backToList("/expenses");
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/expenses");
  const id = String(formData.get("expense_id") ?? "");
  if (!isUuid(id)) redirect(back("?error=not-found"));
  const money = expenseMoney(formData);
  if (!money) redirect(back("?error=purchase-money"));

  const supabase = await createClient();
  const { data, error: readError } = await supabase
    .from("partner_expenses")
    .select("amount_cents, vat_cents, bank_line_id")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (readError) redirect(back(`?error=${errorCode(readError, "expenses:update:read")}`));
  if (!data) redirect(back("?error=not-found"));
  const before = data as { amount_cents: number; vat_cents: number; bank_line_id: string | null };
  if (before.bank_line_id) {
    const { data: line, error: lineError } = await supabase.from("bank_lines").select("amount_cents").eq("id", before.bank_line_id).maybeSingle();
    if (lineError) redirect(back(`?error=${errorCode(lineError, "expenses:update:bank-line")}`));
    const paid = Math.abs((line as { amount_cents: number } | null)?.amount_cents ?? 0);
    const total = money.amount_cents + money.vat_cents;
    if (total !== before.amount_cents + before.vat_cents && total !== paid) redirect(back("?error=purchase-bank-total"));
  }

  const { supplier, error: supplierError } = await chosenSupplier(supabase, formData);
  if (supplierError) redirect(back(`?error=${errorCode(supplierError, "expenses:supplier")}`));
  if (!supplier) redirect(back("?error=need-supplier"));

  const { error } = await supabase
    .from("partner_expenses")
    .update({
      supplier_name: supplier.name,
      supplier_id: supplier.id,
      supplier_vat_number: s(formData, "supplier_vat_number"),
      reference: s(formData, "reference"),
      category: expenseCategory(formData),
      description: s(formData, "description"),
      expense_date: s(formData, "expense_date") ?? todayLocal(),
      ...(before.bank_line_id ? {} : { paid_on: s(formData, "paid_on") }),
      ...money,
      vat_claimable: formData.get("vat_claimable") != null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) redirect(back(`?error=${isDuplicatePurchase(error) ? "purchase-twice" : errorCode(error, "expenses:update")}`));

  revalidatePath("/expenses");
  revalidatePath("/vat");
  redirect(back("?saved=1"));
}

/**
 * Attach the supplier's tax invoice to an expense already captured.
 *
 * Separate from create/update on purpose: capture happens on a phone in a yard and the
 * paper turns up afterwards, so attaching later is the NORMAL case rather than a repair.
 * Nothing here blocks a claim without proof, the row and the VAT return say so instead
 * (see `claimNeedsProof`).
 *
 * The upload uses the RLS client, so the 0430 storage policies decide whether this
 * partner may write to this folder; and the row update is `.eq("id", …)` with no
 * workshop filter because RLS already scopes `partner_expenses`, a guessed id from
 * another workshop matches zero rows rather than someone else's receipt.
 */
export async function attachReceipt(formData: FormData) {
  const back = await backToList("/expenses");
  const profile = await requireRole(["workshop"]);
  const { workshop } = await currentWorkshop(profile);
  if (!workshop) redirect("/contractor?error=no-workshop");
  await requireWorkshopEntitlement("financials", "/expenses");

  const id = String(formData.get("expense_id") ?? "");
  if (!id) redirect(back("?error=not-found"));

  const supabase = await createClient();
  // The current page sent the receipt straight to Storage (the upload pipeline): judge it,
  // link it, and finish the upload so the nightly sweep leaves it. An older page posts it.
  const intent = formData.get("upload_intent_id");
  if (typeof intent === "string" && intent) {
    const direct = await verifiedIntentFor(intent, profile.id, { kind: "partner_expense", targetId: id });
    if (direct.state === "refused") redirect(back(`?error=${direct.code}`));
    const { error: linkError } = await supabase
      .from("partner_expenses")
      .update({ receipt_path: direct.intent.object_path, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (linkError) redirect(back(`?error=${errorCode(linkError, "app/expenses/actions:attachReceipt")}`));
    const committed = await commitUpload(supabase, direct.svc, direct.intent, { recordId: id });
    if (committed.state === "refused") redirect(back(`?error=${committed.code}`));
    revalidatePath("/expenses");
    revalidatePath("/vat");
    redirect(back("?attached=1"));
  }
  const result = await uploadReceipt(supabase, formData.get("receipt"), workshop.id, id, profile.id);
  if ("error" in result) redirect(back(`?error=receipt-${result.error}`));

  const { error } = await supabase
    .from("partner_expenses")
    .update({ receipt_path: result.path, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) redirect(back(`?error=${errorCode(error, "app/expenses/actions:attachReceipt")}`));
  if (!(await result.commit())) redirect(back("?error=receipt-failed"));
  revalidatePath("/expenses");
  revalidatePath("/vat");
  redirect(back("?attached=1"));
}

/**
 * Detach a receipt, the wrong photo, or one belonging to another invoice.
 *
 * The stored object is deliberately left behind for the storage sweep rather than deleted
 * here: a failed delete must not stop the row being corrected, and an orphaned private
 * object is harmless where a row pointing at the wrong document is not.
 */
export async function removeReceipt(formData: FormData) {
  const back = await backToList("/expenses");
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/expenses");
  const id = String(formData.get("expense_id") ?? "");
  if (!id) redirect(back("?error=not-found"));

  const supabase = await createClient();
  const { error } = await supabase
    .from("partner_expenses")
    .update({ receipt_path: null, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) redirect(back(`?error=${errorCode(error, "expenses:remove-receipt")}`));

  revalidatePath("/expenses");
  revalidatePath("/vat");
  redirect(back("?saved=1"));
}

/**
 * Mark a supplier invoice as settled. Separate from the edit form because it is the one
 * thing a partner does to an expense afterwards, and it should not require reopening
 * every field to do it.
 */
export async function markExpensePaid(formData: FormData) {
  const back = await backToList("/expenses");
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/expenses");
  const id = String(formData.get("expense_id") ?? "");
  const supabase = await createClient();
  const { error } = await supabase
    .from("partner_expenses")
    .update({ paid_on: s(formData, "paid_on") ?? todayLocal(), updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) redirect(back(`?error=${errorCode(error, "expenses:mark-paid")}`));
  revalidatePath("/expenses");
  redirect(back("?saved=1"));
}

/**
 * Soft delete, like everything else in this schema, the audit trigger keeps the row and
 * the VAT return simply stops seeing it. A deleted expense in a period that has already
 * been FILED will change that period's figures, which is why the screen says so.
 */
export async function deleteExpense(formData: FormData) {
  const back = await backToList("/expenses");
  const profile = await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/expenses");
  const id = String(formData.get("expense_id") ?? "");
  const supabase = await createClient();
  // Checked: a delete changes the VAT return, and "deleted" over a row still there is a
  // return filed with an expense the partner believes is gone.
  const { error } = await supabase
    .from("partner_expenses")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);
  if (error) redirect(back(`?error=${errorCode(error, "expenses:delete")}`));
  revalidatePath("/expenses");
  revalidatePath("/vat");
  redirect(back("?deleted=1"));
}
