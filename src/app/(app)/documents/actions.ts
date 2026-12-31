"use server";

import { revalidatePath } from "next/cache";
import { chosenRecordId, idTaken } from "@/lib/record-id";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { captureError } from "@/lib/observability";
import { requireRole, requireProfile, requireFarmRole, currentWorkshop, checkWorkshopEntitlement } from "@/lib/auth";
import type { Role } from "@/lib/auth";
import { centsOrNothing, parseRandsToCents, exVatCents } from "@/lib/money";
import { percentToBps, todayLocal } from "@/lib/format";
import { brandingFrom, snapshotOf } from "@/lib/branding";
import { defaultDueDate, dueAfterIssueChange, newDocumentLines, type DocKind, type DocLineKind, typedLinesOf, changedLine } from "@/lib/partner-docs";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";
import { typedNumber, typedQty } from "@/lib/typed-number";
import { t } from "@/lib/i18n";

/**
 * Quotes and invoices (F14b/F14c).
 *
 * Two audiences share these actions, and RLS (0381) decides what each can reach:
 *   * the ISSUING PARTNER builds, sends, converts and records payment;
 *   * the RECEIVING FARM's owner/manager accepts or declines a quote, and can record a
 *     document they were handed on paper.
 *
 * Two rules are enforced here rather than left to the UI:
 *   1. BUILDING a document from line items requires the `managed` product. UPLOADING one
 *      produced in the partner's own system does not, that is core on every plan, so a
 *      partner is never dependent on our invoicing (F14e).
 *   2. Once a document is sent it stops being editable. It is a record of what someone
 *      was told they owed; changing it afterwards would make the ledger a rumour.
 */

const FARM_SIDE: Role[] = ["owner", "manager"];
const BOTH_SIDES: Role[] = ["owner", "manager", "mechanic", "workshop"];

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
}

function back(fd: FormData, fallback: string): string {
  const to = String(fd.get("back") ?? "");
  return to.startsWith("/") && !to.startsWith("//") ? to : fallback;
}

/**
 * The payment terms that actually apply to a document's recipient.
 *
 * A customer's own filed terms beat the partner's default, that is what agreeing terms
 * with a customer means, and retyping them on every invoice is how they drift. This exists
 * as one function because it was previously inline in ONE of the three places that raise an
 * invoice: converting a quote and raising a progress stage both used the workshop default,
 * so a customer on 60 days got a 30-day due date depending on which button was pressed.
 * Same class of defect as 0491 (a supplier's filed terms ignored by the forecast).
 *
 * Resolved for BOTH recipient kinds: a client record directly, and a linked FLEETWISE farm
 * via the client record that points at it (F15 sets `partner_clients.farm_id`). Without the
 * second arm, terms filed against a farm customer would be silently ignored.
 */
async function termsDaysFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  // Nullable because a farm-side user has no workshop. Only the farm-linked lookup needs
  // it, and with no workshop there is no client book to look in.
  workshopId: string | null,
  kind: DocKind | string,
  recipient: { farm_id: string | null; partner_client_id: string | null },
  branding: { quoteValidityDays: number; invoiceTermsDays: number },
  // Where to send the person when the terms cannot be read: a failed read must not quietly
  // become the default terms and a wrong due date on the document.
  failTo: string,
): Promise<number> {
  // A quote expires on its validity period; terms are a billing concept.
  if (kind === "quote") return branding.quoteValidityDays;

  let filed: number | null = null;
  if (recipient.partner_client_id) {
    const { data, error } = await supabase
      .from("partner_clients")
      .select("payment_terms_days")
      .eq("id", recipient.partner_client_id)
      .maybeSingle();
    if (error) redirect(`${failTo}?error=${errorCode(error, "app/documents/actions:termsDaysFor")}`);
    filed = (data as { payment_terms_days: number | null } | null)?.payment_terms_days ?? null;
  } else if (recipient.farm_id && workshopId) {
    const { data, error } = await supabase
      .from("partner_clients")
      .select("payment_terms_days")
      .eq("workshop_id", workshopId)
      .eq("farm_id", recipient.farm_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) redirect(`${failTo}?error=${errorCode(error, "app/documents/actions:termsDaysFor")}`);
    filed = (data as { payment_terms_days: number | null } | null)?.payment_terms_days ?? null;
  }
  return filed ?? branding.invoiceTermsDays;
}

type DocRow = {
  id: string;
  farm_id: string | null;
  partner_client_id: string | null;
  corrects_document_id: string | null;
  bill_to_name: string | null;
  bill_to_email: string | null;
  issue_date: string;
  due_date: string | null;
  subject: string | null;
  workshop_id: string;
  kind: DocKind;
  status: string;
  source: string;
  number: string;
  total_cents: number;
  amount_paid_cents: number;
  vat_rate_bps: number;
  machine_id: string | null;
  partner_client_vehicle_id: string | null;
  work_request_id: string | null;
};

/**
 * Load a document through RLS, a caller who cannot see it gets `null`, not an error. A read
 * that FAILED is not "not found": it goes back to the document saying try again.
 */
/**
 * Tell the partner what the farm just did with their document (9 Dec 2026). The emailed
 * link has always told them (/d/[token]); the same answer given inside the app told them
 * nothing, so a quote accepted on the farm's own screen sat unnoticed until someone looked.
 * A notice that fails is reported and never undoes the answer it reports.
 */
async function tellPartner(
  doc: Pick<DocRow, "id" | "number" | "workshop_id" | "farm_id">,
  template: "quote_accepted_partner" | "quote_declined_partner" | "payment_recorded_partner",
  extra: Record<string, unknown>,
) {
  const { error } = await createServiceClient().rpc("notify_workshop_document", {
    p_workshop: doc.workshop_id,
    p_farm: doc.farm_id,
    p_template: template,
    p_payload: { document_id: doc.id, number: doc.number, ...extra },
  });
  if (error) captureError(error, { where: `app/documents/actions:tellPartner:${template}` });
}

async function loadDoc(
  supabase: Awaited<ReturnType<typeof createClient>>,
  id: string,
): Promise<DocRow | null> {
  const { data, error } = await supabase
    .from("partner_documents")
    .select(
      "id, farm_id, partner_client_id, corrects_document_id, workshop_id, kind, status, source, " +
      "number, total_cents, amount_paid_cents, vat_rate_bps, machine_id, partner_client_vehicle_id, work_request_id, " +
      "subject, issue_date, due_date, bill_to_name, bill_to_email",
    )
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:loadDoc")}`);
  return (data as DocRow | null) ?? null;
}

// == Create ===================================================================

/**
 * Start a new quote or invoice. It is created as a draft WITHOUT a number: the database
 * numbers it when it is sent (20261209170000, app.next_document_number under a row lock, in
 * the same transaction as the send), so a deleted draft or a failed save leaves no gap.
 */
/**
 * Who this document is for (0410). Exactly one of three, and the third is the point:
 * a walk-in job should not require filing a customer before you can bill it.
 */
type Recipient =
  | { farm_id: string; partner_client_id: null }
  | { farm_id: null; partner_client_id: string }
  | { farm_id: null; partner_client_id: null };

/**
 * Resolve the recipient from the form, and REFUSE one the caller cannot reach.
 *
 * A farm must be one this partner is actually linked to, and a client must be one in
 * their own book. Both are re-derived from the database rather than trusted from the
 * form, otherwise a partner could raise an invoice against any farm id they could
 * guess, and the farmer would find it in their costs.
 */
