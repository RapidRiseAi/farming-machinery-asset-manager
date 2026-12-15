import { loadPrices } from "../load-prices";
import { requireRole } from "@/lib/auth";
import { blankQuote } from "@/lib/dfy-quotes/model";
import { QuoteBuilder } from "../quote-builder";
export const dynamic = "force-dynamic";
export default async function NewQuotePage({
  searchParams,
}: {
  searchParams: Promise<{ invalid?: string; error?: string }>;
}) {
  const admin = await requireRole(["rr_admin"]),
    sp = await searchParams;
  return (
    <QuoteBuilder
      priceBook={await loadPrices()}
      adminId={admin.id}
      locale={admin.lang}
      initial={blankQuote()}
      failed={!!(sp.invalid || sp.error)}
    />
  );
}
