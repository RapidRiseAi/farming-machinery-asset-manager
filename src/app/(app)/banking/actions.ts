"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole, currentWorkshop, requireWorkshopEntitlement } from "@/lib/auth";
import { parseStatement, MAX_STATEMENT_ROWS } from "@/lib/banking";
import { errorCode } from "@/lib/action-errors";
import { captureError } from "@/lib/observability";
import { notesByInvoice } from "@/lib/invoice-notes";
import { invoiceOwedCents } from "@/lib/partner-docs";
import { backToList } from "@/lib/back-to-list";
import { runOnce } from "@/lib/request-claim";
import { expenseCategory, expenseMoney } from "@/lib/expense-form";
import { isDuplicatePurchase } from "@/lib/expenses";
import { chosenSupplier } from "@/lib/supplier-choice";
import { keepPostedReceipt } from "@/lib/receipt-media";

/**
 * Bank statement import and reconciliation (G15).
 *
 * Two rules govern everything in this file.
 *
 * FIRST: the import writes nothing to the books. It stores what the bank says and stops.
 * A statement is a claim about cash, not an instruction to post entries, and a product that
 * turns one into the other automatically is a product that silently marks the wrong invoice
 * paid at three in the morning. Every settlement below starts with a person pressing a
 * button next to a suggestion they can see.
 *
 * SECOND: settling money IN means inserting a `partner_payments` row and NOTHING else. The
 * document's paid amount and its status are moved by the 0381 rollup trigger, which is
 * already the single place that decision is made, for a payment captured by hand, for a
 * PayFast callback, and now for this. Writing `amount_paid_cents` here as well would put a
 * second author on the same number, and the two would eventually disagree.
 *
 * Every write goes through the ordinary RLS client. `bank_lines` is workshop-scoped and
 * `partner_payments` is scoped to documents the caller's workshop issued, so a guessed id
 * from another business matches zero rows rather than someone else's money.
 */

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

/** Postgres unique violation. Not an error the partner needs to see as one, see below. */
const isDuplicate = (code: string | undefined) => code === "23505";

/**
 * Load a bank statement that has already been mapped into our canonical columns by the
 * browser. The server therefore parses one known shape, exactly as the machines importer
 * does, and knows nothing about which bank produced the file.
 *
 * Duplicate suppression is left entirely to the `bank_lines_natural_uq` index (0470). There
 * is deliberately no "which of these do I already have?" query in front of the insert: that
 * is a check-then-act, and two tabs or a double-tapped button on a phone both pass the check
 * before either writes. `ignoreDuplicates` turns it into a single `on conflict do nothing`,
 * and PostgREST returns only the rows that were actually inserted, which is also the
 * honest count to report back ("30 rows, 12 were new").
 */
export async function importBankStatement(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const { workshop } = await currentWorkshop(profile);
  if (!workshop) redirect("/contractor?error=no-workshop");
  await requireWorkshopEntitlement("financials", "/banking");

  const csv = String(formData.get("csv") ?? "");
  const parsed = parseStatement(csv);
  if (parsed.headerError) redirect(`/banking/import?error=${parsed.headerError}`);
  if (parsed.validCount === 0) redirect("/banking/import?error=nothing_valid");
  if (parsed.validCount > MAX_STATEMENT_ROWS) redirect("/banking/import?error=too_many");

  const supabase = await createClient();

  const { data: batch, error: batchError } = await supabase
    .from("bank_statement_imports")
    .insert({
      workshop_id: workshop.id,
      file_name: s(formData, "file_name"),
      account_label: s(formData, "account_label"),
      rows_in_file: parsed.rows.length,
      rows_added: 0,
      created_by: profile.id,
    })
    .select("id")
    .single();

  if (batchError || !batch) redirect(`/banking/import?error=${errorCode(batchError, "app/banking/actions:importBankStatement", "failed")}`);

  const rows = parsed.rows
    .filter((r) => r.row)
    .map((r) => ({
      workshop_id: workshop.id,
      import_id: (batch as { id: string }).id,
      txn_date: r.row!.txn_date,
      description: r.row!.description,
      reference: r.row!.reference,
      amount_cents: r.row!.amount_cents,
      row_no: r.row!.row_no,
      occurrence: r.row!.occurrence,
      created_by: profile.id,
    }));

  // Chunked so a full year's statement does not become one enormous request. Each chunk is
  // independently idempotent, so a retry after a half-completed load adds only what is
  // still missing rather than a second copy of everything.
  let added = 0;
  for (let i = 0; i < rows.length; i += 400) {
    const { data, error } = await supabase
      .from("bank_lines")
      .upsert(rows.slice(i, i + 400), {
        onConflict: "workshop_id,txn_date,amount_cents,fingerprint,occurrence",
        ignoreDuplicates: true,
      })
      .select("id");
    if (error) redirect(`/banking/import?error=${errorCode(error, "app/banking/actions:importBankStatement")}`);
    added += (data ?? []).length;
  }

  // Best effort: the lines are in, and a retry would add none of them again. Only the
  // batch's own count is stale, so it is reported rather than shown as a failed import.
  const { error: countError } = await supabase
    .from("bank_statement_imports")
    .update({ rows_added: added, updated_at: new Date().toISOString() })
    .eq("id", (batch as { id: string }).id);
  if (countError) captureError(countError, { where: "banking:import:count" });

  revalidatePath("/banking");
  redirect(`/banking?imported=${added}&seen=${parsed.validCount}`);
}