async function resolveRecipient(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workshopId: string,
  formData: FormData,
): Promise<Recipient | null> {
  const kind = String(formData.get("recipient_kind") ?? "farm");

  if (kind === "farm") {
    const farmId = s(formData, "farm_id");
    if (!farmId) return null;
    // `workshop_links` is the relationship; an inactive or absent link is a refusal. A read
    // that failed is neither, so it is not reported as a missing recipient.
    const { data, error } = await supabase
      .from("workshop_links")
      .select("farm_id")
      .eq("workshop_id", workshopId)
      .eq("farm_id", farmId)
      .eq("status", "active")
      .is("deleted_at", null)
      .maybeSingle();
    if (error) redirect(`/documents?error=${errorCode(error, "app/documents/actions:resolveRecipient")}`);
    return data ? { farm_id: farmId, partner_client_id: null } : null;
  }

  if (kind === "client") {
    const clientId = s(formData, "partner_client_id");
    if (!clientId) return null;
    const { data, error } = await supabase
      .from("partner_clients")
      .select("id, farm_id")
      .eq("id", clientId)
      .eq("workshop_id", workshopId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) redirect(`/documents?error=${errorCode(error, "app/documents/actions:resolveRecipient")}`);
    if (!data) return null;
    // A client whose farm is connected right now is that farm: billed through the link, so
    // the farmer sees the document and it books into their costs. A farmless copy would be
    // an invoice the customer never receives in FLEETWISE.
    const farmId = (data as { farm_id: string | null }).farm_id;
    if (farmId) {
      const { data: link, error: linkError } = await supabase
        .from("workshop_links")
        .select("farm_id")
        .eq("workshop_id", workshopId)
        .eq("farm_id", farmId)
        .eq("status", "active")
        .is("deleted_at", null)
        .maybeSingle();
      if (linkError) redirect(`/documents?error=${errorCode(linkError, "app/documents/actions:resolveRecipient:link")}`);
      if (link) return { farm_id: farmId, partner_client_id: null };
    }
    return { farm_id: null, partner_client_id: clientId };
  }

  // A one-time customer. Nothing to verify, there is no record; the name on the
  // document is the whole of it.
  return { farm_id: null, partner_client_id: null };
}

/**
 * Who a document is made out to, as it prints. What is made FROM a document is made out as that one was: a part bill,
 * the invoice from a quote, a note on an invoice. For a one-time customer there is no record to fill it in from, so
 * their accepted quote could never become an invoice at all: the database refuses one made out to nobody (29 Dec 2026).
 * What was left blank is still filled in from the customer's record (0410).
 */
const BILL_TO =
  "bill_to_name, bill_to_contact, bill_to_email, bill_to_phone, bill_to_address, bill_to_vat_number, bill_to_reg_number, bill_to_reference";

/** The bill-to block off the form. Blank fields fall through to the 0410 seed trigger. */
function billToFields(formData: FormData) {
  return {
    bill_to_name: s(formData, "bill_to_name"),
    bill_to_contact: s(formData, "bill_to_contact"),
    bill_to_email: s(formData, "bill_to_email"),
    bill_to_phone: s(formData, "bill_to_phone"),
    bill_to_address: s(formData, "bill_to_address"),
    bill_to_vat_number: s(formData, "bill_to_vat_number"),
    bill_to_reg_number: s(formData, "bill_to_reg_number"),
    bill_to_reference: s(formData, "bill_to_reference"),
  };
}

export async function createDocument(formData: FormData) {
  return runOnce(
    formData,
    "documents:create",
    async () => {
      const profile = await requireRole(["workshop"]);
      const gate = await checkWorkshopEntitlement("build_documents", profile);
      if (!gate.allowed) redirect("/documents?error=upgrade");

      const kind: DocKind = String(formData.get("kind") ?? "quote") === "invoice" ? "invoice" : "quote";
      const { workshop } = await currentWorkshop(profile);
      const branding = brandingFrom(workshop);
      const supabase = await createClient();

      const recipient = await resolveRecipient(supabase, profile.workshop_id!, formData);
      if (!recipient) redirect("/documents?error=missing-recipient");
      const requestId = recipient.farm_id ? s(formData, "work_request_id") : null;
      const machineId = recipient.farm_id ? s(formData, "machine_id") : null;
      if (requestId) {
        const { data: request, error: requestError } = await supabase.from("work_requests").select("farm_id, machine_id, workshop_id, status")
          .eq("id", requestId).is("deleted_at", null).maybeSingle();
        if (requestError) redirect(`/documents?error=${errorCode(requestError, "app/documents/actions:createDocument")}`);
        if (!request || request.farm_id !== recipient.farm_id || request.workshop_id !== profile.workshop_id
          || request.machine_id !== machineId) redirect("/documents?error=forbidden");
        if (request.status === "closed") redirect(`/work/${requestId}?error=locked`);
      }

      // Which of the client's own vehicles the work is for (20261209130000). Only a vehicle
      // of THIS client, still on their record; the database refuses any other, and asking
      // first turns that refusal into a clear answer instead of a failed save.
      const vehicleId = recipient.partner_client_id ? s(formData, "partner_client_vehicle_id") : null;
      if (vehicleId) {
        const { data: vehicle, error: vehicleError } = await supabase.from("partner_client_vehicles").select("id")
          .eq("id", vehicleId).eq("client_id", recipient.partner_client_id!).is("deleted_at", null).maybeSingle();
        if (vehicleError) redirect(`/documents?error=${errorCode(vehicleError, "app/documents/actions:createDocument")}`);
        if (!vehicle) redirect("/documents?error=forbidden");
      }

      const bill = billToFields(formData);
      // A one-time customer has nothing to seed from, so the name has to be typed.
      if (!recipient.farm_id && !recipient.partner_client_id && !bill.bill_to_name) {
        redirect("/documents?error=missing-name");
      }


      const termsDays = await termsDaysFor(supabase, profile.workshop_id, kind, recipient, branding, "/documents");

      // Lines typed on the form itself (17 Dec 2026): a whole quote in one save, which is also what
      // makes one possible offline. Checked before anything is written.
      const typed = newDocumentLines(formData, branding.defaultVatRateBps, parseRandsToCents, exVatCents);
      if ("error" in typed) redirect(`/documents?error=${typed.error}`);

      // The id the phone chose (a quote made offline opens there before it arrives).
      const chosen = chosenRecordId(formData);
      const insertDocument = (id: string | null) => supabase
        .from("partner_documents")
        .insert({
          ...(id ? { id } : {}),
          ...recipient,
          ...bill,
          workshop_id: profile.workshop_id,
          machine_id: machineId,
          partner_client_vehicle_id: vehicleId,
          work_request_id: requestId,
          kind,
          status: "draft",
          source: "built",
          subject: s(formData, "subject"),
          issue_date: todayLocal(),
          due_date: defaultDueDate(kind, new Date(), termsDays, termsDays),
          vat_rate_bps: branding.defaultVatRateBps,
          terms: branding.terms,
          created_by: profile.id,
        })
        .select("id, farm_id")
        .single();
      let { data, error } = await insertDocument(chosen);
      if (chosen && idTaken(error)) ({ data, error } = await insertDocument(null));

      if (error) redirect(`/documents?error=${errorCode(error, "app/documents/actions:createDocument")}`);
      const created = data as { id: string; farm_id: string | null };
      if (typed.lines.length) {
        // One insert, so the lines go in together or not at all; the 0381 triggers total them.
        const { error: linesError } = await supabase.from("partner_document_lines").insert(
          typed.lines.map((line, i) => ({ ...line, farm_id: created.farm_id, document_id: created.id, sort_order: i })),
        );
        if (linesError) {
          // A draft without the lines it was made with is not what was asked for. It has no number
          // yet (numbers are given when sent), so it goes, and the save can simply be tried again.
          const { error: undoError } = await supabase.from("partner_documents")
            .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id }).eq("id", created.id);
          if (undoError) return `/documents/${created.id}?error=lines-not-saved`;
          redirect(`/documents?error=${errorCode(linesError, "app/documents/actions:createDocument")}`);
        }
      }
      revalidatePath("/documents");
      return `/documents/${created.id}`;
    },
    { whileRunning: "/documents?error=still-saving" },
  );
}

