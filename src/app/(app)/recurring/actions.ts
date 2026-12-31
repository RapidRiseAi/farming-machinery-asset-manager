"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { captureError } from "@/lib/observability";
import { requireRole, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import { centsOrNothing, parseRandsToCents, exVatCents } from "@/lib/money";
import { percentToBps, todayLocal } from "@/lib/format";
import { CADENCES, type Cadence } from "@/lib/recurring";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";
import { newDocumentLines, typedLinesOf, changedLine } from "@/lib/partner-docs";

/**
 * Standing invoices (G8).
 *
 * The recipient is resolved the same way a document's is, a farm the partner is actually
 * linked to, a client from their own book, or a typed name, and re-derived from the
 * database rather than trusted from the form, so a schedule cannot be pointed at a farm
 * the partner has no relationship with.
 */

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

function cadence(fd: FormData): Cadence {
  const raw = String(fd.get("cadence") ?? "monthly");
  return (CADENCES as readonly string[]).includes(raw) ? (raw as Cadence) : "monthly";
}

async function resolveRecipient(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workshopId: string,
  formData: FormData,
): Promise<{ farm_id: string | null; partner_client_id: string | null; bill_to_name: string | null } | null> {
  const kind = String(formData.get("recipient_kind") ?? "farm");

  if (kind === "farm") {
    const farmId = s(formData, "farm_id");
    if (!farmId) return null;
    const { data, error } = await supabase
      .from("workshop_links")
      .select("farm_id")
      .eq("workshop_id", workshopId)
      .eq("farm_id", farmId)
      .eq("status", "active")
      .is("deleted_at", null)
      .maybeSingle();
    // A read that failed is not a missing recipient: say try again, and tell us.
    if (error) redirect(`/recurring?error=${errorCode(error, "app/recurring/actions:resolveRecipient")}`);
    return data ? { farm_id: farmId, partner_client_id: null, bill_to_name: null } : null;
  }

  if (kind === "client") {
    const clientId = s(formData, "partner_client_id");
    if (!clientId) return null;
    const { data, error } = await supabase
      .from("partner_clients")
      .select("id")
      .eq("id", clientId)
      .eq("workshop_id", workshopId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) redirect(`/recurring?error=${errorCode(error, "app/recurring/actions:resolveRecipient")}`);
    return data ? { farm_id: null, partner_client_id: clientId, bill_to_name: null } : null;
  }

  const name = s(formData, "bill_to_name");
  return name ? { farm_id: null, partner_client_id: null, bill_to_name: name } : null;
}

export async function createSchedule(formData: FormData) {
  return runOnce(
    formData,
    "recurring:create",
    async () => {
      const profile = await requireRole(["workshop"]);
      const gate = await checkWorkshopEntitlement("build_documents", profile);
      if (!gate.allowed) redirect("/recurring?error=upgrade");

      const { workshop } = await currentWorkshop(profile);
      if (!workshop) redirect("/contractor?error=no-workshop");

      const supabase = await createClient();
      const recipient = await resolveRecipient(supabase, workshop.id, formData);
      if (!recipient) redirect("/recurring?error=missing-recipient");

      const name = s(formData, "name");
      if (!name) redirect("/recurring?error=need-name");

      const rateBps = percentToBps(String(formData.get("vat_percent") ?? "15")) ?? 1500;
      const typed = newDocumentLines(typedLinesOf(formData), rateBps, parseRandsToCents, exVatCents);
      if ("error" in typed) redirect(`/recurring?error=${typed.error}`);
      const { data: created, error } = await supabase
        .from("recurring_invoices")
        .insert({
          workshop_id: workshop.id,
          ...recipient,
          name,
          subject: s(formData, "subject"),
          notes: s(formData, "notes"),
          cadence: cadence(formData),
          next_issue_date: s(formData, "next_issue_date") ?? todayLocal(),
          ends_on: s(formData, "ends_on"),
          vat_rate_bps: rateBps,
          auto_send: formData.get("auto_send") != null,
          created_by: profile.id,
        })
        .select("id")
        .single();

      if (error) redirect(`/recurring?error=${errorCode(error, "app/recurring/actions:createSchedule")}`);

      // Its lines come off the same form, because a schedule with no lines raises nothing and a
      // partner who has to add them on a second screen may not.
      if (typed.lines.length > 0) {
        const { error: lineError } = await supabase.from("recurring_invoice_lines").insert(
          typed.lines.map((line, i) => ({ ...line, recurring_id: (created as { id: string }).id, workshop_id: workshop.id, sort_order: i })),
        );
        // A schedule with no lines raises nothing, silently. Say so on its page, where the
        // line can be added, and tell us.
        if (lineError) {
          captureError(lineError, { where: "recurring:create:first-line" });
          revalidatePath("/recurring");
          return `/recurring/${(created as { id: string }).id}?error=line-failed`;
        }
      }

      revalidatePath("/recurring");
      return `/recurring/${(created as { id: string }).id}?saved=1`;
    },
    { whileRunning: "/recurring?error=still-saving" },
  );
}

/** The rate this schedule bills at. A failed read is not 15%: every price typed with VAT in it is worked out from it. */
async function scheduleVat(supabase: Awaited<ReturnType<typeof createClient>>, id: string, where: string): Promise<number> {
  const { data, error } = await supabase.from("recurring_invoices").select("vat_rate_bps").eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) redirect(`/recurring/${id}?error=${errorCode(error, `app/recurring/actions:${where}`)}`);
  if (!data) redirect("/recurring?error=not-found");
  return (data as { vat_rate_bps: number }).vat_rate_bps;
}

