"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole, currentWorkshop, requireWorkshopEntitlement } from "@/lib/auth";
import { centsOrNothing, parseRandsToCents, exVatCents } from "@/lib/money";
import { percentToBps, todayLocal } from "@/lib/format";
import { isDuplicatePurchase } from "@/lib/expenses";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";
import { captureError } from "@/lib/observability";
import { parseQty, isPurchaseOrderStatus, canConvert, receivedSummary, type PurchaseOrderStatus, orderInvoiced, typedOrderLines, type PurchaseOrder, type PurchaseOrderLine } from "@/lib/purchase-orders";
import { expenseCategory, expenseMoney } from "@/lib/expense-form";
import { keepPostedReceipt } from "@/lib/receipt-media";
import { chosenSupplier } from "@/lib/supplier-choice";

/**
 * Purchase orders (G16).
 *
 * Every write goes through the ordinary RLS client. These rows are workshop-scoped and
 * 0473's policies enforce it, so a partner cannot touch another workshop's order book even
 * by guessing an id, updates are `.eq("id", …)` with no workshop filter because a guessed
 * id from another workshop matches zero rows rather than somebody else's order. The
 * `workshop_id` on an insert comes from the session and never from the form.
 *
 * Nothing in this file writes to `cost_entries`, and only `convertOrder` writes to
 * `partner_expenses`. That is the whole money rule: an order is a commitment, and the cost
 * appears once, when the supplier's invoice is captured.
 */


/**
 * A database refusal, logged for us and reported to the person as `po-failed`, which
 * the order pages translate. The raw Postgres message used to go into the URL and was
 * printed on screen in English.
 */
function failCode(error: { message: string } | null | undefined): string {
  // Reported, not only logged: nobody reads a console line from a server action.
  if (error) captureError(error, { where: "orders" });
  return "po-failed";
}
const HOME = "/orders";

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

function orderPath(id: string, query = ""): string {
  return `${HOME}/${id}${query}`;
}

/** Refresh every screen an order can be seen from. */
function refresh(id?: string) {
  revalidatePath(HOME);
  if (id) revalidatePath(orderPath(id));
}

/**
 * The VAT rate a line's price should be read against, the ORDER's, read from the
 * database rather than carried in a hidden field. A hidden field would let a form left
 * open while somebody else changed the rate quietly restate the price.
 */
async function orderRate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orderId: string,
): Promise<number | null> {
  const { data, error } = await supabase
    .from("purchase_orders")
    .select("vat_rate_bps")
    .eq("id", orderId)
    .is("deleted_at", null)
    .maybeSingle();
  // A failed read is not a missing order: said as a failure, before anything is written.
  if (error) redirect(orderPath(orderId, `?error=${errorCode(error, "orders:rate")}`));
  return (data as { vat_rate_bps: number } | null)?.vat_rate_bps ?? null;
}

/** What a line may ask to change, off whichever form sent it: today's boxes, or those of a page opened before 30 Dec 2026. */
function lineOf(fd: FormData, rateBps: number) {
  const typed = centsOrNothing(String(fd.get("unit_price") ?? ""));
  const inclusive = fd.get("incl_vat") != null || fd.get("price_incl_vat") != null;
  return {
    description: s(fd, "description"),
    part_no: s(fd, "part_no"),
    qty_ordered: parseQty(String(fd.get("qty") ?? fd.get("qty_ordered") ?? "")),
    // Stored without VAT, always. No price typed is R0,00: often it is only known when the supplier answers. Null is a
    // price that could not be read.
    unit_price_cents: typed != null && inclusive ? exVatCents(typed, rateBps) : typed,
  };
}

// == The order itself =========================================================