// == Lines ====================================================================

/**
 * Add lines to a draft, one or many in one save (29 Dec 2026, open request 48: they went on one at a time, each with a
 * page load). Prices are typed the way a partner quotes them, the form says whether the figures are VAT-inclusive, and
 * stored ex-VAT, so the ledger stays consistent with every other cost in the system. The line totals and the document
 * totals are computed by the 0381 triggers; nothing here types a total.
 */
export async function addDocumentLine(formData: FormData) {
  return runOnce(
    formData,
    "documents:add-line",
    async () => {
      const profile = await requireRole(["workshop"]);
      const gate = await checkWorkshopEntitlement("build_documents", profile);
      if (!gate.allowed) redirect("/documents?error=upgrade");

      const id = String(formData.get("document_id") ?? "");
      const supabase = await createClient();
      const doc = await loadDoc(supabase, id);
      if (!doc) redirect("/documents?error=not-found");
      if (doc.status !== "draft") redirect(`/documents/${id}?error=locked`);

      const typed = newDocumentLines(typedLinesOf(formData), doc.vat_rate_bps, parseRandsToCents, exVatCents);
      if ("error" in typed) redirect(`/documents/${id}?error=${typed.error}`);
      if (typed.lines.length === 0) redirect(`/documents/${id}?error=need-description`);

      const { count, error: countError } = await supabase
        .from("partner_document_lines")
        .select("id", { count: "exact", head: true })
        .eq("document_id", id)
        .is("deleted_at", null);
      if (countError) redirect(`/documents/${id}?error=${errorCode(countError, "app/documents/actions:addDocumentLine")}`);

      // One insert, so they go on together or not at all.
      const { error } = await supabase.from("partner_document_lines").insert(
        typed.lines.map((line, i) => ({ ...line, farm_id: doc.farm_id, document_id: id, sort_order: (count ?? 0) + i })),
      );

      if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:addDocumentLine")}`);
      revalidatePath(`/documents/${id}`);
      return `/documents/${id}?added=1`;
    },
    { whileRunning: `/documents/${String(formData.get("document_id") ?? "")}?error=still-saving` },
  );
}

/**
 * Change a line on a draft (9 Dec 2026). A line could only be removed and typed again, so
 * trimming a credit note (which starts as a copy of every line on the invoice) to the hour
 * that was really over-charged took a remove and an add per line. Same rules as adding one:
 * a draft only, the price typed the way the partner quotes it and stored ex-VAT.
 */
export async function updateDocumentLine(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const lineId = String(formData.get("line_id") ?? "");
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc) redirect("/documents?error=not-found");
  if (doc.status !== "draft") redirect(`/documents/${id}?error=locked`);

  const typed = changedLine(formData, doc.vat_rate_bps, parseRandsToCents, exVatCents);
  if ("error" in typed) redirect(`/documents/${id}?error=${typed.error}`);

  const { data, error } = await supabase
    .from("partner_document_lines")
    .update(typed.line)
    .eq("id", lineId)
    .eq("document_id", id)
    .is("deleted_at", null)
    .select("id");
  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:updateDocumentLine")}`);
  if (!data?.length) redirect(`/documents/${id}?error=not-found`);

  revalidatePath(`/documents/${id}`);
  redirect(`/documents/${id}?saved=1`);
}

export async function removeDocumentLine(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const lineId = String(formData.get("line_id") ?? "");
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc) redirect("/documents?error=not-found");
  if (doc.status !== "draft") redirect(`/documents/${id}?error=locked`);

  const { error } = await supabase
    .from("partner_document_lines")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", lineId)
    .eq("document_id", id);
  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:removeDocumentLine")}`);

  revalidatePath(`/documents/${id}`);
  redirect(`/documents/${id}`);
}

