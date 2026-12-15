import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/ids";
import type { Lang } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { parseQuote } from "@/lib/dfy-quotes/model";
import { quotePdf } from "@/lib/dfy-quotes/pdf";
import { pdfResponse } from "@/lib/pdf/doc";

export const dynamic = "force-dynamic";
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await requireRole(["rr_admin"]);
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const row = must(
    await supabase
      .from("admin_dfy_quotes")
      .select("document,locale,created_at")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle(),
    "admin:dfy-pdf",
  ) as { document: unknown; locale: Lang; created_at: string } | null;
  if (!row) notFound();
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(row.created_at));
  const response = pdfResponse(
    await quotePdf(parseQuote(row.document), row.locale, date),
    `Fleetwise-${id}.pdf`,
  );
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
