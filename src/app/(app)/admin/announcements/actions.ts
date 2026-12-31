"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth";
import { announceLink } from "@/lib/announce-link";
import { siteUrl } from "@/lib/public-url";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";

const AUDIENCES = ["everyone", "farm_admins", "partners", "drivers"] as const;

/**
 * Rapid Rise sends an announcement (20261209230000). `public.send_announcement` checks Rapid
 * Rise itself, reaches the chosen group in the app and keeps it on What's new; a page link must
 * be a path on this site (the table refuses anything else, "//host" included). Once per request:
 * a double tap must not announce twice.
 */
export async function sendAnnouncement(formData: FormData): Promise<void> {
  return runOnce(
    formData,
    "announce:send",
    async () => {
      await requireRole(["rr_admin"]);
      const title = String(formData.get("title") ?? "").trim().slice(0, 120);
      const body = String(formData.get("body") ?? "").trim().slice(0, 2000);
      const rawAudience = String(formData.get("audience") ?? "everyone");
      const audience = (AUDIENCES as readonly string[]).includes(rawAudience) ? rawAudience : "everyone";
      const link = announceLink(String(formData.get("link") ?? ""), siteUrl());
      if (!title) redirect("/admin/announcements?error=announce-failed");
      if (link === "bad") redirect("/admin/announcements?error=announce-link");

      const supabase = await createClient();
      const { data, error } = await supabase.rpc("send_announcement", {
        p_title: title,
        p_body: body,
        p_audience: audience,
        p_link: link,
      });
      if (error) redirect(`/admin/announcements?error=${errorCode(error, "admin/announcements:send", "announce-failed")}`);
      revalidatePath("/admin/announcements");
      revalidatePath("/whats-new");
      return `/admin/announcements?sent=${encodeURIComponent(String(data ?? ""))}`;
    },
    { whileRunning: "/admin/announcements?error=still-saving" },
  );
}