/** Subject, dates, VAT rate, whole-document discount and notes, while still a draft. */
export async function updateDocument(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc) redirect("/documents?error=not-found");
  if (doc.status !== "draft") redirect(`/documents/${id}?error=locked`);

  // The client's vehicle, when the form offered the choice: one of this client's, or none.
  let vehicle: { partner_client_vehicle_id: string | null } | Record<string, never> = {};
  if (formData.has("partner_client_vehicle_id") && doc.partner_client_id) {
    const vehicleId = s(formData, "partner_client_vehicle_id");
    if (vehicleId) {
      const { data: found, error: vehicleError } = await supabase.from("partner_client_vehicles").select("id")
        .eq("id", vehicleId).eq("client_id", doc.partner_client_id).maybeSingle();
      if (vehicleError) redirect(`/documents/${id}?error=${errorCode(vehicleError, "app/documents/actions:updateDocument")}`);
      if (!found) redirect(`/documents/${id}?error=forbidden`);
    }
    vehicle = { partner_client_vehicle_id: vehicleId };
  }

  const discount = centsOrNothing(String(formData.get("discount") ?? ""));
  if (discount == null) redirect(`/documents/${id}?error=discount-unclear`);
  const { error } = await supabase
    .from("partner_documents")
    .update({
      ...vehicle,
      subject: s(formData, "subject"),
      issue_date: s(formData, "issue_date") ?? undefined,
      due_date: dueAfterIssueChange(doc.issue_date, s(formData, "issue_date"), doc.due_date, s(formData, "due_date")),
      discount_cents: discount,
      notes: s(formData, "notes"),
      terms: s(formData, "terms"),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:updateDocument")}`);
  revalidatePath(`/documents/${id}`);
  redirect(`/documents/${id}?saved=1`);
}

/** Who a draft is made out to: the customer's details as they will print. Their own record is left as it is. */
export async function updateBillTo(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc) redirect("/documents?error=not-found");
  if (doc.status !== "draft") redirect(`/documents/${id}?error=locked`);

  const bill = billToFields(formData);
  if (!bill.bill_to_name) redirect(`/documents/${id}?error=missing-name`);
  const { error } = await supabase.from("partner_documents")
    .update({ ...bill, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:updateBillTo")}`);
  revalidatePath(`/documents/${id}`);
  revalidatePath("/documents");
  redirect(`/documents/${id}?saved=1`);
}

// == Issue ====================================================================

/**
 * Send the document to the farmer. This is the moment it stops being a draft: the
 * letterhead is frozen onto the row (so a rebrand next year cannot restate this
 * invoice), the 0381 notify trigger tells the farm's owner/manager, and, for an
 * invoice, the cost trigger books it into the farm's ledger exactly once.
 */
export async function sendDocument(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc) redirect("/documents?error=not-found");
  if (doc.status !== "draft") redirect(`/documents/${id}?error=already-sent`);
  if (doc.source === "built" && doc.total_cents <= 0) redirect(`/documents/${id}?error=empty`);

  const { workshop } = await currentWorkshop();
  // The name is frozen onto the sent document, so a failed read must stop the send rather
  // than freeze a blank one. Only asked when there is a farm: for a client or a one-time
  // customer the query was `id=eq.null`, which Postgres refuses as an invalid id.
  const { data: farmData, error: farmError } = doc.farm_id
    ? await supabase.from("farms").select("name").eq("id", doc.farm_id).maybeSingle()
    : { data: null, error: null };
  if (farmError) redirect(`/documents/${id}?error=${errorCode(farmError, "app/documents/actions:sendDocument")}`);

  const { error } = await supabase
    .from("partner_documents")
    .update({
      status: "sent",
      sent_at: new Date().toISOString(),
      issuer_snapshot: snapshotOf(brandingFrom(workshop)),
      customer_snapshot: { name: (farmData as { name: string } | null)?.name ?? null },
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:sendDocument")}`);
  revalidatePath(`/documents/${id}`);
  revalidatePath("/documents");
  if (doc.work_request_id) revalidatePath(`/work/${doc.work_request_id}`);
  revalidatePath("/inbox");
  redirect(`/documents/${id}?sent=1`);
}

/**
 * Turn an accepted quote into an invoice: same lines, same vehicle, same job, a new
 * number, back to draft so the partner can adjust before issuing. The quote stays as it
 * was, the pair is the record of what was agreed versus what was billed.
 */
export async function convertQuoteToInvoice(formData: FormData) {
  return runOnce(
    formData,
    "documents:convert",
    async () => {
      const profile = await requireRole(["workshop"]);
      const gate = await checkWorkshopEntitlement("build_documents", profile);
      if (!gate.allowed) redirect("/documents?error=upgrade");

      const id = String(formData.get("document_id") ?? "");
      const supabase = await createClient();
      const doc = await loadDoc(supabase, id);
      if (!doc || doc.kind !== "quote") redirect("/documents?error=not-found");

      // Converted already (the button stays on the quote, and another tab may have done it):
      // open that invoice instead of raising a second one with a number of its own.
      const { data: converted, error: convertedError } = await supabase
        .from("partner_documents")
        .select("id")
        .eq("quote_id", id)
        .eq("kind", "invoice")
        .is("billing_stage", null)
        .is("deleted_at", null)
        .neq("status", "void")
        .limit(1)
        .maybeSingle();
      // Not knowing whether it was converted is not "it was not": that raised a second invoice.
      if (convertedError) redirect(`/documents/${id}?error=${errorCode(convertedError, "app/documents/actions:convertQuoteToInvoice")}`);
      if (converted) redirect(`/documents/${(converted as { id: string }).id}?converted=1`);

      const { workshop } = await currentWorkshop(profile);
      const branding = brandingFrom(workshop);


      const { data: full, error: fullError } = await supabase
        .from("partner_documents")
        .select(`subject, notes, terms, discount_cents, vat_rate_bps, ${BILL_TO}`)
        .eq("id", id)
        .single();
      // A failed read would raise the invoice on default terms, no discount and the wrong VAT. loadDoc has just
      // found this quote, so no row here is a failure too.
      if (fullError) redirect(`/documents/${id}?error=${errorCode(fullError, "app/documents/actions:convertQuoteToInvoice")}`);
      const { subject, notes, terms, discount_cents, vat_rate_bps, ...madeOutTo } = full as unknown as
        Record<string, unknown> & { subject: string | null; notes: string | null; terms: string | null; discount_cents: number | null; vat_rate_bps: number | null };

      // The recipient must come across too, whichever of the three it is: `farm_id` alone left a CLIENT's invoice off
      // that client's statement, ageing, debtors and credit limit.
      const termsDays = await termsDaysFor(
        supabase,
        doc.workshop_id,
        "invoice",
        { farm_id: doc.farm_id, partner_client_id: doc.partner_client_id },
        branding,
        `/documents/${id}`,
      );

      const { data: created, error } = await supabase
        .from("partner_documents")
        .insert({
          ...madeOutTo,
          farm_id: doc.farm_id,
          partner_client_id: doc.partner_client_id,
          workshop_id: doc.workshop_id,
          machine_id: doc.machine_id,
          partner_client_vehicle_id: doc.partner_client_vehicle_id,
          work_request_id: doc.work_request_id,
          quote_id: doc.id,
          kind: "invoice",
          status: "draft",
          source: "built",
          subject,
          notes,
          terms: terms ?? branding.terms,
          discount_cents: discount_cents ?? 0,
          vat_rate_bps: vat_rate_bps ?? branding.defaultVatRateBps,
          issue_date: todayLocal(),
          due_date: defaultDueDate("invoice", new Date(), branding.quoteValidityDays, termsDays),
          created_by: profile.id,
        })
        .select("id")
        .single();

      if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:convertQuoteToInvoice")}`);
      const invoiceId = (created as { id: string }).id;

      const { data: lines, error: linesReadError } = await supabase
        .from("partner_document_lines")
        .select("sort_order, kind, part_no, description, qty, unit_price_cents, discount_cents")
        .eq("document_id", id)
        .is("deleted_at", null)
        .order("sort_order");
      // The invoice exists already, so return (never redirect), and say the lines did not copy
      // rather than "converted" over an empty invoice.
      if (linesReadError) {
        captureError(linesReadError, { where: "documents:convert:lines-read" });
        revalidatePath("/documents");
        return `/documents/${invoiceId}?error=lines-failed`;
      }

      const rows = (lines ?? []) as Record<string, unknown>[];
      if (rows.length) {
        const { error: linesError } = await supabase
          .from("partner_document_lines")
          .insert(rows.map((l) => ({ ...l, farm_id: doc.farm_id, document_id: invoiceId })));
        // The invoice exists without its lines: say so on it rather than reporting success.
        if (linesError) {
          captureError(linesError, { where: "documents:convert:lines" });
          revalidatePath("/documents");
          return `/documents/${invoiceId}?error=lines-failed`;
        }
      }

      revalidatePath("/documents");
      return `/documents/${invoiceId}?converted=1`;
    },
    { whileRunning: `/documents/${String(formData.get("document_id") ?? "")}?error=still-saving` },
  );
}

/**
 * Bill PART of a quote: a deposit up front, a stage as work proceeds, or the balance.
 *
 * A deposit and a progress payment are the same thing to a ledger, an invoice for part
 * of an agreed job, so there is one action rather than two features that drift apart.
 * The invoice it raises is an ordinary invoice: its own number, its own single line, its
 * own cost entry through the existing 0418 trigger, its own row on the statement. Nothing
 * is netted anywhere, which is precisely why three stages of a R15 000 job can never add
 * up to more than R15 000 in the farm's costs.
 *
 * It is raised as a DRAFT. The partner reads it, adds anything the stage needs, and sends
 * it, the same as every other document here. `app.quote_billing` deliberately does not
 * count a draft as billed for that reason.
 */
export async function billQuoteStage(formData: FormData) {
  return runOnce(
    formData,
    "documents:bill-stage",
    async () => {
      const profile = await requireRole(["workshop"]);
      const gate = await checkWorkshopEntitlement("build_documents", profile);
      if (!gate.allowed) redirect("/documents?error=upgrade");

      const quoteId = String(formData.get("document_id") ?? "");
      const supabase = await createClient();
      const quote = await loadDoc(supabase, quoteId);
      if (!quote || quote.kind !== "quote") redirect("/documents?error=not-found");

      const stageRaw = String(formData.get("billing_stage") ?? "progress");
      const stage: "deposit" | "progress" | "final" =
        stageRaw === "deposit" || stageRaw === "final" ? stageRaw : "progress";

      // Either a percentage of the quote or a typed amount. Percent is what a partner
      // actually says out loud ("fifty percent up front"), so it is offered first, but the
      // amount is what gets stored, because a percentage of a quote that is later revised
      // would silently restate an invoice that has already gone out.
      const rateBps = quote.vat_rate_bps ?? 1500;
      const percent = typedNumber(formData.get("percent"));
      const typedIncl = parseRandsToCents(String(formData.get("amount") ?? ""));

      let inclCents: number | null = null;
      if (typedIncl != null && typedIncl > 0) inclCents = typedIncl;
      else if (percent != null && percent > 0) {
        inclCents = Math.round((quote.total_cents * percent) / 100);
      }
      if (inclCents == null || inclCents <= 0) redirect(`/documents/${quoteId}?error=need-amount`);

      const [{ workshop }, { data: madeOutTo, error: madeOutError }] = await Promise.all([
        currentWorkshop(profile),
        supabase.from("partner_documents").select(BILL_TO).eq("id", quoteId).single(),
      ]);
      if (madeOutError) redirect(`/documents/${quoteId}?error=${errorCode(madeOutError, "app/documents/actions:billQuoteStage")}`);
      const branding = brandingFrom(workshop);

      const label = s(formData, "stage_label");
      const stageTermsDays = await termsDaysFor(
        supabase,
        quote.workshop_id,
        "invoice",
        { farm_id: quote.farm_id, partner_client_id: quote.partner_client_id },
        branding,
        `/documents/${quoteId}`,
      );
      const { data: created, error } = await supabase
        .from("partner_documents")
        .insert({
          ...(madeOutTo as unknown as Record<string, unknown>),
          farm_id: quote.farm_id,
          partner_client_id: quote.partner_client_id,
          workshop_id: quote.workshop_id,
          machine_id: quote.machine_id,
          partner_client_vehicle_id: quote.partner_client_vehicle_id,
          work_request_id: quote.work_request_id,
          quote_id: quote.id,
          kind: "invoice",
          status: "draft",
          source: "built",
          billing_stage: stage,
          stage_label: label,
          subject: quote.subject,
          terms: branding.terms,
          vat_rate_bps: rateBps,
          issue_date: todayLocal(),
          due_date: defaultDueDate("invoice", new Date(), branding.quoteValidityDays, stageTermsDays),
          created_by: profile.id,
        })
        .select("id")
        .single();
      if (error) redirect(`/documents/${quoteId}?error=${errorCode(error, "app/documents/actions:billQuoteStage")}`);

      const invoiceId = (created as { id: string }).id;

      // One line, describing the stage. The amount was chosen VAT-inclusive (it is the number
      // the customer was promised), and lines are stored ex-VAT like everywhere else.
      const { error: lineError } = await supabase.from("partner_document_lines").insert({
        farm_id: quote.farm_id,
        document_id: invoiceId,
        sort_order: 0,
        kind: "other",
        description: label || quote.subject || quote.number,
        qty: 1,
        unit_price_cents: exVatCents(inclCents, rateBps),
        discount_cents: 0,
      });
      // A stage invoice without its line bills nothing: say so on it, not "staged".
      if (lineError) {
        captureError(lineError, { where: "documents:stage:line" });
        revalidatePath("/documents");
        return `/documents/${invoiceId}?error=lines-failed`;
      }

      revalidatePath(`/documents/${quoteId}`);
      revalidatePath("/documents");
      return `/documents/${invoiceId}?staged=1`;
    },
    { whileRunning: `/documents/${String(formData.get("document_id") ?? "")}?error=still-saving` },
  );
}

// == The farmer's side ========================================================

/** Accept a quote. The partner sees it immediately; no money moves until they invoice. */
export async function acceptDocument(formData: FormData) {
  const profile = await requireProfile();
  const id = String(formData.get("document_id") ?? "");
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc || doc.kind !== "quote") redirect("/documents?error=not-found");
  if (!doc.farm_id) redirect(`/documents/${id}?error=forbidden`);
  await requireFarmRole(doc.farm_id, FARM_SIDE, `/documents/${id}?error=forbidden`, profile);
  if (doc.status !== "sent") redirect(`/documents/${id}?error=locked`);
  const { data: updated, error } = await supabase
    .from("partner_documents")
    .update({ status: "accepted", accepted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id).eq("status", "sent").select("id").maybeSingle();
  if (error || !updated) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:acceptDocument", "work-changed")}`);
  await tellPartner(doc, "quote_accepted_partner", { amount: doc.total_cents, by: profile.name });
  revalidatePath("/documents");
  revalidatePath(`/documents/${id}`);
  if (doc.work_request_id) revalidatePath(`/work/${doc.work_request_id}`);
  revalidatePath("/inbox");
  redirect(`${back(formData, `/documents/${id}`)}?accepted=1`);
}

/**
 * A customer who is not on FLEETWISE said yes or no by phone or in person, and the contractor writes it down (29 Dec
 * 2026). Only the customer's own link could answer, so a quote agreed to out loud stayed "waiting" and could not be made
 * an invoice. Never for a farm on FLEETWISE: that answer is the farm's own to give.
 */
export async function recordCustomerAnswer(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const yes = formData.get("answer") === "yes";
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc || doc.kind !== "quote") redirect("/documents?error=not-found");
  if (doc.farm_id) redirect(`/documents/${id}?error=forbidden`);
  if (doc.status !== "sent") redirect(`/documents/${id}?error=locked`);
  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("partner_documents")
    .update(yes
      ? { status: "accepted", accepted_at: now, accepted_by_name: doc.bill_to_name, updated_at: now }
      : { status: "declined", declined_at: now, declined_reason: s(formData, "reason"), updated_at: now })
    .eq("id", id).eq("status", "sent").select("id").maybeSingle();
  if (error || !updated) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:recordCustomerAnswer", "work-changed")}`);
  revalidatePath("/documents");
  revalidatePath(`/documents/${id}`);
  redirect(`/documents/${id}?answered=${yes ? "yes" : "no"}`);
}

/**
 * A quote that ran out gets a new last day and waits for an answer again (29 Dec 2026). It goes through
 * `revise_document` like every change to a document that was sent, so the version before stays on file.
 */
export async function extendQuote(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const until = String(formData.get("due_date") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < todayLocal()) redirect(`/documents/${id}?error=quote-date`);
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc || doc.kind !== "quote") redirect("/documents?error=not-found");
  if (doc.status !== "sent" && doc.status !== "expired") redirect(`/documents/${id}?error=locked`);
  const { error } = await supabase.rpc("revise_document", {
    p_document: id,
    p_reason: t("docAnswer.extendReason", profile.lang),
    p_patch: { due_date: until },
    p_lines: null,
  });
  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:extendQuote")}`);
  if (doc.status === "expired") {
    const { error: reopenError } = await supabase
      .from("partner_documents")
      .update({ status: "sent", updated_at: new Date().toISOString() })
      .eq("id", id).eq("status", "expired");
    if (reopenError) redirect(`/documents/${id}?error=${errorCode(reopenError, "app/documents/actions:extendQuote")}`);
  }
  revalidatePath("/documents");
  revalidatePath(`/documents/${id}`);
  if (doc.work_request_id) revalidatePath(`/work/${doc.work_request_id}`);
  redirect(`/documents/${id}?saved=1`);
}

/**
 * The same quote or invoice again, as a new draft: customer, vehicle, lines, discount, notes, dated today (29 Dec 2026).
 * A quote that was turned down could not be offered again at another price without typing every line anew, and neither
 * could a job that comes back every month.
 */
export async function copyDocument(formData: FormData) {
  return runOnce(
    formData,
    "documents:copy",
    async () => {
      const profile = await requireRole(["workshop"]);
      const gate = await checkWorkshopEntitlement("build_documents", profile);
      if (!gate.allowed) redirect("/documents?error=upgrade");

      const id = String(formData.get("document_id") ?? "");
      const supabase = await createClient();
      const doc = await loadDoc(supabase, id);
      if (!doc || doc.source !== "built" || (doc.kind !== "quote" && doc.kind !== "invoice")) redirect("/documents?error=not-found");

      const [{ data: full, error: fullError }, { data: lines, error: linesReadError }, { data: request, error: requestError }] = await Promise.all([
        supabase.from("partner_documents")
          .select("notes, terms, discount_cents, vat_rate_bps, bill_to_name, bill_to_contact, bill_to_email, bill_to_phone, bill_to_address, bill_to_vat_number, bill_to_reg_number")
          .eq("id", id).maybeSingle(),
        supabase.from("partner_document_lines")
          .select("sort_order, kind, part_no, description, qty, unit_price_cents, discount_cents")
          .eq("document_id", id).is("deleted_at", null).order("sort_order"),
        doc.kind === "quote" && doc.work_request_id
          ? supabase.from("work_requests").select("status").eq("id", doc.work_request_id).is("deleted_at", null).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);
      // Read whole before anything is written: a copy without its lines is not a copy.
      const readError = fullError ?? linesReadError ?? requestError;
      if (readError || !full) redirect(`/documents/${id}?error=${errorCode(readError, "app/documents/actions:copyDocument")}`);
      const { notes, terms, discount_cents, vat_rate_bps, ...typedOn } = full as Record<string, unknown> & { vat_rate_bps: number };

      const { workshop } = await currentWorkshop(profile);
      const branding = brandingFrom(workshop);
      const termsDays = await termsDaysFor(
        supabase, doc.workshop_id, doc.kind,
        { farm_id: doc.farm_id, partner_client_id: doc.partner_client_id }, branding, `/documents/${id}`,
      );
      const { data: created, error } = await supabase
        .from("partner_documents")
        .insert({
          farm_id: doc.farm_id,
          partner_client_id: doc.partner_client_id,
          // A customer in the book is written as they are filed today; one typed for a single job as it was typed.
          ...(doc.farm_id || doc.partner_client_id ? {} : typedOn),
          workshop_id: doc.workshop_id,
          machine_id: doc.machine_id,
          partner_client_vehicle_id: doc.partner_client_vehicle_id,
          // Another price for the same job stands on that job, while the job is still open.
          work_request_id: request && request.status !== "closed" ? doc.work_request_id : null,
          kind: doc.kind,
          status: "draft",
          source: "built",
          subject: doc.subject,
          issue_date: todayLocal(),
          due_date: defaultDueDate(doc.kind, new Date(), termsDays, termsDays),
          vat_rate_bps: vat_rate_bps > 0 ? vat_rate_bps : branding.defaultVatRateBps,
          discount_cents,
          notes,
          terms: terms ?? branding.terms,
          created_by: profile.id,
        })
        .select("id")
        .single();
      if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:copyDocument")}`);
      const copyId = (created as { id: string }).id;
      const rows = (lines ?? []) as Record<string, unknown>[];
      if (rows.length) {
        const { error: linesError } = await supabase.from("partner_document_lines")
          .insert(rows.map((line) => ({ ...line, farm_id: doc.farm_id, document_id: copyId })));
        if (linesError) {
          // It has no number yet, so it goes again without leaving a gap, and the copy can simply be made once more.
          const { error: undoError } = await supabase.from("partner_documents")
            .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id }).eq("id", copyId);
          if (undoError) return `/documents/${copyId}?error=lines-not-saved`;
          redirect(`/documents/${id}?error=${errorCode(linesError, "app/documents/actions:copyDocument")}`);
        }
      }
      revalidatePath("/documents");
      if (request && doc.work_request_id) revalidatePath(`/work/${doc.work_request_id}`);
      return `/documents/${copyId}?copied=1`;
    },
    { whileRunning: `/documents/${String(formData.get("document_id") ?? "")}?error=still-saving` },
  );
}