export async function addScheduleLine(formData: FormData) {
  return runOnce(
    formData,
    "recurring:add-line",
    async () => {
      const profile = await requireRole(["workshop"]);
      const { workshop } = await currentWorkshop(profile);
      if (!workshop) redirect("/contractor?error=no-workshop");

      const id = String(formData.get("schedule_id") ?? "");
      const supabase = await createClient();
      const rateBps = await scheduleVat(supabase, id, "addScheduleLine");
      const typed = newDocumentLines(typedLinesOf(formData), rateBps, parseRandsToCents, exVatCents);
      if ("error" in typed) redirect(`/recurring/${id}?error=${typed.error}`);
      if (typed.lines.length === 0) redirect(`/recurring/${id}?error=need-line`);

      const { count, error: countError } = await supabase
        .from("recurring_invoice_lines")
        .select("id", { count: "exact", head: true })
        .eq("recurring_id", id)
        .is("deleted_at", null);
      if (countError) redirect(`/recurring/${id}?error=${errorCode(countError, "app/recurring/actions:addScheduleLine")}`);

      // One insert, so they go on together or not at all.
      const { error } = await supabase.from("recurring_invoice_lines").insert(
        typed.lines.map((line, i) => ({ ...line, recurring_id: id, workshop_id: workshop.id, sort_order: (count ?? 0) + i })),
      );
      if (error) redirect(`/recurring/${id}?error=${errorCode(error, "app/recurring/actions:addScheduleLine")}`);

      revalidatePath(`/recurring/${id}`);
      return `/recurring/${id}?added=1`;
    },
    { whileRunning: `/recurring/${String(formData.get("schedule_id") ?? "")}?error=still-saving` },
  );
}

/** Change what a line says, how many or the price: next year's rate no longer means taking the line off and typing it again. */
export async function updateScheduleLine(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("schedule_id") ?? "");
  const supabase = await createClient();
  const rateBps = await scheduleVat(supabase, id, "updateScheduleLine");
  const typed = changedLine(formData, rateBps, parseRandsToCents, exVatCents);
  if ("error" in typed) redirect(`/recurring/${id}?error=${typed.error}`);

  const { data, error } = await supabase
    .from("recurring_invoice_lines")
    .update(typed.line)
    .eq("id", String(formData.get("line_id") ?? ""))
    .eq("recurring_id", id)
    .is("deleted_at", null)
    .select("id");
  if (error) redirect(`/recurring/${id}?error=${errorCode(error, "app/recurring/actions:updateScheduleLine")}`);
  if (!data?.length) redirect(`/recurring/${id}?error=not-found`);
  revalidatePath(`/recurring/${id}`);
  redirect(`/recurring/${id}?saved=1`);
}

