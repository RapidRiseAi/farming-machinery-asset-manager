import type { SupabaseClient } from "@supabase/supabase-js";
import type { InvoiceNote } from "@/lib/partner-docs";
import { readByIds } from "@/lib/supabase/read-all";

type NoteRow = InvoiceNote & { corrects_document_id: string };

/**
 * The credit and debit notes against these invoices, just as they were read. In a file of its own because the assistant
 * also answers on the phone, where the error reporting `notesByInvoice` uses may not go. Pages use `notesByInvoice`.
 */
export function readInvoiceNotes(supabase: Pick<SupabaseClient, "from">, invoiceIds: readonly string[]) {
  return readByIds<NoteRow>(invoiceIds, (chunk) =>
    supabase
      .from("partner_documents")
      .select("id, corrects_document_id, kind, status, total_cents")
      .in("corrects_document_id", chunk)
      .is("deleted_at", null));
}

export function groupNotes(rows: readonly NoteRow[] | null): Map<string, InvoiceNote[]> {
  const byInvoice = new Map<string, InvoiceNote[]>();
  for (const { corrects_document_id, kind, status, total_cents } of rows ?? []) {
    byInvoice.set(corrects_document_id, [...(byInvoice.get(corrects_document_id) ?? []), { kind, status, total_cents }]);
  }
  return byInvoice;
}