/** Decline a quote, with the reason the partner will read. */
export async function declineDocument(formData: FormData) {
  const profile = await requireProfile();
  const id = String(formData.get("document_id") ?? "");
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc || doc.kind !== "quote") redirect("/documents?error=not-found");
  if (!doc.farm_id) redirect(`/documents/${id}?error=forbidden`);
  await requireFarmRole(doc.farm_id, FARM_SIDE, `/documents/${id}?error=forbidden`, profile);
  if (doc.status !== "sent") redirect(`/documents/${id}?error=locked`);
  const { data: updated, error } = await supabase
    .from("partner_documents")
    .update({
      status: "declined",
      declined_at: new Date().toISOString(),
      declined_reason: s(formData, "reason"),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id).eq("status", "sent").select("id").maybeSingle();
  if (error || !updated) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:declineDocument", "work-changed")}`);
  await tellPartner(doc, "quote_declined_partner", { reason: s(formData, "reason") ?? "" });
  revalidatePath("/documents");
  revalidatePath(`/documents/${id}`);
  if (doc.work_request_id) revalidatePath(`/work/${doc.work_request_id}`);
  redirect(`${back(formData, `/documents/${id}`)}?declined=1`);
}

// == Payments =================================================================

/**
 * Record a payment against an invoice. Either side may log one, the partner because
 * they saw it land, the farmer because they sent it, and the 0381 rollup moves the
 * invoice to part-paid or paid on its own. Payments are rows, so a part payment is a
 * fact rather than an edited balance.
 */
