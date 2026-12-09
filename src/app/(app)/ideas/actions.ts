"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { currentFarmId, requireProfile } from "@/lib/auth";
import { safePath } from "@/lib/safe-path";
import { runOnce } from "@/lib/request-claim";
import { errorCode } from "@/lib/action-errors";
import { captureError } from "@/lib/observability";
import { alertIdeasInbox } from "@/lib/support/emails";
import { IDEA_KINDS, type IdeaKind } from "@/lib/ideas";

/**
 * Someone tells Rapid Rise what is not working, what could be better, or what they wish
 * FLEETWISE did (20261209200000).
 *
 * `public.send_feedback` decides who is sending from `auth.uid()` and which business it is
 * about: the farm posted here is only a hint, kept when they can reach it. The page they were
 * on is checked as a relative path; the app version is the build's own. The email to Rapid
 * Rise goes after the idea exists and may fail without undoing it; the in-app alert to every
 * real admin is written by the database in the same transaction.
 */

function bounce(code: string): never {
  redirect(`/ideas?error=${encodeURIComponent(code)}`);
}

export async function sendIdea(formData: FormData): Promise<void> {
  return runOnce(
    formData,
    "ideas:send",
    async () => {
      const profile = await requireProfile();

      const rawKind = String(formData.get("kind") ?? "");
      const kind: IdeaKind | null = (IDEA_KINDS as readonly string[]).includes(rawKind) ? (rawKind as IdeaKind) : null;
      if (!kind) bounce("idea-failed");
      const title = String(formData.get("title") ?? "").trim();
      const body = String(formData.get("body") ?? "").trim();
      if (!title) bounce("idea-need-title");

      const path = safePath(String(formData.get("path") ?? ""), "/ideas");
      const version = [process.env.NEXT_PUBLIC_BUILD_DATE, process.env.NEXT_PUBLIC_BUILD_COMMIT].filter(Boolean).join(" ");
      const farm = profile.role === "workshop" ? null : await currentFarmId(profile);

      const supabase = await createClient();
      const { data, error } = await supabase.rpc("send_feedback", {
        p_kind: kind,
        p_title: title.slice(0, 160),
        p_body: body.slice(0, 4000),
        p_path: path,
        p_version: version || null,
        p_farm: farm,
      });
      if (error) {
        if (error.code === "54000") bounce("idea-too-many");
        bounce(errorCode(error, "ideas:send", "idea-failed"));
      }

      // The idea exists from here on: nothing below may redirect to an error, or a retry
      // would send it twice.
      const outcome = await alertIdeasInbox({
        id: String(data ?? ""),
        kind: kind as IdeaKind,
        title: title.slice(0, 160),
        who: profile.name || "Someone",
        isTest: profile.is_test,
      });
      if (!outcome.sent && !["test-idea", "no-alert-address", "email-not-configured"].includes(outcome.reason)) {
        captureError(new Error(`idea alert email not sent: ${outcome.reason}`), { where: "ideas:send:alert-email" });
      }

      revalidatePath("/ideas");
      revalidatePath("/admin/ideas");
      return "/ideas?sent=1";
    },
    { whileRunning: "/ideas?error=still-saving" },
  );
}
