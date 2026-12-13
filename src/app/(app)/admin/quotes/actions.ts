"use server";

import { LIMITS } from "@/lib/limits";
import {
  bookOverrides,
  fullPrices,
  type PriceBook,
} from "@/lib/dfy-quotes/prices";
import { loadPrices } from "./load-prices";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import { isRedirectError } from "next/dist/client/components/redirect-error";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { errorCode } from "@/lib/action-errors";
import { runOnce } from "@/lib/request-claim";
import { isUuid } from "@/lib/ids";
import {
  calculateQuote,
  parseQuote,
  type QuoteDraft,
} from "@/lib/dfy-quotes/model";

export async function saveDfyQuote(
  _state: { error: boolean },
  form: FormData,
): Promise<{ error: boolean }> {
  const admin = await requireRole(["rr_admin"]);
  const raw = String(form.get("document") ?? "");
  const previous = String(form.get("previous_id") ?? "");
  let draft: QuoteDraft, calculation: ReturnType<typeof calculateQuote>;
  try {
    if (raw.length > 300_000) throw new Error("size");
    draft = parseQuote(JSON.parse(raw));
    if (!draft.customer || draft.lines.some((l) => !l.title))
      throw new Error("name");
    calculation = calculateQuote(draft);
  } catch {
    return { error: true };
  }

  try {
    return await runOnce(
      form,
      "admin:dfy-quote",
      async () => {
        const supabase = await createClient();
        const id = randomUUID();
        const { error } = await supabase.from("admin_dfy_quotes").insert({
          id,
          customer_name: draft.customer,
          document: draft,
          monthly_cents: calculation.recurringCents,
          setup_cents: calculation.oneOff.grossCents,
          locale: admin.lang,
          created_by: admin.id,
          previous_id: isUuid(previous) ? previous : null,
        });
        if (error) throw new Error(errorCode(error, "admin:dfy-save"));
        revalidatePath("/admin/quotes");
        return `/admin/quotes/${id}?saved=1`;
      },
      { whileRunning: "/admin/quotes?error=still-saving" },
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { error: true };
  }
}

// A unique revision makes concurrent saves conflict instead of losing an edit.
export async function saveDfyPrices(
  revision: number,
  raw: string,
): Promise<
  { status: "saved" | "conflict"; book: PriceBook } | { status: "error" }
> {
  const admin = await requireRole(["rr_admin"]);
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    typeof raw !== "string" ||
    new TextEncoder().encode(raw).length > LIMITS.dfyPriceBookBytes.value
  )
    return { status: "error" };
  try {
    const prices = bookOverrides(JSON.parse(raw));
    const db = await createClient();
    const current = await loadPrices();
    if (current.revision !== revision)
      return { status: "conflict", book: current };
    const { error } = await db.from("admin_dfy_prices").insert({
      revision: revision + 1,
      prices: fullPrices(prices),
      created_by: admin.id,
    });
    if (error?.code === "23505")
      return { status: "conflict", book: await loadPrices() };
    if (error) return { status: "error" };
    revalidatePath("/admin/quotes", "layout");
    return { status: "saved", book: { revision: revision + 1, prices } };
  } catch {
    return { status: "error" };
  }
}
