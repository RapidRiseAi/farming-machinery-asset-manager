import type { SupabaseClient } from "@supabase/supabase-js";
import type { InvoiceNote } from "@/lib/partner-docs";
import { must } from "@/lib/supabase/must";
import { groupNotes, readInvoiceNotes } from "@/lib/invoice-notes-read";

/**
 * The credit and debit notes raised against these invoices, by invoice: what `invoiceOwedCents` needs to say what is
 * still owed on each.
 *
 * Until 29 Dec 2026 ten places worked "owed" out from the payments alone, the customer's own page, the PDF, the email
 * and the card payment among them. An invoice of R6 210 with R3 000 paid and R747,50 credited asked its customer for
 * R3 210, while the contractor's screen and the statement rightly said R2 462,50.
 */
export async function notesByInvoice(
  supabase: Pick<SupabaseClient, "from">,
  invoiceIds: readonly string[],
): Promise<Map<string, InvoiceNote[]>> {
  return groupNotes(must(await readInvoiceNotes(supabase, invoiceIds), "documents:invoice-notes"));
}