/**
 * Confirm one suggestion. The only place in this feature that writes to the ledger.
 *
 * Pressing it twice is EXPECTED, not exceptional, a phone on a bad signal in a workshop
 * yard is exactly where people press again while the first request is still in flight. The
 * second attempt loses the race against `partner_payments_bank_line_uq` / `partner_expenses
 * _bank_line_uq` (0471) and comes back as a unique violation, which is reported as "already
 * done" rather than as a failure, because from the partner's point of view it is not one.
 * The status check above it is a courtesy that saves a round trip; the index is the
 * guarantee, because only the database can decide a race.
 */
export async function confirmMatch(formData: FormData) {
  const back = await backToList("/banking");
  const profile = await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/banking");
  const lineId = s(formData, "line_id");
  const targetId = s(formData, "target_id");
  const kind = String(formData.get("target_kind") ?? "");
  if (!lineId || !targetId) redirect(back("?error=not_found"));

  const supabase = await createClient();
  const { data: line, error: lineError } = await supabase
    .from("bank_lines")
    .select("id, amount_cents, txn_date, description, reference, status")
    .eq("id", lineId)
    .is("deleted_at", null)
    .maybeSingle();

  if (lineError) redirect(back(`?error=${errorCode(lineError, "banking:confirm:line")}`));
  if (!line) redirect(back("?error=not_found"));
  const l = line as {
    id: string; amount_cents: number; txn_date: string;
    description: string | null; reference: string | null; status: string;
  };
  if (l.status === "matched") redirect(back("?already=1"));

  if (kind === "invoice") {
    if (l.amount_cents <= 0) redirect(back("?error=wrong_direction"));

    const { data: doc, error: docError } = await supabase
      .from("partner_documents")
      .select("id, farm_id, kind, status, total_cents, amount_paid_cents")
      .eq("id", targetId)
      .is("deleted_at", null)
      .maybeSingle();
    if (docError) redirect(back(`?error=${errorCode(docError, "banking:confirm:document")}`));
    if (!doc) redirect(back("?error=not_found"));
    const d = doc as {
      id: string; farm_id: string | null; kind: string; status: string;
      total_cents: number; amount_paid_cents: number;
    };
    if (d.kind !== "invoice") redirect(back("?error=not_an_invoice"));

    const outstanding = invoiceOwedCents(d as Parameters<typeof invoiceOwedCents>[0], (await notesByInvoice(supabase, [d.id])).get(d.id));
    if (outstanding <= 0) redirect(back("?error=already_settled"));
    // Refused rather than trimmed. Posting only part of a bank line would leave the rest of
    // the money silently unaccounted for while the line disappeared off the unreconciled
    // list, which is the exact hole this feature exists to close.
    if (l.amount_cents > outstanding) redirect(back("?error=more_than_owed"));

    const { error } = await supabase.from("partner_payments").insert({
      document_id: d.id,
      farm_id: d.farm_id,
      amount_cents: l.amount_cents,
      // The date the money actually moved, not the date somebody got around to
      // reconciling it. A statement that lands three weeks late must not restate cash.
      paid_on: l.txn_date,
      method: "eft",
      reference: l.reference,
      note: l.description,
      recorded_by: profile.id,
      bank_line_id: l.id,
    });
    if (error) {
      if (isDuplicate(error.code)) redirect(back("?already=1"));
      redirect(back(`?error=${errorCode(error, "app/banking/actions:confirmMatch")}`));
    }
  } else if (kind === "expense") {
    if (l.amount_cents >= 0) redirect(back("?error=wrong_direction"));

    // `.is("paid_on", null)` is the second half of the idempotency: a supplier invoice that
    // is already settled is not re-stamped with a different date by a second press.
    const { data, error } = await supabase
      .from("partner_expenses")
      .update({ paid_on: l.txn_date, bank_line_id: l.id, updated_at: new Date().toISOString() })
      .eq("id", targetId)
      .is("paid_on", null)
      .is("deleted_at", null)
      .select("id");
    if (error) {
      if (isDuplicate(error.code)) redirect(back("?already=1"));
      redirect(back(`?error=${errorCode(error, "app/banking/actions:confirmMatch")}`));
    }
    if ((data ?? []).length === 0) redirect(back("?already=1"));
  } else {
    redirect(back("?error=not_found"));
  }

  revalidatePath("/banking");
  revalidatePath("/documents");
  revalidatePath("/expenses");
  revalidatePath("/money");
  redirect(back("?matched=1"));
}