export async function recordPayment(formData: FormData) {
  return runOnce(
    formData,
    "documents:record-payment",
    async () => {
      const profile = await requireRole(BOTH_SIDES);
      const id = String(formData.get("document_id") ?? "");
      const supabase = await createClient();
      const doc = await loadDoc(supabase, id);
      if (!doc || doc.kind !== "invoice") redirect("/documents?error=not-found");

      // Recording payments is part of the managed product, but only for the PARTNER. A
      // farmer telling their supplier "I have paid this" is never gated.
      if (profile.role === "workshop") {
        const gate = await checkWorkshopEntitlement("record_payments", profile);
        if (!gate.allowed) redirect(`/documents/${id}?error=upgrade`);
      }

      const amount = parseRandsToCents(String(formData.get("amount") ?? ""));
      if (amount == null || amount <= 0) redirect(`/documents/${id}?error=need-amount`);

      const { error } = await supabase.from("partner_payments").insert({
        farm_id: doc.farm_id,
        document_id: id,
        amount_cents: amount,
        paid_on: s(formData, "paid_on") ?? todayLocal(),
        method: s(formData, "method"),
        reference: s(formData, "reference"),
        note: s(formData, "note"),
        recorded_by: profile.id,
      });

      if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:recordPayment")}`);
      // The farm says it paid: the partner hears, so they can look for it in the bank. A
      // partner recording money they saw land needs no notice about their own act.
      if (profile.role !== "workshop") {
        await tellPartner(doc, "payment_recorded_partner", {
          amount, by: profile.name, reference: s(formData, "reference") ?? "",
        });
      }
      revalidatePath(`/documents/${id}`);
      return `/documents/${id}?paid=1`;
    },
    { whileRunning: `/documents/${String(formData.get("document_id") ?? "")}?error=still-saving` },
  );
}

