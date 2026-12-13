import { loadPrices } from "../load-prices";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { parseQuote } from "@/lib/dfy-quotes/model";
import { QuoteBuilder } from "../quote-builder";
export const dynamic = "force-dynamic";
export default async function SavedQuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const admin = await requireRole(["rr_admin"]),
    { id } = await params,
    sp = await searchParams;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const row = must(
    await supabase
      .from("admin_dfy_quotes")
      .select("document")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle(),
    "admin:dfy-read",
  ) as { document: unknown } | null;
  if (!row) notFound();
  return (
    <QuoteBuilder
      key={id}
      priceBook={await loadPrices()}
      adminId={admin.id}
      locale={admin.lang}
      initial={parseQuote(row.document)}
      savedId={id}
      savedNotice={!!sp.saved}
    />
  );
}