/**
 * Money that went out for something nobody had written down yet: the purchase and its payment in one go, from the line
 * itself (30 Dec 2026, open request 48). It meant leaving the bank for Expenses, typing the amount and the date off this
 * very line, and coming back to match the two.
 *
 * How much and when are the bank's: read here, never taken from the form. The line is matched by the purchase's
 * `bank_line_id` (0472), as with a bill written down first, and one line pays for one purchase only (0471).
 */
export async function recordPurchase(formData: FormData) {
  const back = await backToList("/banking");
  return runOnce(formData, "banking:record-purchase", async () => {
    const profile = await requireRole(["workshop"]);
    const { workshop } = await currentWorkshop(profile);
    if (!workshop) redirect("/contractor?error=no-workshop");
    await requireWorkshopEntitlement("financials", "/banking");
    const lineId = s(formData, "line_id");
    if (!lineId) redirect(back("?error=not_found"));

    const supabase = await createClient();
    const { data, error: lineError } = await supabase
      .from("bank_lines")
      .select("id, amount_cents, txn_date, status")
      .eq("id", lineId)
      .is("deleted_at", null)
      .maybeSingle();
    if (lineError) redirect(back(`?error=${errorCode(lineError, "banking:record:line")}`));
    if (!data) redirect(back("?error=not_found"));
    const line = data as { id: string; amount_cents: number; txn_date: string; status: string };
    if (line.status === "matched") redirect(back("?already=1"));
    if (line.amount_cents >= 0) redirect(back("?error=wrong_direction"));

    const money = expenseMoney(formData, { paidCents: -line.amount_cents });
    if (!money) redirect(back("?error=purchase-money"));
    const { supplier, error: supplierError } = await chosenSupplier(supabase, formData);
    if (supplierError) redirect(back(`?error=${errorCode(supplierError, "banking:record:supplier")}`));
    if (!supplier) redirect(back("?error=need-supplier"));

    const { data: created, error } = await supabase
      .from("partner_expenses")
      .insert({
        workshop_id: workshop.id,
        supplier_name: supplier.name,
        supplier_id: supplier.id,
        supplier_vat_number: s(formData, "supplier_vat_number"),
        reference: s(formData, "reference"),
        category: expenseCategory(formData),
        description: s(formData, "description"),
        expense_date: line.txn_date,
        paid_on: line.txn_date,
        bank_line_id: line.id,
        ...money,
        vat_claimable: formData.get("vat_claimable") != null,
        created_by: profile.id,
      })
      .select("id")
      .single();
    if (error) {
      if (isDuplicatePurchase(error)) redirect(back("?error=purchase-twice"));
      if (isDuplicate(error.code)) redirect(back("?already=1"));
      redirect(back(`?error=${errorCode(error, "banking:record")}`));
    }

    // The purchase stands whether or not its photo stuck: its row under Expenses asks for one until it is there.
    const receipt = await keepPostedReceipt(supabase, formData.get("receipt"), {
      expenseId: (created as { id: string }).id, workshopId: workshop.id, userId: profile.id,
    });
    for (const path of ["/banking", "/expenses", "/vat", "/money"]) revalidatePath(path);
    return back(`?matched=1${receipt ? `&error=${receipt}` : ""}`);
  }, { whileRunning: back("?error=still-saving") });
}