export async function removePayment(formData: FormData) {
  const profile = await requireRole(BOTH_SIDES);
  const id = String(formData.get("document_id") ?? "");
  const paymentId = String(formData.get("payment_id") ?? "");
  const supabase = await createClient();

  const { error } = await supabase
    .from("partner_payments")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", paymentId)
    .eq("document_id", id);
  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:removePayment")}`);

  revalidatePath(`/documents/${id}`);
  redirect(`/documents/${id}`);
}

// == Withdraw =================================================================

/**
 * Cancel a document. Nothing is destroyed: the row stays, the status says cancelled, and
 * the cost trigger stands the ledger entry down, so a mistaken invoice stops counting
 * against the farm's TCO without erasing the fact that it was sent.
 */
/**
 * Void a document, with a reason.
 *
 * This replaces `cancelDocument`, which was available at ANY status including `paid`,
 * recorded no reason, asked for no confirmation and silently soft-deleted the farm's cost
 * entry. A partner who typed R12 000 instead of R1 200 could erase the invoice from the
 * farmer's costs with no explanation of why the number moved.
 *
 * Voiding keeps the document, its number and its history; it stands the money down and
 * says why. That is what VAT Act s21 wants, the cancellation documented, not the
 * paperwork destroyed, and it is the difference between an audit trail with a gap in it
 * and an audit trail that lies.
 *
 * For a WRONG AMOUNT this is the wrong tool: issue a credit note and a fresh invoice, so
 * the customer's account shows what was billed and what was credited back. The UI offers
 * that first for an invoice; this is here for the document that should not exist at all.
 */
export async function voidDocument(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const reason = String(formData.get("void_reason") ?? "").trim();
  if (reason.length < 3) redirect(`/documents/${id}?error=void-reason`);

  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc) redirect("/documents?error=not-found");
  if (doc.status === "void") redirect(`/documents/${id}?error=already-void`);

  const { error } = await supabase
    .from("partner_documents")
    .update({
      status: "void",
      void_reason: reason.slice(0, 500),
      voided_at: new Date().toISOString(),
      voided_by: profile.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:voidDocument")}`);
  revalidatePath("/documents");
  revalidatePath(`/documents/${id}`);
  redirect(`/documents/${id}?voided=1`);
}

/**
 * Raise a credit note against an issued invoice.
 *
 * The correction path proper. It starts as a DRAFT with the invoice's own lines copied
 * in, because the common case is crediting the whole thing, a partner crediting part of
 * it deletes the lines that were right and keeps the ones that were not, which is the
 * same motion as building any other document and needs no separate screen.
 *
 * The link is a COLUMN (`corrects_document_id`), not a sentence in a description. That is
 * the difference between this and AutoVault, where the statement finds credits by
 * matching `/\b(CN-[A-Z0-9-]{4,})\b/i` against free text and a customer's account
 * therefore depends on how somebody worded a field.
 *
 * The database enforces the rest: 0412 refuses a credit note with no target, and refuses
 * credits that together come to more than the invoice they correct.
 */
export async function createCreditNote(formData: FormData) {
  return createNote(formData, "credit_note");
}

/**
 * A DEBIT note: the invoice went out for too little.
 *
 * The mirror of a credit note and the half AutoVault has that we did not, a partner who
 * left a part off an invoice could previously only raise a second invoice, which reads on
 * the customer's statement as an unrelated charge rather than as a correction to a job
 * they already know about.
 */
export async function createDebitNote(formData: FormData) {
  return createNote(formData, "debit_note");
}

async function createNote(formData: FormData, noteKind: "credit_note" | "debit_note") {
  return runOnce(
    formData,
    "documents:create-note",
    async () => {
      const profile = await requireRole(["workshop"]);
      const gate = await checkWorkshopEntitlement("build_documents", profile);
      if (!gate.allowed) redirect("/documents?error=upgrade");

      const id = String(formData.get("document_id") ?? "");
      const supabase = await createClient();
      const invoice = await loadDoc(supabase, id);
      if (!invoice || invoice.kind !== "invoice") redirect("/documents?error=not-found");
      if (invoice.status === "draft") redirect(`/documents/${id}?error=not-issued`);


      const { data: full, error: fullError } = await supabase
        .from("partner_documents")
        .select(`farm_id, partner_client_id, machine_id, partner_client_vehicle_id, terms, vat_rate_bps, subject, ${BILL_TO}`)
        .eq("id", id)
        .single();
      // loadDoc has just found this invoice, so no row here is a failure too (PGRST116), not
      // a state: either way the note would be raised with no customer on it.
      if (fullError) redirect(`/documents/${id}?error=${errorCode(fullError, "app/documents/actions:createNote")}`);
      const src = (full ?? {}) as unknown as Record<string, unknown>;

      const { data: created, error } = await supabase
        .from("partner_documents")
        .insert({
          ...src,
          workshop_id: profile.workshop_id,
          corrects_document_id: id,
          kind: noteKind,
          status: "draft",
          source: "built",
          subject: String(formData.get("reason") ?? "").trim() || t("correct.noteSubject", profile.lang).replace("{number}", invoice.number),
          issue_date: todayLocal(),
          due_date: null,
          created_by: profile.id,
        })
        .select("id")
        .single();

      if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:createNote")}`);
      const newId = (created as { id: string }).id;

      // A CREDIT note copies the invoice's lines in, because crediting the whole thing is the
      // common case and trimming what was actually right is quicker than retyping what was
      // wrong. A DEBIT note starts empty, it is the bit that was LEFT OFF, so there is
      // nothing on the invoice to copy.
      // The note exists from here on: return (runOnce records it), never redirect.
      if (noteKind === "debit_note") {
        revalidatePath("/documents");
        return `/documents/${newId}?credit=1`;
      }

      const { data: lines, error: linesReadError } = await supabase
        .from("partner_document_lines")
        .select("sort_order, kind, part_no, description, qty, unit_price_cents, discount_cents")
        .eq("document_id", id)
        .is("deleted_at", null)
        .order("sort_order");
      if (linesReadError) {
        captureError(linesReadError, { where: `documents:${noteKind}:lines-read` });
        revalidatePath("/documents");
        return `/documents/${newId}?error=lines-failed`;
      }

      const rows = (lines ?? []) as Record<string, unknown>[];
      if (rows.length > 0) {
        const { error: linesError } = await supabase.from("partner_document_lines").insert(
          rows.map((l) => ({ ...l, document_id: newId, farm_id: src.farm_id })),
        );
        if (linesError) {
          captureError(linesError, { where: `documents:${noteKind}:lines` });
          revalidatePath("/documents");
          return `/documents/${newId}?error=lines-failed`;
        }
      }

      revalidatePath("/documents");
      return `/documents/${newId}?credit=1`;
    },
    { whileRunning: `/documents/${String(formData.get("document_id") ?? "")}?error=still-saving` },
  );
}

/** Delete a draft outright, nothing was ever sent, so there is no record to preserve. */
export async function deleteDraft(formData: FormData) {
  const profile = await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const supabase = await createClient();
  const doc = await loadDoc(supabase, id);
  if (!doc) redirect("/documents?error=not-found");
  if (doc.status !== "draft") redirect(`/documents/${id}?error=locked`);

  const { error } = await supabase
    .from("partner_documents")
    .update({ deleted_at: new Date().toISOString(), deleted_by: profile.id })
    .eq("id", id);
  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:deleteDraft")}`);

  revalidatePath("/documents");
  redirect("/documents?deleted=1");
}

// == Correcting an issued document ============================================

/**
 * Edit a document that has already gone out, keeping the version it replaced.
 *
 * The whole edit is one RPC (`revise_document`, 0417) rather than a snapshot followed by
 * an update, because two calls are two transactions and the second one can fail. Doing it
 * in the database means a correction and its history are the same act, there is no state
 * of the world where a document changed and nobody recorded what it said before.
 *
 * The freeze triggers still refuse every other route, so this action is not the guard;
 * it is just the form's end of the one door that exists.
 */
export async function reviseDocument(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 3) redirect(`/documents/${id}?error=revise-reason`);

  const supabase = await createClient();

  // Only the fields the form actually offered. An absent key means "leave it alone", so a
  // form that edits the due date does not blank the notes.
  const patch: Record<string, unknown> = {};
  const put = (key: string, value: unknown) => {
    if (value !== undefined) patch[key] = value;
  };
  for (const key of ["subject", "issue_date", "due_date", "notes", "terms",
                     "bill_to_name", "bill_to_contact", "bill_to_email", "bill_to_phone",
                     "bill_to_address", "bill_to_vat_number", "bill_to_reg_number",
                     "bill_to_reference"]) {
    if (!formData.has(key)) continue;
    const value = String(formData.get(key) ?? "").trim();
    if (key === "bill_to_name" && !value) redirect(`/documents/${id}?error=missing-name`);
    // The function keeps the subject it had when it is sent nothing, so an emptied one goes as an empty line.
    put(key, value || (key === "subject" ? "" : null));
  }
  if (formData.has("discount")) {
    const discount = centsOrNothing(String(formData.get("discount") ?? ""));
    if (discount == null) redirect(`/documents/${id}?error=discount-unclear`);
    put("discount_cents", discount);
  }
  if (formData.has("vat_percent")) {
    put("vat_rate_bps", percentToBps(String(formData.get("vat_percent") ?? "")) ?? undefined);
  }

  // Lines arrive as parallel arrays from the repeated form fields, and are sent only when
  // the form was the one that edits them.
  let lines: Record<string, unknown>[] | null = null;
  if (formData.has("line_description")) {
    const descriptions = formData.getAll("line_description").map(String);
    const kinds = formData.getAll("line_kind").map(String);
    const partNos = formData.getAll("line_part_no").map(String);
    const qtys = formData.getAll("line_qty").map(String);
    const prices = formData.getAll("line_price").map((typed) => centsOrNothing(String(typed)));
    const inclusive = formData.get("prices_incl_vat") != null;
    const rateBps = (patch.vat_rate_bps as number | undefined)
      ?? Number(formData.get("current_vat_rate_bps") ?? 1500);

    lines = descriptions
      .map((description, i) => {
        const typed = prices[i] ?? 0;
        return {
          kind: (kinds[i] ?? "part") as DocLineKind,
          part_no: (partNos[i] ?? "").trim() || null,
          description: description.trim(),
          qty: typedQty(qtys[i]) ?? 0,
          // Prices are typed the way the partner quotes them and stored ex-VAT, exactly as
          // on the draft line form, otherwise a correction would silently change the
          // basis of every figure on the document.
          unit_price_cents: inclusive ? exVatCents(typed, rateBps) : typed,
          discount_cents: 0,
        };
      })
      .filter((l) => l.description !== "");

    if (lines.length === 0) redirect(`/documents/${id}?error=revise-empty`);
    // "2,5" was read as nothing and saved as 0, while the pop-up showed the right total (29 Dec 2026).
    if (lines.some((l) => !(Number(l.qty) > 0))) redirect(`/documents/${id}?error=stock-need-qty`);
    if (prices.includes(null)) redirect(`/documents/${id}?error=line-price`);
  }

  const { error } = await supabase.rpc("revise_document", {
    p_document: id,
    p_reason: reason,
    p_patch: patch,
    p_lines: lines,
  });

  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:reviseDocument")}`);
  revalidatePath(`/documents/${id}`);
  revalidatePath("/documents");
  redirect(`/documents/${id}?revised=1`);
}

