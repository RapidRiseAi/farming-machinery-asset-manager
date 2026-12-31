import "server-only";

import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { NEW_SUPPLIER } from "@/lib/suppliers";

/**
 * Who a form says it is bought from (`SupplierPicker`): a `supplier_id` out of the book, or the `supplier_name` of
 * somebody new.
 *
 * Both end up as a name, because every screen, CSV and PDF prints it and a purchase must stay readable when the record
 * is later stopped or removed. The name of a picked one is read back from its record and never taken from the form: the
 * two came off one page and could disagree, and the row would print one business and age under another. The caller's own
 * rights decide the read, so another workshop's id comes back empty.
 *
 * Typed text stays text. The 0481 trigger attaches it to the record of that name when there is one and files nothing
 * when there is not: a typo must not become a supplier.
 */
export async function chosenSupplier(
  supabase: SupabaseClient,
  fd: FormData,
): Promise<{ supplier: { id: string | null; name: string } | null; error: PostgrestError | null }> {
  const text = (name: string) => String(fd.get(name) ?? "").trim();
  const id = text("supplier_id");
  if (!id || id === NEW_SUPPLIER) {
    const name = text("supplier_name");
    return { supplier: name ? { id: null, name } : null, error: null };
  }
  const { data, error } = await supabase.from("suppliers").select("name").eq("id", id).maybeSingle();
  const name = (data as { name: string } | null)?.name;
  return { supplier: name ? { id, name } : null, error };
}