export async function removeScheduleLine(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const id = String(formData.get("schedule_id") ?? "");
  const lineId = String(formData.get("line_id") ?? "");
  const supabase = await createClient();
  // Checked: "saved" over a write that did not happen left a schedule running (or not).
  const { error } = await supabase
    .from("recurring_invoice_lines")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", lineId);
  if (error) redirect(`/recurring/${id}?error=${errorCode(error, "recurring:remove-line")}`);
  revalidatePath(`/recurring/${id}`);
  redirect(`/recurring/${id}?saved=1`);
}

/** Pause or restart a schedule. The one thing a partner does to one most often. */
export async function toggleSchedule(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("schedule_id") ?? "");
  const active = String(formData.get("active") ?? "") === "1";
  const supabase = await createClient();
  // Checked: "saved" over a write that did not happen left a schedule running (or not).
  const { error } = await supabase
    .from("recurring_invoices")
    .update({ active, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) redirect(`/recurring/${id}?error=${errorCode(error, "recurring:toggle")}`);
  revalidatePath("/recurring");
  redirect(`/recurring/${id}?saved=1`);
}

export async function updateSchedule(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("schedule_id") ?? "");
  // Left alone when the form does not carry it (a page open since before the release, a save kept on a phone).
  const discount = formData.has("discount") ? centsOrNothing(String(formData.get("discount") ?? "")) : undefined;
  if (discount === null) redirect(`/recurring/${id}?error=discount-unclear`);
  const supabase = await createClient();
  const { error } = await supabase
    .from("recurring_invoices")
    .update({
      name: s(formData, "name") ?? "-",
      subject: s(formData, "subject"),
      notes: s(formData, "notes"),
      cadence: cadence(formData),
      next_issue_date: s(formData, "next_issue_date") ?? todayLocal(),
      ends_on: s(formData, "ends_on"),
      auto_send: formData.get("auto_send") != null,
      ...(discount !== undefined ? { discount_cents: discount } : {}),
      // The client vehicle each invoice names, when the dialog offers it (a schedule for a
      // client). The database keeps it to one of that client's own vehicles (20261209190000).
      ...(formData.has("partner_client_vehicle_id")
        ? { partner_client_vehicle_id: s(formData, "partner_client_vehicle_id") }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) redirect(`/recurring/${id}?error=${errorCode(error, "app/recurring/actions:updateSchedule")}`);
  revalidatePath(`/recurring/${id}`);
  redirect(`/recurring/${id}?saved=1`);
}

/**
 * Raise this schedule's next invoice now, rather than waiting for the night.
 *
 * `run_recurring_invoice` checks ownership itself, the generator underneath is SECURITY
 * DEFINER and would otherwise honour any id handed to it. It is also the same code path
 * the cron uses, including the same "already done this period" guard, so pressing it
 * twice cannot produce two invoices.
 */
export async function runScheduleNow(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("schedule_id") ?? "");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("run_recurring_invoice", { p_id: id });
  if (error) redirect(`/recurring/${id}?error=${errorCode(error, "app/recurring/actions:runScheduleNow")}`);

  revalidatePath("/recurring");
  revalidatePath("/documents");
  redirect(`/recurring/${id}?${Number(data) > 0 ? "raised=1" : "nothing=1"}`);
}

export async function deleteSchedule(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const id = String(formData.get("schedule_id") ?? "");
  const supabase = await createClient();
  // Checked: "saved" over a write that did not happen left a schedule running (or not).
  const { error } = await supabase
    .from("recurring_invoices")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id, active: false })
    .eq("id", id);
  if (error) redirect(`/recurring/${id}?error=${errorCode(error, "recurring:delete")}`);
  revalidatePath("/recurring");
  redirect("/recurring?deleted=1");
}