/**
 * Money going BACK to the customer.
 *
 * A credit note reduces what they owe; if they had already paid, that leaves them in
 * credit and the money still has to physically leave. There was no way to record it, so a
 * customer refunded in full a year ago would show a credit balance on their statement for
 * ever.
 *
 * Stored as a negative `partner_payments` row rather than a fifth document kind, so the
 * statement's running balance needs no special case and there is one answer to "what
 * money moved on this account". The DB check constraint (0422) keeps the sign and the
 * flag agreeing.
 */
export async function recordRefund(formData: FormData) {
  return runOnce(
    formData,
    "documents:record-refund",
    async () => {
      const profile = await requireRole(["workshop"]);
      const id = String(formData.get("document_id") ?? "");
      const supabase = await createClient();
      const doc = await loadDoc(supabase, id);
      if (!doc || doc.kind !== "invoice") redirect("/documents?error=not-found");

      const gate = await checkWorkshopEntitlement("record_payments", profile);
      if (!gate.allowed) redirect(`/documents/${id}?error=upgrade`);

      const amount = parseRandsToCents(String(formData.get("amount") ?? ""));
      if (amount == null || amount <= 0) redirect(`/documents/${id}?error=need-amount`);
      // The rollup (0423) refuses this too, this is only so the partner reads a sentence
      // rather than a Postgres exception.
      if (amount > (doc.amount_paid_cents ?? 0)) redirect(`/documents/${id}?error=refund-too-big`);

      const { error } = await supabase.from("partner_payments").insert({
        farm_id: doc.farm_id,
        document_id: id,
        // Negative: the balance climbs back, which is what actually happened.
        amount_cents: -amount,
        is_refund: true,
        paid_on: s(formData, "paid_on") ?? todayLocal(),
        method: s(formData, "method"),
        reference: s(formData, "reference"),
        note: s(formData, "note"),
        recorded_by: profile.id,
      });

      if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:recordRefund")}`);
      revalidatePath(`/documents/${id}`);
      return `/documents/${id}?refunded=1`;
    },
    { whileRunning: `/documents/${String(formData.get("document_id") ?? "")}?error=still-saving` },
  );
}

/**
 * The customer is never going to pay.
 *
 * Without this the only ways to clear it were to pretend they paid (a lie in the books)
 * or to void the invoice (which claims it should never have been issued, also untrue,
 * the work was done). Both corrupt the record; leaving it corrupts the ageing instead,
 * with money nobody will ever collect sitting in "60+ days late" for ever and dragging
 * every total that reads from it.
 *
 * Goes through `write_off_document` (0423), which keeps a version like any other change
 * to an issued document. The invoice stays on the statement at full value and stays in
 * the farm's cost ledger, the work happened, but stops being outstanding and stops
 * being chased.
 */
export async function writeOffDocument(formData: FormData) {
  await requireRole(["workshop"]);
  const id = String(formData.get("document_id") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 3) redirect(`/documents/${id}?error=writeoff-reason`);

  const supabase = await createClient();
  const { error } = await supabase.rpc("write_off_document", { p_document: id, p_reason: reason });
  if (error) redirect(`/documents/${id}?error=${errorCode(error, "app/documents/actions:writeOffDocument")}`);

  revalidatePath(`/documents/${id}`);
  revalidatePath("/documents");
  redirect(`/documents/${id}?written_off=1`);
}
