import "server-only";
import { createClient } from "@/lib/supabase/server";
import { bookOverrides, type PriceBook } from "@/lib/dfy-quotes/prices";
import { must } from "@/lib/supabase/must";

export async function loadPrices(): Promise<PriceBook> {
  const db = await createClient();
  const row = must(
    await db
      .from("admin_dfy_prices")
      .select("revision,prices")
      .order("revision", { ascending: false })
      .limit(1)
      .single(),
    "admin:dfy-prices",
  ) as { revision: number; prices: unknown };
  return { revision: row.revision, prices: bookOverrides(row.prices) };
}
