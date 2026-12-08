"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { errorCode } from "@/lib/action-errors";
import { runOnce } from "@/lib/request-claim";
import { isUuid } from "@/lib/ids";

/**
 * Ask a customer for more time (20261208230000). The database decides everything: that this
 * is the caller's own workshop's active link to that business, that it has an end still to
 * come, that nobody asked in the last twelve hours, and that the business is not stopped;
 * it tells the business's owners and managers. A second tap of the same form replays the
 * first answer (runOnce) rather than reporting "you already asked".
 */
export async function askForMoreTime(formData: FormData) {
  return runOnce(
    formData,
    "contractor:ask-more-time",
    async () => {
      await requireRole(["workshop"]);
      const farmId = String(formData.get("farm_id") ?? "");
      if (!isUuid(farmId)) redirect("/contractor?error=missing");

      const supabase = await createClient();
      const { data, error } = await supabase.rpc("partner_ask_more_time", { p_farm: farmId });
      if (error) redirect(`/contractor?error=${errorCode(error, "contractor:ask-more-time")}`);

      switch (data as string | null) {
        case "ok":
          revalidatePath("/contractor");
          return "/contractor?asked=more-time";
        case "recent":
          return "/contractor?asked=recent";
        case "no-end":
          redirect("/contractor?error=more-time-no-end");
        case "no-link":
          redirect("/contractor?error=more-time-no-link");
        default:
          redirect("/contractor?error=not-allowed");
      }
    },
    { whileRunning: "/contractor?error=still-saving" },
  );
}
