import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PdfContext, PdfDocRow, PdfLine } from "@/lib/pdf/partner-document";
import { must, mustAll } from "@/lib/supabase/must";
import { isUuid } from "@/lib/ids";
import { notesByInvoice } from "@/lib/invoice-notes";
import { invoiceOwedCents } from "@/lib/partner-docs";

/**
 * Everything a document needs to render, fetched once.
 *
 * Two callers with very different access stories share it: the authenticated PDF and
 * detail routes, which pass the RLS-bound client and let `app.partner_doc_visible` decide
 * what they may see; and the customer's public link, which passes the SERVICE client
 * after validating an unguessable token, the same shape as the public QR flow, where
 * anon has zero database access and a server route does the read.
 *
 * Sharing the loader is what keeps the two copies of a document identical. It also puts
 * the machine column name in one place: it is `reg_no`, and two call sites had been
 * selecting `reg_number` (which is the WORKSHOP's company registration number, a
 * different thing on a different table). PostgREST rejects the unknown column, the code
 * ignored the error, and the vehicle block silently disappeared from every partner
 * document PDF and from the document detail page.
 */

const DOC_COLUMNS =
  "id, farm_id, partner_client_id, workshop_id, machine_id, partner_client_vehicle_id, work_request_id, quote_id, " +
  "corrects_document_id, kind, status, source, number, subject, issue_date, due_date, " +
  "subtotal_cents, discount_cents, vat_cents, total_cents, vat_rate_bps, amount_paid_cents, " +
  "notes, terms, declined_reason, void_reason, voided_at, upload_path, issuer_snapshot, " +
  "customer_snapshot, public_token, viewed_at, payment_claimed_at, accepted_at, accepted_by_name, accepted_via, " +
  "sent_at, paid_at, created_by, created_at, " +
  "bill_to_name, bill_to_contact, bill_to_email, bill_to_phone, bill_to_address, " +
  "bill_to_vat_number, bill_to_reg_number, bill_to_reference";

export type LoadedDocument = PdfContext & {
  /** Still owed on an invoice after payments, credit notes and debit notes; for any other document its own total. */
  owedCents: number;
  doc: PdfDocRow & {
    farm_id: string | null;
    partner_client_id: string | null;
    workshop_id: string;
    machine_id: string | null;
    partner_client_vehicle_id: string | null;
    public_token: string;
    corrects_document_id: string | null;
    viewed_at: string | null;
    /** When the customer last said, on their own page, that they have paid. */
    payment_claimed_at: string | null;
    accepted_at: string | null;
    accepted_by_name: string | null;
    sent_at: string | null;
    declined_reason: string | null;
    upload_path: string | null;
  };
};

/** Load by id (RLS decides) or by public token (the caller has already validated it). */
export async function loadDocument(
  supabase: SupabaseClient,
  by: { id: string } | { token: string },
): Promise<LoadedDocument | null> {
  // A malformed id or link token (a link wrapped by an email client) is "no such document",
  // not a query Postgres refuses: the customer's page used to answer that with a 500.
  if (!isUuid("id" in by ? by.id : by.token)) return null;
  const query = supabase.from("partner_documents").select(DOC_COLUMNS).is("deleted_at", null);
  // A failed read is not "no such document": a customer with a good link was sent to "not
  // found", and an invoice could be built and emailed without its lines.
  const data = must(await ("id" in by ? query.eq("id", by.id) : query.eq("public_token", by.token)).maybeSingle(), "document:load");
  const doc = data as LoadedDocument["doc"] | null;
  if (!doc) return null;

  const results = await Promise.all([
      supabase
        .from("partner_document_lines")
        .select("description, part_no, qty, unit_price_cents, line_total_cents")
        .eq("document_id", doc.id)
        .is("deleted_at", null)
        .order("sort_order"),
      supabase.from("workshops").select("*").eq("id", doc.workshop_id).maybeSingle(),
      // The vehicle is a farm's machine for a FLEETWISE customer, or one of the client's own
      // vehicles from the partner's book (20261209130000); a document names at most one.
      doc.machine_id
        ? supabase.from("machines").select("name, reg_no").eq("id", doc.machine_id).maybeSingle()
        : doc.partner_client_vehicle_id
          ? supabase.from("partner_client_vehicles").select("name, reg_no").eq("id", doc.partner_client_vehicle_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      doc.corrects_document_id
        ? supabase
            .from("partner_documents")
            .select("number, issue_date")
            .eq("id", doc.corrects_document_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
  mustAll(results, "document:load-parts");
  const notes = doc.kind === "invoice" ? (await notesByInvoice(supabase, [doc.id])).get(doc.id) ?? [] : [];
  const [{ data: lineData }, { data: shopData }, { data: machineData }, { data: correctsData }] = results;

  return {
    doc,
    lines: (lineData ?? []) as PdfLine[],
    workshop: shopData,
    machine: machineData as { name: string; reg_no: string | null } | null,
    corrects: correctsData as { number: string; issue_date: string } | null,
    notes,
    owedCents: invoiceOwedCents(doc as Parameters<typeof invoiceOwedCents>[0], notes),
  };
}
