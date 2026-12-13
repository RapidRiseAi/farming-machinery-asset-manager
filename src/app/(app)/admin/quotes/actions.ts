"use server";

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
          monthly_cents: calculation.standard.grossCents,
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