/**
 * Take a confirmation back.
 *
 * Nothing here touches `bank_lines.status`: removing the settlement row is what makes the
 * line unreconciled again, through the 0472 resync trigger. That is the whole reason the
 * status is derived, an undo written in two places is an undo that can be half done.
 *
 * The payment is SOFT deleted, like everything else in this schema, so the audit trail
 * keeps the fact that it was once recorded and then reversed. `bank_line_id` is cleared on
 * an expense because the unique index would otherwise keep that pairing reserved for ever
 * and the partner could never re-match the same line to the same bill after fixing a date.
 */
export async function undoMatch(formData: FormData) {
  const back = await backToList("/banking");
  const profile = await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/banking");
  const lineId = s(formData, "line_id");
  if (!lineId) redirect(back("?error=not_found"));

  const supabase = await createClient();
  const { data: line, error: lineError } = await supabase
    .from("bank_lines")
    .select("id, matched_payment_id, matched_expense_id")
    .eq("id", lineId)
    .is("deleted_at", null)
    .maybeSingle();
  if (lineError) redirect(back(`?error=${errorCode(lineError, "banking:undo:read")}`));
  if (!line) redirect(back("?error=not_found"));
  const l = line as { id: string; matched_payment_id: string | null; matched_expense_id: string | null };

  // Each undo is checked: "undone" over a payment still recorded, or a bill still marked
  // paid, leaves the books wrong while the screen says they are right.
  if (l.matched_payment_id) {
    const { error } = await supabase
      .from("partner_payments")
      .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
      .eq("id", l.matched_payment_id);
    if (error) redirect(back(`?error=${errorCode(error, "banking:undo:payment")}`));
  }
  if (l.matched_expense_id) {
    const { error } = await supabase
      .from("partner_expenses")
      .update({ paid_on: null, bank_line_id: null, updated_at: new Date().toISOString() })
      .eq("id", l.matched_expense_id);
    if (error) redirect(back(`?error=${errorCode(error, "banking:undo:expense")}`));
  }

  revalidatePath("/banking");
  revalidatePath("/documents");
  revalidatePath("/expenses");
  revalidatePath("/money");
  redirect(back("?undone=1"));
}

/**
 * "This one will never match anything in here", bank charges, interest, a transfer to the
 * owner's own account, rent already captured in a different month.
 *
 * Without it the unreconciled list only ever grows, and a list that is never empty is a list
 * nobody opens. Reversible on purpose: it is a filing decision, not a deletion.
 */
export async function setAsideLine(formData: FormData) {
  const back = await backToList("/banking");
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/banking");
  const lineId = s(formData, "line_id");
  if (!lineId) redirect(back("?error=not_found"));

  const supabase = await createClient();
  const { error } = await supabase
    .from("bank_lines")
    .update({ status: "ignored", updated_at: new Date().toISOString() })
    .eq("id", lineId)
    .eq("status", "unmatched");
  if (error) redirect(back(`?error=${errorCode(error, "banking:set-aside")}`));

  revalidatePath("/banking");
  redirect(back("?aside=1"));
}

export async function restoreLine(formData: FormData) {
  const back = await backToList("/banking");
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/banking");
  const lineId = s(formData, "line_id");
  if (!lineId) redirect(back("?error=not_found"));

  const supabase = await createClient();
  const { error } = await supabase
    .from("bank_lines")
    .update({ status: "unmatched", updated_at: new Date().toISOString() })
    .eq("id", lineId)
    .eq("status", "ignored");
  if (error) redirect(back(`?error=${errorCode(error, "banking:restore")}`));

  revalidatePath("/banking");
  redirect(back("?restored=1"));
}

/**
 * Remove a line that should not be in here at all, a heading the parser read as data, a
 * row from the wrong account.
 *
 * Soft delete, and the natural-key index in 0470 deliberately covers deleted rows, so this
 * survives the statement being uploaded again. That is what "remove" has to mean: a line
 * that came back every Friday would make the button worthless.
 */
export async function removeLine(formData: FormData) {
  const back = await backToList("/banking");
  const profile = await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/banking");
  const lineId = s(formData, "line_id");
  if (!lineId) redirect(back("?error=not_found"));

  const supabase = await createClient();
  const { error } = await supabase
    .from("bank_lines")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", lineId)
    .eq("status", "unmatched");
  if (error) redirect(back(`?error=${errorCode(error, "banking:remove")}`));

  revalidatePath("/banking");
  redirect(back("?removed=1"));
}