export async function createOrder(formData: FormData) {
  return runOnce(
    formData,
    "orders:create",
    async () => {
      const profile = await requireRole(["workshop"]);
      const { workshop } = await currentWorkshop(profile);
      if (!workshop) redirect("/contractor?error=no-workshop");
      await requireWorkshopEntitlement("financials", "/orders");

      const rate = percentToBps(String(formData.get("vat_percent") ?? "15")) ?? 1500;
      const typed = typedOrderLines(formData, rate, parseRandsToCents, exVatCents);
      if ("error" in typed) redirect(`${HOME}?error=${typed.error}`);

      const supabase = await createClient();
      const { supplier, error: supplierError } = await chosenSupplier(supabase, formData);
      if (supplierError) redirect(`${HOME}?error=${failCode(supplierError)}`);
      if (!supplier) redirect(`${HOME}?error=po-needSupplier`);

      const { data, error } = await supabase
        .from("purchase_orders")
        .insert({
          workshop_id: workshop.id,
          supplier_id: supplier.id,
          supplier_name: supplier.name,
          reference: s(formData, "reference"),
          order_date: s(formData, "order_date") ?? todayLocal(),
          expected_date: s(formData, "expected_date"),
          notes: s(formData, "notes"),
          vat_rate_bps: rate,
          created_by: profile.id,
        })
        .select("id")
        .single();

      if (error || !data) redirect(`${HOME}?error=${failCode(error)}`);
      const id = (data as { id: string }).id;

      if (typed.lines.length > 0) {
        const { error: lineError } = await supabase.from("purchase_order_lines").insert(
          typed.lines.map((line, i) => ({ ...line, workshop_id: workshop.id, purchase_order_id: id, sort_order: i + 1 })),
        );
        // The order is there: a second try would make another one, so this goes on to it and says what is missing.
        if (lineError) {
          failCode(lineError);
          refresh();
          return orderPath(id, "?error=po-lineFailed");
        }
      }

      refresh();
      return orderPath(id, "?created=1");
    },
    { whileRunning: `${HOME}?error=still-saving` },
  );
}

