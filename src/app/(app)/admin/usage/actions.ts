"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { errorCode } from "@/lib/action-errors";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { randsToCents } from "@/lib/trips";

const HERE = "/admin/usage";

/**
 * What Rapid Rise pays for each, for its own cost view. Nothing is
 * invoiced from these any more (20261118120100): storage is billed as the pooled allowance plus
 * R49 blocks, and paid WhatsApp through the usage ledger under the customer's spending limit, so
 * the hand-raised "usage invoice" this page used to offer (every measured gigabyte at cost plus
 * the markup, with no allowance) is gone and cannot bill the same use a second time.
 * Through the admin's own client.
 */
export async function saveUsageRates(formData: FormData) {
  const profile = await requireRole(["rr_admin"]);
  const cents = (key: string) => {
    const raw = String(formData.get(key) ?? "").trim();
    if (raw === "") return null;
    const read = randsToCents(raw);
    // Above R100 000 for one message or one gigabyte is a slip of the finger, and too big for the column.
    if (read == null || read > 100_000_00) redirect(`${HERE}?error=usage-bad`);
    return read;
  };

  const supabase = await createClient();
  const { error } = await supabase
    .from("usage_rates")
    .update({
      whatsapp_message_cents: cents("whatsapp_message"),
      storage_gb_month_cents: cents("storage_gb_month"),
      updated_by: profile.id,
      updated_at: new Date().toISOString(),
    })
    .eq("singleton", true);
  if (error) redirect(`${HERE}?error=${errorCode(error, "app/admin/usage:rates", "usage-bad")}`);
  revalidatePath(HERE);
  redirect(`${HERE}?saved=1`);
}