export async function updateOrder(formData: FormData) {
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/orders");
  const id = String(formData.get("order_id") ?? "");
  if (!id) redirect(`${HOME}?error=po-notFound`);

  const supabase = await createClient();
  const { supplier, error: supplierError } = await chosenSupplier(supabase, formData);
  if (supplierError) redirect(orderPath(id, `?error=${failCode(supplierError)}`));
  if (!supplier) redirect(orderPath(id, "?error=po-needSupplier"));

  const { error } = await supabase
    .from("purchase_orders")
    .update({
      // The name alone: the 0481 trigger finds its record, and "somebody else changed this too" watches the name.
      supplier_name: supplier.name,
      reference: s(formData, "reference"),
      order_date: s(formData, "order_date") ?? todayLocal(),
      expected_date: s(formData, "expected_date"),
      notes: s(formData, "notes"),
      vat_rate_bps: percentToBps(String(formData.get("vat_percent") ?? "15")) ?? 1500,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) redirect(orderPath(id, `?error=${failCode(error)}`));
  refresh(id);
  redirect(orderPath(id, "?saved=1"));
}

/**
 * Move an order along its lifecycle by hand: send it, close it, cancel it, open it again.
 *
 * Only what a PERSON decides is accepted here. How much has arrived belongs to the 0474
 * engine: `sent` on an order something has arrived for comes out as "some arrived" or "all
 * arrived" by itself, which is also how a closed order is opened again.
 */
export async function setOrderStatus(formData: FormData) {
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/orders");
  const id = String(formData.get("order_id") ?? "");
  const raw = String(formData.get("status") ?? "");
  const allowed: PurchaseOrderStatus[] = ["draft", "sent", "closed", "cancelled"];
  if (!id || !isPurchaseOrderStatus(raw) || !allowed.includes(raw)) {
    redirect(id ? orderPath(id, "?error=po-badStatus") : `${HOME}?error=po-notFound`);
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("purchase_orders")
    .update({ status: raw, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) redirect(orderPath(id, `?error=${failCode(error)}`));
  refresh(id);
  redirect(orderPath(id, raw === "sent" && !formData.has("reopen") ? "?sent=1" : "?saved=1"));
}

/**
 * Soft delete, like everything else in this schema, the audit trigger keeps the row.
 *
 * Refused once the supplier's invoice has been captured against it: the expense points at
 * this order, and hiding the order would leave a cost on the books whose origin cannot be
 * opened. Cancelling is the right move for an order that is not going to happen, and it
 * keeps the record of what was nearly committed.
 */
export async function deleteOrder(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/orders");
  const id = String(formData.get("order_id") ?? "");
  if (!id) redirect(`${HOME}?error=po-notFound`);

  const supabase = await createClient();
  const { count, error: countError } = await supabase
    .from("partner_expenses")
    .select("id", { count: "exact", head: true })
    .eq("purchase_order_id", id)
    .is("deleted_at", null);
  // Unknown is not zero: deleting an order whose invoice was captured is the thing refused.
  if (countError) redirect(orderPath(id, `?error=${errorCode(countError, "orders:delete:expenses")}`));
  if ((count ?? 0) > 0) redirect(orderPath(id, "?error=po-hasExpense"));

  const { error } = await supabase
    .from("purchase_orders")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);

  if (error) redirect(orderPath(id, `?error=${failCode(error)}`));
  refresh(id);
  redirect(`${HOME}?deleted=1`);
}

// == What is being bought =====================================================

export async function addLine(formData: FormData) {
  return runOnce(
    formData,
    "orders:add-line",
    async () => {
      const profile = await requireRole(["workshop"]);
      const { workshop } = await currentWorkshop(profile);
      if (!workshop) redirect("/contractor?error=no-workshop");
      await requireWorkshopEntitlement("financials", "/orders");

      const id = String(formData.get("order_id") ?? "");
      if (!id) redirect(`${HOME}?error=po-notFound`);

      const supabase = await createClient();
      const rate = await orderRate(supabase, id);
      if (rate == null) redirect(`${HOME}?error=po-notFound`);
      const typed = typedOrderLines(formData, rate, parseRandsToCents, exVatCents);
      if ("error" in typed) redirect(orderPath(id, `?error=${typed.error}`));
      if (typed.lines.length === 0) redirect(orderPath(id, "?error=po-needDescription"));

      // Appended, not inserted: the order should read in the sequence it was written.
      const { data: last, error: lastError } = await supabase
        .from("purchase_order_lines")
        .select("sort_order")
        .eq("purchase_order_id", id)
        .is("deleted_at", null)
        .order("sort_order", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lastError) redirect(orderPath(id, `?error=${errorCode(lastError, "orders:add-line:last")}`));

      const after = (last as { sort_order: number } | null)?.sort_order ?? 0;
      const { error } = await supabase.from("purchase_order_lines").insert(
        typed.lines.map((line, i) => ({ ...line, workshop_id: workshop.id, purchase_order_id: id, sort_order: after + i + 1 })),
      );

      if (error) redirect(orderPath(id, `?error=${failCode(error)}`));
      refresh(id);
      return orderPath(id, "?added=1");
    },
    { whileRunning: orderPath(String(formData.get("order_id") ?? ""), "?error=still-saving") },
  );
}

/**
 * One item changed: what it is, how many, the price. What arrived has a save of its own (`receiveSome`); a page opened
 * before 30 Dec 2026 sends that along as well, and only then is it written. Read as nothing when it was not asked, it
 * put an item that had arrived back to none.
 */
export async function saveLine(formData: FormData) {
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/orders");
  const id = String(formData.get("order_id") ?? "");
  const lineId = String(formData.get("line_id") ?? "");
  if (!id || !lineId) redirect(`${HOME}?error=po-notFound`);

  const supabase = await createClient();
  const rate = await orderRate(supabase, id);
  if (rate == null) redirect(`${HOME}?error=po-notFound`);
  const { description, qty_ordered, ...line } = lineOf(formData, rate);
  if (!description) redirect(orderPath(id, "?error=po-needDescription"));
  if (!qty_ordered) redirect(orderPath(id, "?error=po-needQty"));
  if (line.unit_price_cents == null) redirect(orderPath(id, "?error=line-price"));

  const { error } = await supabase
    .from("purchase_order_lines")
    .update({
      ...line,
      description,
      qty_ordered,
      ...(formData.has("qty_received") ? { qty_received: parseQty(String(formData.get("qty_received"))) ?? 0 } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", lineId);

  if (error) redirect(orderPath(id, `?error=${failCode(error)}`));
  refresh(id);
  redirect(orderPath(id, "?saved=1"));
}

export async function removeLine(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/orders");
  const id = String(formData.get("order_id") ?? "");
  const lineId = String(formData.get("line_id") ?? "");
  if (!id || !lineId) redirect(`${HOME}?error=po-notFound`);

  const supabase = await createClient();
  const { error } = await supabase
    .from("purchase_order_lines")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", lineId);

  if (error) redirect(orderPath(id, `?error=${failCode(error)}`));
  refresh(id);
  redirect(orderPath(id, "?saved=1"));
}

/**
 * The whole delivery arrived. One press instead of typing the same number into every row,
 * which is the common case and the one most likely to be skipped if it is tedious, and a
 * receiving record nobody keeps is the reason this feature exists.
 *
 * Each line is set to exactly what was ordered rather than to some larger figure, so this
 * can never invent an over-delivery.
 */
export async function receiveAll(formData: FormData) {
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/orders");
  const id = String(formData.get("order_id") ?? "");
  if (!id) redirect(`${HOME}?error=po-notFound`);

  const supabase = await createClient();
  const { data, error: readError } = await supabase
    .from("purchase_order_lines")
    .select("id, qty_ordered")
    .eq("purchase_order_id", id)
    .is("deleted_at", null);
  if (readError) redirect(orderPath(id, `?error=${errorCode(readError, "orders:receive-all:read")}`));

  // Each line checked: a partial write used to show as "everything received". Setting a
  // line to what was ordered is idempotent, so the person can simply press it again.
  const lines = (data ?? []) as { id: string; qty_ordered: number }[];
  const now = new Date().toISOString();
  for (const line of lines) {
    const { error } = await supabase
      .from("purchase_order_lines")
      .update({ qty_received: line.qty_ordered, updated_at: now })
      .eq("id", line.id);
    if (error) {
      refresh(id);
      redirect(orderPath(id, `?error=${errorCode(error, "orders:receive-all:line")}`));
    }
  }

  refresh(id);
  redirect(orderPath(id, "?received=1"));
}

/**
 * Some of it arrived: how many of each item are here by now, saved for all of them at once. A blank box is none, and
 * only the items whose count changed are written.
 */
export async function receiveSome(formData: FormData) {
  await requireRole(["workshop"]);
  await requireWorkshopEntitlement("financials", "/orders");
  const id = String(formData.get("order_id") ?? "");
  if (!id) redirect(`${HOME}?error=po-notFound`);

  const typed = formData.getAll("qty_received").map((v) => String(v).trim());
  const counted = new Map<string, number>();
  for (const [i, lineId] of formData.getAll("line_id").map(String).entries()) {
    const came = typed[i] ? parseQty(typed[i]) : 0;
    if (came == null) redirect(orderPath(id, "?error=po-needQty"));
    counted.set(lineId, came);
  }

  const supabase = await createClient();
  const { data, error: readError } = await supabase
    .from("purchase_order_lines")
    .select("id, qty_received")
    .eq("purchase_order_id", id)
    .is("deleted_at", null);
  if (readError) redirect(orderPath(id, `?error=${errorCode(readError, "orders:receive-some:read")}`));

  const now = new Date().toISOString();
  for (const line of (data ?? []) as { id: string; qty_received: number }[]) {
    const came = counted.get(line.id);
    if (came == null || came === Number(line.qty_received)) continue;
    const { error } = await supabase.from("purchase_order_lines").update({ qty_received: came, updated_at: now }).eq("id", line.id);
    if (error) {
      refresh(id);
      redirect(orderPath(id, `?error=${errorCode(error, "orders:receive-some:line")}`));
    }
  }

  refresh(id);
  redirect(orderPath(id, "?received=1"));
}

// == The invoice arrives ======================================================

/**
 * Their invoice came: the one thing here that puts money on the books, as the `partner_expenses` row it would have been
 * without an order. It remembers which order it settles, and a supplier who sends in parts may bill one order more than
 * once (0501).
 *
 * The figures open with what is expected and are the paper's in the end: a price rise between ordering and delivery is
 * ordinary, and storing the ordered amount would make the books disagree with it.
 *
 * Saved once per tap (`runOnce`), because a bill without a number has nothing else that tells it from its double; one
 * with a number is refused by the database when it is on the books already.
 */
export async function convertOrder(formData: FormData) {
  return runOnce(
    formData,
    "orders:invoice",
    async () => {
      const profile = await requireRole(["workshop"]);
      const { workshop } = await currentWorkshop(profile);
      if (!workshop) redirect("/contractor?error=no-workshop");
      await requireWorkshopEntitlement("financials", "/orders");

      const id = String(formData.get("order_id") ?? "");
      if (!id) redirect(`${HOME}?error=po-notFound`);

      const supabase = await createClient();
      const { data: order, error: orderError } = await supabase
        .from("purchase_orders")
        .select("id, supplier_id, supplier_name, status, vat_rate_bps, subtotal_cents")
        .eq("id", id)
        .is("deleted_at", null)
        .maybeSingle();
      if (orderError) redirect(orderPath(id, `?error=${errorCode(orderError, "orders:convert:read")}`));
      const po = order as Pick<PurchaseOrder, "supplier_id" | "supplier_name" | "status" | "vat_rate_bps" | "subtotal_cents"> | null;
      if (!po) redirect(`${HOME}?error=po-notFound`);
      if (!canConvert(po.status)) redirect(orderPath(id, "?error=po-cannotConvert"));

      const money = expenseMoney(formData, { rateWhenNotAsked: po.vat_rate_bps });
      if (!money) redirect(orderPath(id, "?error=purchase-money"));

      // A page opened before 30 Dec 2026 could name another supplier; the record goes along only with the order's own.
      const named = s(formData, "supplier_name") ?? po.supplier_name;
      const { data: created, error } = await supabase
        .from("partner_expenses")
        .insert({
          workshop_id: workshop.id,
          purchase_order_id: id,
          supplier_id: named === po.supplier_name ? po.supplier_id : null,
          supplier_name: named,
          supplier_vat_number: s(formData, "supplier_vat_number"),
          reference: s(formData, "reference"),
          category: expenseCategory(formData, "parts"),
          description: s(formData, "description"),
          expense_date: s(formData, "expense_date") ?? todayLocal(),
          paid_on: s(formData, "paid_on"),
          ...money,
          vat_claimable: formData.get("vat_claimable") != null,
          created_by: profile.id,
        })
        .select("id")
        .single();
      if (error) redirect(orderPath(id, `?error=${isDuplicatePurchase(error) ? "purchase-twice" : failCode(error)}`));

      const receipt = await keepPostedReceipt(supabase, formData.get("receipt"), {
        expenseId: (created as { id: string }).id, workshopId: workshop.id, userId: profile.id,
      });
      await closeWhenDone(supabase, id, po);

      refresh(id);
      revalidatePath("/expenses");
      revalidatePath("/vat");
      return orderPath(id, `?converted=1${receipt ? `&error=${receipt}` : ""}`);
    },
    { whileRunning: orderPath(String(formData.get("order_id") ?? ""), "?error=still-saving") },
  );
}

/**
 * Everything is here and all of it is billed: the order is done, and closes itself. A supplier who bills what they have
 * sent and brings the rest next week leaves it open, and so does one who still has to bill a part of it.
 *
 * Best effort: the invoice is on the books already. A failure is reported and the order stays open, to be closed by hand.
 */
async function closeWhenDone(supabase: Awaited<ReturnType<typeof createClient>>, id: string, order: Pick<PurchaseOrder, "subtotal_cents">) {
  const [lines, invoices] = await Promise.all([
    supabase.from("purchase_order_lines").select("qty_ordered, qty_received, unit_price_cents").eq("purchase_order_id", id).is("deleted_at", null),
    supabase.from("partner_expenses").select("amount_cents").eq("purchase_order_id", id).is("deleted_at", null),
  ]);
  const failed = lines.error ?? invoices.error;
  if (failed) {
    captureError(failed, { where: "orders:convert:done" });
    return;
  }
  const items = (lines.data ?? []) as Pick<PurchaseOrderLine, "qty_ordered" | "qty_received" | "unit_price_cents">[];
  if (!receivedSummary(items).complete || !orderInvoiced(order, items, (invoices.data ?? []) as { amount_cents: number }[]).complete) return;
  const { error } = await supabase.from("purchase_orders").update({ status: "closed", updated_at: new Date().toISOString() }).eq("id", id);
  if (error) captureError(error, { where: "orders:convert:close" });
}
